"""RPC methods. Analysis methods (separation, pitch) are added in Phase 3."""

from __future__ import annotations

import platform

from . import __version__
from .rpc import INVALID_PARAMS, RpcError, Server
from .tasks import TaskContext


def register(server: Server) -> None:
    @server.method("engine.info")
    def engine_info() -> dict[str, str]:
        return {
            "engineVersion": __version__,
            "python": platform.python_version(),
            "platform": f"{platform.system()} {platform.machine()}",
        }

    @server.method("engine.ping")
    def ping() -> str:
        return "pong"

    @server.method("task.cancel", inline=True)
    def task_cancel(taskId: str) -> bool:  # noqa: N803 - JSON field name
        return server.tasks.cancel(taskId)

    @server.method("demo.run", task=True)
    def demo_run(ctx: TaskContext, seconds: float) -> dict[str, int]:
        """Diagnostic task: reports progress for `seconds`, cancellable at any point."""
        if not isinstance(seconds, (int, float)) or not 0 < seconds <= 60:
            raise RpcError(INVALID_PARAMS, "seconds must be in (0, 60]")
        steps = int(seconds * 20)
        for i in range(steps):
            ctx.progress(i / steps, f"step {i + 1} of {steps}")
            ctx.sleep(seconds / steps)
        ctx.progress(1.0, "done", force=True)
        return {"steps": steps}

    @server.method("engine.device")
    def engine_device() -> dict:
        """GPU/CPU details. Separate from engine.info because importing torch takes seconds."""
        from .device import device_info

        return device_info()

    @server.method("audio.compress")
    def audio_compress(inputPath: str, outputPath: str) -> dict:  # noqa: N803
        """Voice recording WAV → Ogg/Opus (~0.3 MB per minute). Opus needs 8/12/16/24/48 kHz."""
        from pathlib import Path

        import soundfile as sf

        data, sr = sf.read(inputPath, dtype="float32")
        if sr not in (8000, 12000, 16000, 24000, 48000):
            from .audio_io import resample_mono

            data, sr = resample_mono(data, sr, 24000), 24000
        out = Path(outputPath)
        tmp = out.with_suffix(out.suffix + ".part")
        sf.write(tmp, data, sr, format="OGG", subtype="OPUS")
        tmp.replace(out)
        return {"bytes": out.stat().st_size, "sampleRate": sr}

    @server.method("variant.render", task=True)
    def variant_render(ctx: TaskContext, analysisDir: str, speedPct: int, semitones: int) -> dict:  # noqa: N803
        from .variants import render_variant

        return render_variant(ctx, analysisDir, int(speedPct), int(semitones))

    @server.method("analysis.run", task=True)
    def analysis_run(ctx: TaskContext, inputPath: str, outputDir: str, separator: str = "melband") -> dict:  # noqa: N803
        from .analysis import run_analysis

        return run_analysis(ctx, inputPath, outputDir, separator)
