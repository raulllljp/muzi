"""Compare vocal separators on real songs.

Usage:  uv run python -I scripts/benchmark_separation.py OUT_DIR SONG [SONG ...]

For each song and separator, reports wall time, peak GPU memory and a quality
proxy (how confidently RMVPE can track pitch in the separated vocal: cleaner
vocals -> higher confidence, fewer dropouts). Writes vocal stems to OUT_DIR for
listening comparisons. Input files are only read.
"""

from __future__ import annotations

import json
import sys
import time
import warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
warnings.filterwarnings("ignore")

import numpy as np  # noqa: E402
import torch  # noqa: E402

from muzi_engine.audio_io import ANALYSIS_SR, decode, resample_mono, write_flac  # noqa: E402
from muzi_engine.device import device_info, free_gpu_memory, models_dir, torch_device  # noqa: E402
from muzi_engine.pitch.contour import build_contour, frame_energy_db  # noqa: E402
from muzi_engine.pitch.rmvpe import RMVPE  # noqa: E402
from muzi_engine.separation import get_separator  # noqa: E402


def main() -> None:
    out = Path(sys.argv[1])
    songs = [Path(p) for p in sys.argv[2:]]
    out.mkdir(parents=True, exist_ok=True)
    print("device:", device_info())
    results = []
    for song in songs:
        mix = decode(song)
        dur = mix.shape[1] / ANALYSIS_SR
        print(f"\n== {song.parent.name[:8]} ({dur:.0f} s)")
        for name in ("melband", "demucs"):
            sep = get_separator(name)
            torch.cuda.reset_peak_memory_stats()
            torch.cuda.synchronize()
            t0 = time.perf_counter()
            vocals = sep.vocals(mix, lambda f: None)
            torch.cuda.synchronize()
            t_sep = time.perf_counter() - t0
            vram = torch.cuda.max_memory_allocated() / 1024**3
            write_flac(out / f"{song.parent.name[:8]}_{name}_vocals.flac", vocals)

            rm = RMVPE(models_dir() / "rmvpe" / "rmvpe.pt", torch_device())
            t0 = time.perf_counter()
            track = rm.track(resample_mono(vocals, ANALYSIS_SR, 16_000))
            t_pitch = time.perf_counter() - t0
            db = frame_energy_db(vocals, ANALYSIS_SR, track.hop_sec, track.f0_hz.size)
            c = build_contour(track.f0_hz, track.confidence, db, track.hop_sec)
            st = c.stats()
            # residual music in the vocal stem: level in frames where no voice was found
            silent_db = float(np.median(db[~c.voiced])) if (~c.voiced).any() else None
            loud_db = float(np.percentile(db, 95))
            r = {
                "song": song.parent.name[:8], "separator": name, "durationSec": round(dur, 1),
                "separationSec": round(t_sep, 1), "realtimeFactor": round(dur / t_sep, 1), "peakVramGb": round(vram, 2),
                "pitchSec": round(t_pitch, 1), "voicedRatio": st["voicedRatio"], "meanConfidence": st["meanConfidence"],
                "unreliableSec": st["unreliableSec"], "leakageDb": round(silent_db - loud_db, 1) if silent_db is not None else None,
            }
            results.append(r)
            print(json.dumps(r))
            del rm
            free_gpu_memory()
    (out / "results.json").write_text(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
