"""Synthetic test audio with exactly known pitch."""

from __future__ import annotations

import numpy as np


def voice(f0: np.ndarray, sr: int, partials: int = 10, level: float = 0.25) -> np.ndarray:
    """Harmonic tone with 1/k partials and slight per-partial shimmer, like a sung vowel."""
    t = np.arange(f0.size) / sr
    ph = 2 * np.pi * np.cumsum(f0) / sr
    out = sum((0.5 / k) * np.sin(k * ph) * (1 + 0.1 * np.sin(2 * np.pi * 3 * k * t)) for k in range(1, partials + 1))
    env = np.convolve((f0 > 0).astype(float), np.ones(int(0.05 * sr)) / int(0.05 * sr), mode="same")
    return (out * env * level).astype(np.float32)


def melody(notes: list[int], sr: int, note_sec: float = 1.5, gap_sec: float = 0.25, lead_sec: float = 0.5, vibrato_cents: float = 30) -> tuple[np.ndarray, list[tuple[float, float, int]]]:
    """f0 curve for a sequence of MIDI notes with vibrato, plus [(start, end, midi)] ground truth."""
    total = lead_sec + len(notes) * (note_sec + gap_sec) + 0.5
    t = np.arange(int(total * sr)) / sr
    f0 = np.zeros_like(t)
    truth = []
    for i, m in enumerate(notes):
        a = lead_sec + i * (note_sec + gap_sec)
        b = a + note_sec
        sel = (t >= a) & (t < b)
        f = 440 * 2 ** ((m - 69) / 12)
        f0[sel] = f * 2 ** (vibrato_cents / 100 * np.sin(2 * np.pi * 5.5 * (t[sel] - a)) / 12)
        truth.append((a, b, m))
    return f0, truth
