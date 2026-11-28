"""Long-running task support: progress reporting and cooperative cancellation."""

from __future__ import annotations

import threading
import time
from typing import Any, Callable

Notify = Callable[[str, dict[str, Any]], None]


class Cancelled(Exception):
    """Raised inside a task when the app asked to cancel it."""


class TaskContext:
    """Handed to task methods. Call ``progress`` often; it also checks for cancellation."""

    MIN_INTERVAL_S = 0.05  # throttle progress messages to ~20/s

    def __init__(self, task_id: str, notify: Notify) -> None:
        self.task_id = task_id
        self._notify = notify
        self._cancel = threading.Event()
        self._last_sent = 0.0

    @property
    def cancelled(self) -> bool:
        return self._cancel.is_set()

    def cancel(self) -> None:
        self._cancel.set()

    def check_cancelled(self) -> None:
        if self._cancel.is_set():
            raise Cancelled()

    def progress(self, fraction: float, stage: str, *, force: bool = False) -> None:
        self.check_cancelled()
        now = time.monotonic()
        if not force and fraction < 1.0 and now - self._last_sent < self.MIN_INTERVAL_S:
            return
        self._last_sent = now
        self._notify(
            "task.progress",
            {"taskId": self.task_id, "fraction": max(0.0, min(1.0, float(fraction))), "stage": stage},
        )

    def sleep(self, seconds: float) -> None:
        """Interruptible sleep: wakes immediately on cancel."""
        if self._cancel.wait(seconds):
            raise Cancelled()


class TaskRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._tasks: dict[str, TaskContext] = {}

    def create(self, task_id: str, notify: Notify) -> TaskContext:
        with self._lock:
            if task_id in self._tasks:
                raise ValueError(f"Task {task_id} already running")
            ctx = TaskContext(task_id, notify)
            self._tasks[task_id] = ctx
            return ctx

    def remove(self, task_id: str) -> None:
        with self._lock:
            self._tasks.pop(task_id, None)

    def cancel(self, task_id: str) -> bool:
        with self._lock:
            ctx = self._tasks.get(task_id)
        if ctx is None:
            return False
        ctx.cancel()
        return True

    def cancel_all(self) -> None:
        with self._lock:
            tasks = list(self._tasks.values())
        for ctx in tasks:
            ctx.cancel()
