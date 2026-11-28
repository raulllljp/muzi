"""Fast tests for contour clean-up and tonic detection (no GPU, no models)."""

from __future__ import annotations

import numpy as np

from muzi_engine.pitch.contour import build_contour, hz_to_midi, runs
from muzi_engine.pitch.tonic import estimate_tonic

HOP = 0.01


def midi_to_hz(m):
    return 440.0 * 2 ** ((np.asarray(m, dtype=float) - 69) / 12)


def test_hz_to_midi():
    assert np.allclose(hz_to_midi(np.array([440.0, 261.6256])), [69.0, 60.0], atol=1e-3)
    assert np.isnan(hz_to_midi(np.array([0.0]))[0])


def test_runs():
    assert runs(np.array([0, 1, 1, 0, 1], bool)) == [(1, 3), (4, 5)]


def test_spike_repaired_but_vibrato_kept():
    n = 300
    m = 64 + 0.3 * np.sin(2 * np.pi * 5.5 * np.arange(n) * HOP)  # ±30 c vibrato
    m[150] = 76  # one-frame octave error
    c = build_contour(midi_to_hz(m), np.full(n, 0.9), np.zeros(n), HOP)
    assert abs(c.midi[150] - 64) < 0.5
    assert c.midi[10:140].max() - c.midi[10:140].min() > 0.5  # vibrato survives


def test_short_blips_removed_and_quiet_frames_unvoiced():
    n = 400
    f0 = np.full(n, midi_to_hz(60))
    conf = np.zeros(n)
    conf[100:300] = 0.9  # 2 s of singing
    conf[350:353] = 0.9  # 30 ms blip
    db = np.full(n, -20.0)
    db[200:220] = -80  # inaudible stretch
    c = build_contour(f0, conf, db, HOP)
    assert c.voiced[100:200].all()
    assert not c.voiced[350:353].any()
    assert not c.voiced[200:220].any()


def test_unreliable_region_reported():
    n = 300
    conf = np.full(n, 0.9)
    conf[100:180] = 0.4  # audible but unsure for 0.8 s
    c = build_contour(np.full(n, 300.0), conf, np.zeros(n), HOP)
    assert len(c.unreliable_regions) == 1
    a, b = c.unreliable_regions[0]
    assert 0.9 <= a <= 1.1 and 1.7 <= b <= 1.9


def _melody_frames(notes, frames_per_note=60):
    m = np.repeat(np.array(notes, float), frames_per_note)
    return m, np.ones(m.size, bool), np.full(m.size, 0.9)


def test_tonic_major_melody():
    # D major tune ending on the tonic: D E F# G A F# E D, A D
    m, v, c = _melody_frames([62, 64, 66, 67, 69, 66, 64, 62, 69, 62, 62])
    t = estimate_tonic(m, v, c)
    assert t is not None and t.name == "D"


def test_tonic_indian_sa_pa_drone_style():
    # Melody around Sa=C# with frequent Pa (G#) and Sa in two octaves
    m, v, c = _melody_frames([61, 63, 65, 68, 68, 73, 70, 68, 65, 63, 61, 61, 68, 61])
    t = estimate_tonic(m, v, c)
    assert t is not None and t.name == "C#"


def test_tonic_detuned_song():
    # Same D major tune, 20 cents sharp (not A440)
    m, v, c = _melody_frames([62, 64, 66, 67, 69, 66, 64, 62, 69, 62, 62])
    t = estimate_tonic(m + 0.2, v, c)
    assert t is not None and t.name == "D" and 10 <= t.offset_cents <= 30


def test_tonic_needs_enough_singing():
    m, v, c = _melody_frames([60], frames_per_note=50)
    assert estimate_tonic(m, v, c) is None
