"""Shared plumbing for the benchmark scripts: DB access, stack check, results files."""

import json
import os
import platform
import resource
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import asyncpg
import httpx

from src.config import POSTGRES_CONNECT_KWARGS

API_URL = "http://localhost:8000"
WS_URL = "ws://localhost:8000"
ROOT = Path(__file__).resolve().parent.parent
RESULTS_DIR = ROOT / "benchmarks" / "results"


def utcnow():
    return datetime.now(timezone.utc)


async def query(sql, *args):
    """One short-lived connection per call, so a Postgres restart can't strand the script."""
    conn = await asyncpg.connect(**POSTGRES_CONNECT_KWARGS, timeout=5)
    try:
        return await conn.fetch(sql, *args)
    finally:
        await conn.close()


def raise_fd_limit():
    """400 WebSocket clients need more than macOS's default 256 open files."""
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    target = 4096 if hard == resource.RLIM_INFINITY else min(4096, hard)
    if soft < target:
        resource.setrlimit(resource.RLIMIT_NOFILE, (target, hard))


def require_stack():
    """Exit unless the API answers on :8000 and `postgres` is this project's container, not another database."""
    port = subprocess.run(["docker", "port", "postgres", "5432"], capture_output=True, text=True).stdout
    try:
        healthy = httpx.get(f"{API_URL}/health", timeout=5).is_success
    except httpx.HTTPError:
        healthy = False
    if ":5433" not in port or not healthy:
        sys.exit("The local stack isn't up and healthy; run `make start` first.")


def run_conditions():
    """Where the numbers came from; stored in every results file."""
    docker_mem = subprocess.run(
        ["docker", "info", "--format", "{{.MemTotal}}"], capture_output=True, text=True
    ).stdout.strip()
    return {
        "host": platform.platform(),
        "cpu_count": os.cpu_count(),
        "docker_mem_bytes": int(docker_mem) if docker_mem.isdigit() else None,
        "api_workers": 1,
        "load_generator": "same machine as the stack",
    }


def write_results(kind, payload):
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    path = RESULTS_DIR / f"{utcnow():%Y-%m-%d}-{kind}.json"
    path.write_text(json.dumps(payload, indent=2, default=str) + "\n")
    return path
