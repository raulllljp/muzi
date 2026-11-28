"""Speed and key variants of a song's stems, rendered with Rubber Band.

Rubber Band (Particular Programs Ltd, GPL v2+) time-stretches without changing
pitch and pitch-shifts without changing speed. Both stems use its R3 ("fine")
engine; the vocal also gets formant preservation, so a shifted voice still
sounds like a person rather than a chipmunk.

Rubber Band's command-line tool uses one CPU core, so each stem is cut into
~20 s chunks (with 1 s of overlap), the chunks are processed in parallel, and
the results are phase-aligned and crossfaded back together. Output files:

    analysis/variants/<key>/vocals.flac
    analysis/variants/<key>/instrumental.flac
    analysis/variants/<key>/meta.json

where <key> is e.g. "s85_k-2" (85 % speed, two semitones down).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from pathlib import Path

import numpy as np
import soundfile as sf

from .audio_io import write_flac
from .tasks import Cancelled, TaskContext

SPEEDS = tuple(range(70, 101, 5))  # percent
KEYS = tuple(range(-6, 7))  # semitones
KEY_RE = re.compile(r"^s(\d{2,3})_k([+-]?\d)$")
STEMS = ("vocals", "instrumental")


def variant_key(speed_pct: int, semitones: int) -> str:
    return f"s{speed_pct}_k{semitones:+d}"


def validate(speed_pct: int, semitones: int) -> None:
    if speed_pct not in SPEEDS or semitones not in KEYS:
        raise ValueError("speed must be 70–100 % in steps of 5, key −6…+6 semitones")


def rubberband_exe() -> Path:
    from .device import tools_dir

    exe = tools_dir() / "rubberband" / "rubberband.exe"
    if not exe.is_file():
        raise FileNotFoundError("Rubber Band is not installed (engine/tools/rubberband/rubberband.exe)")
    return exe


def _soft_limit(x: np.ndarray, knee: float = 0.95) -> np.ndarray:
    """Leaves everything below `knee` untouched; smoothly compresses rare peaks above it."""
    over = np.abs(x) > knee
    if not over.any():
        return x
    y = x.copy()
    s = np.sign(x[over])
    a = np.abs(x[over]) - knee
    y[over] = s * (knee + (1 - knee) * np.tanh(a / (1 - knee)))
    return y


def _best_shift(prev: np.ndarray, prev_pos: int, cur: np.ndarray, pos: int, overlap: int, max_shift: int) -> int:
    """Shift (samples, |s| ≤ max_shift) that best lines up `cur`'s head with
    `prev`'s tail in the overlap, so the crossfade adds rather than cancels.

    Independently stretched chunks have unrelated phase; without this, a
    crossfade can lose several dB where the waveforms are out of phase.
    """
    from scipy.signal import correlate

    start = pos - prev_pos  # where cur's first sample falls inside prev
    # Compare over the part of the overlap that leaves room for the search window
    overlap = min(overlap, len(prev) - start - max_shift, len(cur))
    if overlap <= 4 * max_shift or start - max_shift < 0:
        return 0
    ref = prev[start - max_shift : start + overlap + max_shift].mean(axis=1)
    probe = cur[:overlap].mean(axis=1)
    if len(ref) < len(probe) + 2 * max_shift or not probe.any():
        return 0
    c = correlate(ref, probe, mode="valid", method="fft")  # c[j] ↔ shift j − max_shift
    return int(np.argmax(c)) - max_shift


def _stretch_chunk(exe: Path, src: Path, dst: Path, ratio: float, semitones: int, vocal: bool, procs: set, lock: threading.Lock) -> None:
    # R3 ("fine") engine for both stems: R2 was measured only ~4 % faster overall here
    # and drifted ~14 cents at chunk joins. Formant preservation on the vocal only.
    args = [str(exe), "-3", "-q", "-t", f"{ratio:.8f}", "-p", str(semitones)]
    if vocal and semitones:
        args.append("-F")
    args += [str(src), str(dst)]
    flags = subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
    p = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=flags)
    with lock:
        procs.add(p)
    try:
        _, err = p.communicate()
    finally:
        with lock:
            procs.discard(p)
    if p.returncode != 0:
        raise RuntimeError(f"Rubber Band failed: {err.decode('utf-8', 'replace').strip()[-200:]}")


def render_variant(ctx: TaskContext, analysis_dir: str, speed_pct: int, semitones: int, chunk_sec: float = 20.0, overlap_sec: float = 1.0) -> dict:
    validate(speed_pct, semitones)
    exe = rubberband_exe()
    base = Path(analysis_dir)
    key = variant_key(speed_pct, semitones)
    out = base / "variants" / key
    if (out / "meta.json").is_file():
        return json.loads((out / "meta.json").read_text())

    # Leftovers from interrupted renders (older than 10 min, so never a live one)
    for stale in (base / "variants").glob("*.tmp") if (base / "variants").is_dir() else []:
        if time.time() - stale.stat().st_mtime > 600:
            shutil.rmtree(stale, ignore_errors=True)
    # A private temp folder per render: a cancelled render cleaning up can never
    # delete the files of the render that replaced it (a real bug in v1).
    tmp = base / "variants" / f"{key}.{uuid.uuid4().hex[:8]}.tmp"
    tmp.mkdir(parents=True)
    ratio = 100.0 / speed_pct  # output duration / input duration
    t_start = time.perf_counter()
    procs: set[subprocess.Popen] = set()
    lock = threading.Lock()

    try:
        ctx.progress(0.0, "Preparing", force=True)
        stems = {}
        jobs = []  # (stem, index, input chunk start, chunk path in, chunk path out)
        for stem in STEMS:
            audio, sr = sf.read(base / f"{stem}.flac", dtype="float32", always_2d=True)
            stems[stem] = (audio, sr)
            hop = int(chunk_sec * sr)
            ov = int(overlap_sec * sr)
            starts = list(range(0, len(audio), hop))
            for i, s in enumerate(starts):
                a, b = max(0, s - ov), min(len(audio), s + hop + ov)
                cin = tmp / f"{stem}_{i:03d}_in.wav"
                sf.write(cin, audio[a:b], sr, subtype="FLOAT")
                jobs.append((stem, i, a, cin, tmp / f"{stem}_{i:03d}_out.wav"))

        workers = max(1, min(len(jobs), (os.cpu_count() or 4) - 2, 14))
        done = 0
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="rubberband") as pool:
            futures = {pool.submit(_stretch_chunk, exe, cin, cout, ratio, semitones, stem == "vocals", procs, lock) for stem, _, _, cin, cout in jobs}
            try:
                pending = futures
                while pending:
                    # Poll every 0.2 s so a cancel kills Rubber Band promptly instead of
                    # waiting for a 20 s chunk to finish.
                    finished, pending = wait(pending, timeout=0.2, return_when=FIRST_COMPLETED)
                    ctx.check_cancelled()
                    for f in finished:
                        f.result()
                        done += 1
                    if finished:
                        ctx.progress(0.03 + 0.85 * done / len(jobs), f"Rendering {speed_pct}% speed, {semitones:+d} key")
            except BaseException:
                for f in futures:
                    f.cancel()
                with lock:
                    for p in procs:
                        p.kill()
                raise

        ctx.progress(0.9, "Joining", force=True)
        for stem in STEMS:
            audio, sr = stems[stem]
            n_out = int(round(len(audio) * ratio))
            acc = np.zeros((n_out, audio.shape[1]), dtype=np.float32)
            weight = np.zeros(n_out, dtype=np.float32)
            ov_out = max(1, int(overlap_sec * sr * ratio * 2))  # crossfade spans both overlap margins
            max_shift = int(0.01 * sr)  # ±10 ms phase alignment at each join
            chunk_jobs = [j for j in jobs if j[0] == stem]
            prev: tuple[np.ndarray, int] | None = None
            for k, (_, _, a, _, cout) in enumerate(chunk_jobs):
                y, _ = sf.read(cout, dtype="float32", always_2d=True)
                pos = int(round(a * ratio))
                if prev is not None:
                    pos += _best_shift(prev[0], prev[1], y, pos, min(ov_out, len(y) // 2), max_shift)
                prev = (y, pos)
                y = y[: max(0, n_out - pos)]
                w = np.ones(len(y), dtype=np.float32)
                f = min(ov_out, len(y) // 2)
                if k > 0:
                    w[:f] = np.linspace(0, 1, f, dtype=np.float32)
                if k < len(chunk_jobs) - 1:
                    w[-f:] = np.linspace(1, 0, f, dtype=np.float32)
                acc[pos : pos + len(y)] += y * w[:, None]
                weight[pos : pos + len(y)] += w
            acc /= np.maximum(weight, 1e-6)[:, None]
            write_flac(tmp / f"{stem}.flac", _soft_limit(acc).T, sr)  # write_flac takes (channels, samples)
            ctx.check_cancelled()

        for p in tmp.glob("*.wav"):
            p.unlink()
        meta = {
            "key": key, "speedPct": speed_pct, "semitones": semitones, "engine": "Rubber Band R3",
            "formantPreserved": semitones != 0, "renderSec": round(time.perf_counter() - t_start, 1),
            "createdAt": int(time.time() * 1000),
        }
        (tmp / "meta.json").write_text(json.dumps(meta))
        ctx.check_cancelled()
        try:
            tmp.replace(out)
        except OSError:
            # Another render of the same variant finished first: use that one
            if not (out / "meta.json").is_file():
                raise
            shutil.rmtree(tmp, ignore_errors=True)
            meta = json.loads((out / "meta.json").read_text())
        ctx.progress(1.0, "Ready", force=True)
        return meta
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


__all__ = ["render_variant", "variant_key", "SPEEDS", "KEYS", "Cancelled"]
