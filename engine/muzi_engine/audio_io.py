"""Audio decoding and writing.

Decoding goes through the FFmpeg binary bundled with ``imageio-ffmpeg`` so every
input format (MP3, AAC/ALAC M4A, FLAC, WAV) is handled the same way, and
resampling to the analysis rate happens in one place.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf

ANALYSIS_SR = 44_100


def ffmpeg_exe() -> str:
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def decode(path: str | Path, sr: int = ANALYSIS_SR, channels: int = 2) -> np.ndarray:
    """Decode any audio file to float32 of shape (channels, samples) at `sr`."""
    cmd = [
        ffmpeg_exe(), "-nostdin", "-hide_banner", "-loglevel", "error",
        "-i", str(path),
        "-vn", "-f", "f32le", "-acodec", "pcm_f32le",
        "-ac", str(channels), "-ar", str(sr),
        "pipe:1",
    ]
    flags = subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
    # stdin=DEVNULL: never let ffmpeg inherit the engine's protocol pipe.
    proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, creationflags=flags, check=False)
    if proc.returncode != 0:
        msg = proc.stderr.decode("utf-8", "replace").strip().splitlines()
        raise RuntimeError(f"Could not decode audio: {msg[-1] if msg else 'ffmpeg failed'}")
    audio = np.frombuffer(proc.stdout, dtype=np.float32)
    if audio.size == 0:
        raise RuntimeError("Could not decode audio: no samples")
    return audio.reshape(-1, channels).T.copy()


def write_flac(path: str | Path, audio: np.ndarray, sr: int = ANALYSIS_SR) -> None:
    """Write (channels, samples) float audio as 24-bit FLAC, atomically."""
    path = Path(path)
    tmp = path.with_suffix(path.suffix + ".part")
    data = np.clip(audio.T, -1.0, 1.0)
    sf.write(tmp, data, sr, format="FLAC", subtype="PCM_24")
    tmp.replace(path)


def resample_mono(audio: np.ndarray, sr_in: int, sr_out: int) -> np.ndarray:
    """Mix to mono and resample with a polyphase filter (good quality, fast)."""
    from math import gcd

    from scipy.signal import resample_poly

    mono = audio.mean(axis=0) if audio.ndim == 2 else audio
    g = gcd(sr_in, sr_out)
    return resample_poly(mono, sr_out // g, sr_in // g).astype(np.float32)
