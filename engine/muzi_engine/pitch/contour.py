"""Turn a raw pitch track into the reference contour the Studio displays and scores against.

Every rule here is deliberately simple and explainable:

1. Voicing: a frame counts as sung when the model is confident enough
   (confidence >= VOICED_CONF) AND the separated vocal is audible there
   (energy no more than SILENCE_DB below the song's loud vocal level).
2. Spikes: isolated one- or two-frame jumps (typically octave errors) are
   replaced by a median of their neighbours; real slides and vibrato change
   much more slowly than this and are preserved.
3. Blips: voiced runs shorter than MIN_VOICED_SEC are dropped (breaths,
   consonants, leakage).
4. Unreliable regions: stretches where the voice is audible but the model is
   unsure (UNSURE_CONF <= confidence < RELIABLE_CONF) are reported, so the UI
   can show them and scoring can skip them.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.ndimage import median_filter

# Thresholds validated on synthetic voices (tests/test_models.py): RMVPE gives
# 0.77-0.89 confidence from E2 (82 Hz) upward, ~0.001 on silence, but only
# ~0.1-0.4 below E2, so sub-E2 notes are treated as unreliable/unvoiced.
VOICED_CONF = 0.3
RELIABLE_CONF = 0.6
UNSURE_CONF = 0.15
SILENCE_DB = 40.0
MIN_VOICED_SEC = 0.06
SPIKE_CENTS = 300.0
MIN_REGION_SEC = 0.3


def hz_to_midi(f0: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(f0 > 0, 69.0 + 12.0 * np.log2(f0 / 440.0), np.nan)


def frame_energy_db(audio: np.ndarray, sr: int, hop_sec: float, n_frames: int) -> np.ndarray:
    """RMS level (dBFS) of mono audio in windows centred on each pitch frame."""
    mono = audio.mean(axis=0) if audio.ndim == 2 else audio
    hop = int(round(hop_sec * sr))
    win = hop * 4
    padded = np.pad(mono, (win // 2, win // 2 + hop * 2))
    out = np.empty(n_frames, dtype=np.float32)
    for i in range(n_frames):
        seg = padded[i * hop : i * hop + win]
        out[i] = np.sqrt(np.mean(seg * seg) + 1e-12)
    return 20 * np.log10(out + 1e-12)


def runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """[start, end) index pairs of consecutive True values."""
    if mask.size == 0:
        return []
    d = np.diff(np.concatenate(([0], mask.astype(np.int8), [0])))
    return list(zip(np.flatnonzero(d == 1).tolist(), np.flatnonzero(d == -1).tolist()))


@dataclass
class ReferenceContour:
    hop_sec: float
    midi: np.ndarray  # float, NaN where unvoiced
    confidence: np.ndarray
    voiced: np.ndarray  # bool
    unreliable_regions: list[tuple[float, float]] = field(default_factory=list)

    @property
    def voiced_ratio(self) -> float:
        return float(self.voiced.mean()) if self.voiced.size else 0.0

    def stats(self) -> dict[str, float | int | None]:
        v = self.midi[self.voiced]
        unreliable_sec = sum(b - a for a, b in self.unreliable_regions)
        voiced_sec = float(self.voiced.sum() * self.hop_sec)
        return {
            "frames": int(self.midi.size),
            "voicedSec": round(voiced_sec, 2),
            "voicedRatio": round(self.voiced_ratio, 4),
            "unreliableSec": round(unreliable_sec, 2),
            "rangeLowMidi": round(float(np.percentile(v, 2)), 2) if v.size else None,
            "rangeHighMidi": round(float(np.percentile(v, 98)), 2) if v.size else None,
            "meanConfidence": round(float(self.confidence[self.voiced].mean()), 3) if v.size else None,
        }


def build_contour(f0_hz: np.ndarray, confidence: np.ndarray, vocal_db: np.ndarray, hop_sec: float) -> ReferenceContour:
    n = min(f0_hz.size, confidence.size, vocal_db.size)
    f0, conf, db = f0_hz[:n], confidence[:n], vocal_db[:n]

    # 1. voicing gate
    loud_level = np.percentile(db, 95) if n else 0.0
    audible = db > loud_level - SILENCE_DB
    voiced = (conf >= VOICED_CONF) & audible & (f0 > 0)
    midi = hz_to_midi(np.where(voiced, f0, 0.0))

    # 2. spike repair inside each voiced run
    for a, b in runs(voiced):
        if b - a < 5:
            continue
        seg = midi[a:b]
        med = median_filter(seg, size=5, mode="nearest")
        spikes = np.abs(seg - med) * 100 > SPIKE_CENTS
        seg[spikes] = med[spikes]

    # 3. drop very short voiced blips
    min_frames = max(1, int(round(MIN_VOICED_SEC / hop_sec)))
    for a, b in runs(voiced):
        if b - a < min_frames:
            voiced[a:b] = False
            midi[a:b] = np.nan

    # 4. unreliable regions: voice audible, model unsure
    unsure = audible & (conf >= UNSURE_CONF) & (conf < RELIABLE_CONF)
    unsure = median_filter(unsure.astype(np.uint8), size=9, mode="nearest").astype(bool)  # merge flicker
    regions = [
        (round(a * hop_sec, 2), round(b * hop_sec, 2))
        for a, b in runs(unsure)
        if (b - a) * hop_sec >= MIN_REGION_SEC
    ]

    return ReferenceContour(hop_sec=hop_sec, midi=midi.astype(np.float32), confidence=conf.astype(np.float32), voiced=voiced, unreliable_regions=regions)
