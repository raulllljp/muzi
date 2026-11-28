"""Song analysis pipeline: decode → separate → pitch → contour → tonic → save.

Outputs (in ``output_dir``, written to a temp folder first and swapped in at
the end, so a cancelled or failed run never leaves partial results):

    vocals.flac         separated lead vocal, 44.1 kHz stereo, 24-bit
    instrumental.flac   mix minus vocals (vocals + instrumental == original decode)
    pitch.json          reference contour, 10 ms frames (see ``_pitch_json``)
    meta.json           models, timings, summary stats

All files derive from the same decode of the source, so stems and pitch are
sample-aligned with each other.
"""

from __future__ import annotations

import json
import shutil
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np

from . import __version__
from .audio_io import ANALYSIS_SR, decode, resample_mono, write_flac
from .tasks import TaskContext

PIPELINE_VERSION = 1
_gpu_lock = threading.Lock()  # one GPU job at a time
_rmvpe = None


def _pitch_model():
    global _rmvpe
    if _rmvpe is None:
        from .device import models_dir, torch_device
        from .pitch.rmvpe import RMVPE

        _rmvpe = RMVPE(models_dir() / "rmvpe" / "rmvpe.pt", torch_device())
    return _rmvpe


def _round_list(a: np.ndarray, digits: int) -> list[float | None]:
    return [None if not np.isfinite(v) else round(float(v), digits) for v in a]


def _pitch_json(contour, tonic) -> dict[str, Any]:
    return {
        "version": 1,
        "hopSec": contour.hop_sec,
        "frameCount": int(contour.midi.size),
        # MIDI note numbers with fractional cents (60.00 = C4); null where nobody sings
        "midi": _round_list(np.where(contour.voiced, contour.midi, np.nan), 2),
        "confidence": _round_list(contour.confidence, 2),
        "unreliable": [list(r) for r in contour.unreliable_regions],
        "tonic": tonic.to_json() if tonic else None,
        "stats": contour.stats(),
    }


def run_analysis(ctx: TaskContext, input_path: str, output_dir: str, separator: str) -> dict[str, Any]:
    from .device import device_info, free_gpu_memory
    from .pitch.contour import build_contour, frame_energy_db
    from .pitch.tonic import estimate_tonic
    from .separation import get_separator

    src, out = Path(input_path), Path(output_dir)
    if not src.is_file():
        raise FileNotFoundError(f"Song file not found: {src}")
    if separator not in ("melband", "demucs"):
        raise ValueError(f"Unknown separator: {separator}")

    tmp = out.with_name(out.name + ".tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    timings: dict[str, float] = {}
    t_all = time.perf_counter()

    try:
        ctx.progress(0.0, "Decoding audio", force=True)
        t = time.perf_counter()
        mix = decode(src)
        timings["decodeSec"] = round(time.perf_counter() - t, 2)
        duration = mix.shape[1] / ANALYSIS_SR

        ctx.progress(0.03, "Waiting for GPU", force=True)
        with _gpu_lock:
            ctx.progress(0.04, "Loading separation model", force=True)
            sep = get_separator(separator)  # type: ignore[arg-type]
            t = time.perf_counter()
            vocals = sep.vocals(mix, lambda f: ctx.progress(0.05 + 0.75 * f, "Separating vocals"))
            timings["separationSec"] = round(time.perf_counter() - t, 2)

            ctx.progress(0.81, "Saving stems", force=True)
            write_flac(tmp / "vocals.flac", vocals)
            write_flac(tmp / "instrumental.flac", mix - vocals)

            ctx.progress(0.86, "Extracting the singer's pitch", force=True)
            t = time.perf_counter()
            track = _pitch_model().track(
                resample_mono(vocals, ANALYSIS_SR, 16_000),
                lambda f: ctx.progress(0.86 + 0.1 * f, "Extracting the singer's pitch"),
            )
            timings["pitchSec"] = round(time.perf_counter() - t, 2)
            free_gpu_memory()

        ctx.progress(0.97, "Finding the home note", force=True)
        db = frame_energy_db(vocals, ANALYSIS_SR, track.hop_sec, track.f0_hz.size)
        contour = build_contour(track.f0_hz, track.confidence, db, track.hop_sec)
        tonic = estimate_tonic(contour.midi, contour.voiced, contour.confidence)
        (tmp / "pitch.json").write_text(json.dumps(_pitch_json(contour, tonic), separators=(",", ":")))

        timings["totalSec"] = round(time.perf_counter() - t_all, 2)
        summary = {
            "pipelineVersion": PIPELINE_VERSION,
            "engineVersion": __version__,
            "separator": separator,
            "separatorLabel": sep.label,
            "pitchModel": "RMVPE",
            "device": device_info(),
            "durationSec": round(duration, 2),
            "timings": timings,
            "stats": contour.stats(),
            "tonic": tonic.to_json() if tonic else None,
            "unreliableRegions": len(contour.unreliable_regions),
            "createdAt": int(time.time() * 1000),
        }
        (tmp / "meta.json").write_text(json.dumps(summary, indent=2))

        ctx.progress(0.99, "Finishing", force=True)
        ctx.check_cancelled()
        shutil.rmtree(out, ignore_errors=True)
        tmp.replace(out)
        ctx.progress(1.0, "Done", force=True)
        return summary
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
