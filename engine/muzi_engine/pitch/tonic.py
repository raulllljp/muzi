"""Home-note (tonic / Sa) estimation from the reference contour.

Method (explainable, no training data needed):
1. Fold every confidently voiced frame into one octave (pitch class, in cents
   above C) and build a 10-cent histogram, weighted by confidence. Frames that
   stay steady (|slope| < 30 cents per 10 ms) get double weight, since held
   notes carry the tonal centre more than transitions do.
2. Smooth it with a 25-cent Gaussian (absorbs vibrato and slight detuning).
3. Score each of the 12 semitone candidates (± a 30-cent search, so songs not
   tuned to A440 still work): its own salience, plus support from its fifth
   (Pa, +700 cents) and fourth (Ma, +500), which in both Western and Indian
   melodies are the most-used degrees after the tonic.
4. Confidence = how clearly the winner beats the runner-up (0..1).

The UI always lets the user override the result.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.ndimage import gaussian_filter1d

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
BIN_CENTS = 10
BINS = 1200 // BIN_CENTS


@dataclass
class TonicEstimate:
    pitch_class: int  # 0 = C ... 11 = B
    offset_cents: float  # tuning offset of the tonic from equal temperament (A440)
    confidence: float

    @property
    def name(self) -> str:
        return NOTE_NAMES[self.pitch_class]

    def to_json(self) -> dict[str, float | int | str]:
        return {"pitchClass": self.pitch_class, "name": self.name, "offsetCents": round(self.offset_cents, 1), "confidence": round(self.confidence, 3)}


def pitch_class_histogram(midi: np.ndarray, voiced: np.ndarray, confidence: np.ndarray) -> np.ndarray:
    m = midi.copy()
    slope = np.abs(np.gradient(np.nan_to_num(m))) * 100
    steady = slope < 30
    sel = voiced & np.isfinite(m)
    cents = np.mod(m[sel] * 100, 1200)
    weights = confidence[sel] * np.where(steady[sel], 2.0, 1.0)
    hist, _ = np.histogram(cents, bins=BINS, range=(0, 1200), weights=weights)
    return gaussian_filter1d(hist.astype(np.float64), sigma=25 / BIN_CENTS, mode="wrap")


def estimate_tonic(midi: np.ndarray, voiced: np.ndarray, confidence: np.ndarray) -> TonicEstimate | None:
    if voiced.sum() < 200:  # under ~2 s of singing: not enough evidence
        return None
    h = pitch_class_histogram(midi, voiced, confidence)
    if h.max() <= 0:
        return None
    h = h / h.max()

    def at(cents: float) -> float:
        return float(h[int(round(cents / BIN_CENTS)) % BINS])

    scored: list[tuple[float, int, float]] = []
    for pc in range(12):
        best = max(
            ((at(pc * 100 + d) + 0.6 * at(pc * 100 + d + 700) + 0.3 * at(pc * 100 + d + 500), d) for d in range(-30, 31, BIN_CENTS)),
            key=lambda t: t[0],
        )
        scored.append((best[0], pc, float(best[1])))
    scored.sort(reverse=True)
    (s1, pc, offset), (s2, _, _) = scored[0], scored[1]
    confidence_ = float(np.clip((s1 - s2) / max(s1, 1e-9) * 4, 0, 1))
    return TonicEstimate(pitch_class=pc, offset_cents=offset, confidence=confidence_)
