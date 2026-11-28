"""Speed/key rendering against ground truth (needs engine/tools/rubberband)."""

from __future__ import annotations

import json

import numpy as np
import pytest
import soundfile as sf

from muzi_engine.device import tools_dir
from muzi_engine.tasks import Cancelled, TaskContext
from muzi_engine.variants import render_variant

pytestmark = pytest.mark.skipif(not (tools_dir() / "rubberband" / "rubberband.exe").is_file(), reason="Rubber Band not installed")
SR = 44_100


def tone(f0: float, seconds: float) -> np.ndarray:
    t = np.arange(int(seconds * SR)) / SR
    x = sum((0.4 / k) * np.sin(2 * np.pi * f0 * k * t) for k in range(1, 7)) * 0.5
    return np.stack([x, x], 1).astype(np.float32)


def pitch_hz(x: np.ndarray) -> float:
    """Autocorrelation pitch of a mono segment (80–1000 Hz)."""
    x = x - x.mean()
    ac = np.correlate(x, x, "full")[len(x) - 1 :]
    lo, hi = SR // 1000, SR // 80
    lag = lo + int(np.argmax(ac[lo:hi]))
    a, b, c = ac[lag - 1], ac[lag], ac[lag + 1]
    return SR / (lag + 0.5 * (a - c) / (a - 2 * b + c))


@pytest.fixture
def analysis(tmp_path):
    d = tmp_path / "analysis"
    d.mkdir()
    sf.write(d / "vocals.flac", tone(220, 14), SR, subtype="PCM_24")
    sf.write(d / "instrumental.flac", tone(110, 14), SR, subtype="PCM_24")
    return d


def ctx() -> TaskContext:
    return TaskContext("t", lambda *_: None)


def test_speed_and_key_are_exact_across_chunk_joins(analysis):
    meta = render_variant(ctx(), str(analysis), 80, 2, chunk_sec=5, overlap_sec=0.5)
    out = analysis / "variants" / "s80_k+2"
    assert meta["key"] == "s80_k+2"
    for stem, f0 in (("vocals", 220), ("instrumental", 110)):
        y, sr = sf.read(out / f"{stem}.flac", always_2d=True)
        assert sr == SR
        assert abs(len(y) / SR - 14 / 0.8) < 0.05  # 17.5 s
        target = f0 * 2 ** (2 / 12)
        # sample pitch in the middle of chunks and right at the joins (5 s, 10 s input → 6.25 s, 12.5 s output)
        for t in (2.0, 6.25, 9.0, 12.5, 15.0):
            seg = y[int(t * SR) : int((t + 0.1) * SR), 0]
            cents = 1200 * np.log2(pitch_hz(seg) / target)
            assert abs(cents) < 10, f"{stem} at {t}s off by {cents:.1f} c"
        # no level dips at the crossfades
        rms = np.sqrt(np.convolve(y[:, 0] ** 2, np.ones(2205) / 2205, "valid"))[SR : -SR]
        assert rms.min() > 0.8 * np.median(rms)


def test_speed_only_keeps_pitch(analysis):
    render_variant(ctx(), str(analysis), 70, 0, chunk_sec=5, overlap_sec=0.5)
    y, _ = sf.read(analysis / "variants" / "s70_k+0" / "vocals.flac", always_2d=True)
    assert abs(len(y) / SR - 20) < 0.05
    assert abs(1200 * np.log2(pitch_hz(y[5 * SR : 5 * SR + 4410, 0]) / 220)) < 10


def test_cached_second_time(analysis):
    first = render_variant(ctx(), str(analysis), 90, -1, chunk_sec=5, overlap_sec=0.5)
    second = render_variant(ctx(), str(analysis), 90, -1, chunk_sec=5, overlap_sec=0.5)
    assert first == second == json.loads((analysis / "variants" / "s90_k-1" / "meta.json").read_text())


def test_cancel_leaves_nothing(analysis):
    c = TaskContext("t", lambda _m, p: c.cancel() if p["fraction"] > 0.05 else None)
    with pytest.raises(Cancelled):
        render_variant(c, str(analysis), 75, 3, chunk_sec=2, overlap_sec=0.25)
    assert not any((analysis / "variants").glob("*"))


def test_cancel_is_prompt_even_mid_chunk(analysis):
    """Regression: cancel used to wait for a whole chunk (up to ~20 s on real songs)."""
    import threading
    import time

    c = TaskContext("t", lambda *_: None)
    threading.Timer(0.5, c.cancel).start()
    t0 = time.perf_counter()
    with pytest.raises(Cancelled):
        render_variant(c, str(analysis), 70, -4, chunk_sec=14, overlap_sec=0.5)  # one big chunk per stem
    assert time.perf_counter() - t0 < 2.0


def test_overlapping_renders_of_same_key_do_not_break_each_other(analysis):
    """Regression: a cancelled render's cleanup deleted the files of the render that replaced it."""
    import threading

    c1 = TaskContext("a", lambda *_: None)
    errors: list[BaseException] = []

    def first() -> None:
        try:
            render_variant(c1, str(analysis), 85, -2, chunk_sec=3, overlap_sec=0.25)
        except BaseException as e:  # noqa: BLE001
            errors.append(e)

    t = threading.Thread(target=first)
    t.start()
    threading.Timer(0.3, c1.cancel).start()
    meta = render_variant(ctx(), str(analysis), 85, -2, chunk_sec=3, overlap_sec=0.25)  # same key, concurrently
    t.join()
    assert meta["key"] == "s85_k-2"
    assert all(isinstance(e, Cancelled) for e in errors)
    assert (analysis / "variants" / "s85_k-2" / "vocals.flac").is_file()
    assert not list((analysis / "variants").glob("*.tmp"))


def test_rejects_out_of_range(analysis):
    with pytest.raises(ValueError):
        render_variant(ctx(), str(analysis), 50, 0)
    with pytest.raises(ValueError):
        render_variant(ctx(), str(analysis), 100, 9)
