from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import time

ENABLED: bool = os.environ.get("QWEN_OFFLOAD", "1") != "0"
STRATA_BIN: str = os.environ.get("STRATA_BIN") or shutil.which("strata") or "strata"
QWEN_PROFILES: list[str] = [
    p.strip() for p in os.environ.get("QWEN_PROFILES", "").split(",") if p.strip()
]
QWEN_RESTORE_IDLE_S: float = float(os.environ.get("QWEN_RESTORE_IDLE_S", "300"))

_stopped: list[str] = []
_last_job_end: float = 0.0


def _strata(*args: str, timeout: float) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [STRATA_BIN, *args],
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def _profiles() -> list[str]:
    if QWEN_PROFILES:
        return list(QWEN_PROFILES)
    proc = _strata("profile", "list", timeout=15)
    if proc.returncode != 0:
        raise RuntimeError(
            f"strata profile list failed ({proc.returncode}): {proc.stderr.strip()}"
        )
    names: list[str] = []
    for line in proc.stdout.splitlines():
        parts = line.split()
        if parts:
            names.append(parts[0])
    return names


def _running(profile: str) -> bool:
    proc = _strata("runtime", "status", "--profile", profile, "--json", timeout=15)
    data = json.loads(proc.stdout)
    return bool(data.get("ok") is True and data.get("state") != "stopped")


def free_gpu() -> str:
    if not ENABLED:
        return "disabled"
    stopped_now: list[str] = []
    failed: list[str] = []
    for name in _profiles():
        if not _running(name):
            continue
        proc = _strata(
            "runtime", "stop", "--profile", name, "--wait", "60", "--json", timeout=75
        )
        if proc.returncode == 0:
            stopped_now.append(name)
            if name not in _stopped:
                _stopped.append(name)
        else:
            failed.append(name)
    if failed:
        return f"failed:{','.join(failed)}"
    if stopped_now:
        return f"stopped:{','.join(stopped_now)}"
    return "none"


def load() -> str:
    """Start the chat model and wait until it answers. Says whether that was needed."""
    names = _profiles()
    if len(names) != 1:
        raise RuntimeError(f"Set QWEN_PROFILES to the one model to load. Found: {', '.join(names) or 'none'}")
    name = names[0]
    if _running(name):
        return "running"
    proc = _strata(
        "runtime", "start", "--profile", name, "--wait", "240", "--json", timeout=255
    )
    if proc.returncode != 0:
        raise RuntimeError(f"{name} did not start: {(proc.stderr or proc.stdout).strip()[-300:]}")
    if name in _stopped:
        _stopped.remove(name)
    return "started"


def note_job_end() -> None:
    global _last_job_end
    _last_job_end = time.monotonic()


def restore_if_idle() -> None:
    if not _stopped or time.monotonic() - _last_job_end < QWEN_RESTORE_IDLE_S:
        return
    names = list(_stopped)
    _stopped.clear()
    for name in names:
        proc = _strata(
            "runtime", "start", "--profile", name, "--wait", "120", "--json", timeout=135
        )
        if proc.returncode != 0:
            print(
                f"qwen restore failed for {name} ({proc.returncode}): {proc.stderr.strip()}",
                file=sys.stderr,
            )


async def idle_restorer(lock: asyncio.Lock) -> None:
    while True:
        await asyncio.sleep(30)
        if not lock.locked():
            await asyncio.to_thread(restore_if_idle)
