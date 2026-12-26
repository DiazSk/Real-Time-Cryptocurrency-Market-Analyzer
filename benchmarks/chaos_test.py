"""Chaos test: inject 8 failures and measure recovery time, lost trades and candle consistency.

Run with `make chaos-test` against the stack started by `make start`.
"""

import argparse
import asyncio
import json
import subprocess
import sys
import time
from collections import Counter
from datetime import timedelta

import asyncpg
import httpx
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from benchmarks.common import API_URL, ROOT, WS_URL, query, require_stack, run_conditions, utcnow, write_results
from benchmarks.stats import parse_send_errors, send_errors_delta
from src.config import POSTGRES_CONNECT_KWARGS

SCENARIOS = ["taskmanager", "jobmanager", "kafka", "kafka_outage", "postgres", "redis", "flink_without_redis", "producer"]
BASELINE_S, OUTAGE_S, RECOVERY_TIMEOUT_S, SETTLE_S = 60, 30, 300, 60 + 70
KAFKA_OUTAGE_S = 180
REPAIR_WAIT_S = 330  # the repair jobs leave the last 5 minutes to Flink
CHECKS_SQL = (ROOT / "benchmarks" / "checks.sql").read_text()

stopped_containers = set()  # restarted on exit, even after Ctrl-C


def docker(*args):
    subprocess.run(["docker", *args], check=True, capture_output=True, text=True)


def stop_container(name):
    """Track before stopping: a Ctrl-C that lands mid-`docker stop` must still restore the container."""
    stopped_containers.add(name)
    docker("stop", name)


def send_errors_now():
    out = subprocess.run(["docker", "logs", "--tail", "500", "producer"], capture_output=True, text=True)
    return parse_send_errors(out.stdout + out.stderr)


def flink_running():
    try:
        jobs = httpx.get("http://localhost:8082/jobs/overview", timeout=3).json()["jobs"]
        # The job's own state turns RUNNING before any task is deployed, so count the tasks.
        return any(j["tasks"]["running"] == j["tasks"]["total"] > 0 for j in jobs)
    except (httpx.HTTPError, KeyError, ValueError):
        return False


async def rows_since(ts):
    try:
        rows = await query("SELECT EXISTS (SELECT 1 FROM raw_trades WHERE ingest_time > $1) AS e", ts)
        return rows[0]["e"]
    except (OSError, asyncpg.PostgresError, asyncio.TimeoutError):
        return False  # Postgres is down or restarting


async def wait_recovered(t_cleared):
    """First moment every Flink task runs and a trade ingested since then is in raw_trades.

    Trades alone prove nothing: a TaskManager keeps writing for a while after its JobManager died.
    """
    deadline = time.monotonic() + RECOVERY_TIMEOUT_S
    running_since = None
    while time.monotonic() < deadline:
        if not flink_running():
            running_since = None
        elif running_since is None:
            running_since = max(utcnow(), t_cleared)
        elif await rows_since(running_since):
            return utcnow()
        await asyncio.sleep(1)
    return None


async def probe_latest(stop):
    ok = total = 0
    sources = Counter()
    async with httpx.AsyncClient(base_url=API_URL, timeout=2) as client:
        while not stop.is_set():
            total += 1
            try:
                r = await client.get("/api/v1/latest/BTC")
                if r.status_code == 200:
                    ok += 1
                    sources[r.headers.get("x-data-source", "none")] += 1
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.2)
    return {"requests": total, "availability": ok / total if total else None, "sources": dict(sources)}


async def first_trade_after(cleared, cleared_at):
    """Seconds from `docker start redis` to the first WS trade frame for a trade made after it."""
    async with connect(f"{WS_URL}/ws/prices/ALL", open_timeout=30) as ws:
        await cleared.wait()
        deadline = time.monotonic() + RECOVERY_TIMEOUT_S
        while time.monotonic() < deadline:
            try:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=deadline - time.monotonic()))
            except (asyncio.TimeoutError, ConnectionClosed):
                return None
            if msg.get("type") == "trade" and float(msg.get("time") or 0) > cleared_at[0]:
                return time.time() - cleared_at[0]
    return None


async def run_scenario(name):
    if not await rows_since(utcnow() - timedelta(seconds=30)):
        raise RuntimeError("no trades in the last 30 s; the pipeline isn't flowing")
    print(f"[{name}] baseline {BASELINE_S}s")
    await asyncio.sleep(BASELINE_S)
    errors_before = send_errors_now()
    extra, outage = {}, 0
    t_fault = utcnow()
    print(f"[{name}] fault")
    if name == "taskmanager":
        docker("restart", "flink-taskmanager")
    elif name == "jobmanager":
        docker("kill", "flink-jobmanager")
        docker("start", "flink-jobmanager")
    elif name == "kafka":
        docker("restart", "kafka")
    elif name in ("kafka_outage", "postgres"):
        container, outage = ("kafka", KAFKA_OUTAGE_S) if name == "kafka_outage" else ("postgres", OUTAGE_S)
        stop_container(container)
        await asyncio.sleep(outage)
        docker("start", container)
        stopped_containers.discard(container)
    elif name == "flink_without_redis":
        # Redis stays down until the end of the scenario: Flink has to come back without it.
        stop_container("redis")
        docker("restart", "flink-taskmanager", "flink-jobmanager")
    elif name == "redis":
        stop_probe, cleared, cleared_at = asyncio.Event(), asyncio.Event(), [0.0]
        probe = asyncio.create_task(probe_latest(stop_probe))
        ws_task = asyncio.create_task(first_trade_after(cleared, cleared_at))
        await asyncio.sleep(2)  # let the WS client connect before Redis goes away
        stop_container("redis")
        await asyncio.sleep(OUTAGE_S)
        docker("start", "redis")
        stopped_containers.discard("redis")
        cleared_at[0] = time.time()
        cleared.set()
        outage = OUTAGE_S  # probe and WS tasks keep running; collected after the settle below
    elif name == "producer":
        docker("kill", "producer")  # SIGKILL: no chance to flush what it had buffered
        docker("start", "producer")
    t_cleared = utcnow()

    t_recovered = await wait_recovered(t_cleared)
    print(f"[{name}] recovered={t_recovered is not None}; settling {SETTLE_S}s")
    flink = flink_running()
    await asyncio.sleep(SETTLE_S)
    if name == "redis":
        stop_probe.set()
        extra["api_probe"] = await probe
        extra["ws_trade_resumed_seconds"] = await ws_task
    if name == "flink_without_redis":
        docker("start", "redis")
        stopped_containers.discard("redis")

    t0 = t_fault - timedelta(seconds=60)
    t1 = (t_recovered or utcnow()) + timedelta(seconds=60)
    gaps = await query("SELECT * FROM chaos_gaps($1, $2)", t0, t1)
    mismatches = await query("SELECT * FROM chaos_candle_mismatches($1, $2)", t0, t1)
    return {
        "name": name,
        "t_fault": t_fault,
        "t_cleared": t_cleared,
        "t_recovered": t_recovered,
        "recovered": t_recovered is not None,
        "recovery_seconds": (t_recovered - t_fault).total_seconds() if t_recovered else None,
        "outage_seconds": outage,
        "gaps_by_symbol": {r["symbol"]: r["gaps"] for r in gaps},
        "gaps_total": sum(r["gaps"] for r in gaps),
        "candle_mismatches": [dict(r) for r in mismatches],
        "send_errors_delta": send_errors_delta(errors_before, send_errors_now()),
        "flink_running": flink,
    } | extra


async def after_repair(t0, t1):
    """What is still missing once the hourly batch jobs have run: the number a user of the data sees."""
    print(f"waiting {REPAIR_WAIT_S}s, then running the gap repair and reconcile jobs")
    await asyncio.sleep(REPAIR_WAIT_S)
    exit_codes = {job: subprocess.run([sys.executable, "-m", "src.backfill", job], cwd=ROOT).returncode
                  for job in ("gaps", "reconcile")}  # recorded, not raised: the scenarios' results must survive
    gaps = await query("SELECT * FROM chaos_gaps($1, $2)", t0, t1)
    mismatches = await query("SELECT * FROM chaos_candle_mismatches($1, $2)", t0, t1)
    return {"from": t0, "to": t1, "repair_exit_codes": exit_codes, "gaps_total": sum(r["gaps"] for r in gaps),
            "candle_mismatches": [dict(r) for r in mismatches]}


async def run(names):
    conn = await asyncpg.connect(**POSTGRES_CONNECT_KWARGS)
    try:
        await conn.execute(CHECKS_SQL)
    finally:
        await conn.close()
    results, started = [], utcnow()
    for name in names:
        try:
            results.append(await run_scenario(name))
        except Exception as e:  # record and move on; restore happens in main()'s finally
            print(f"[{name}] ERROR {e}")
            results.append({"name": name, "error": str(e), "recovered": False})
            for c in list(stopped_containers):
                docker("start", c)
                stopped_containers.discard(c)
    return results, await after_repair(started, utcnow())


def summarize(results, repaired):
    print("\nscenario             recovered  recovery s  gaps  candle mismatches  send_errors")
    for r in results:
        rec = "-" if r.get("recovery_seconds") is None else f"{r['recovery_seconds']:.1f}"
        print(f"{r['name']:<20} {str(r.get('recovered')):<10} {rec:>10}  {r.get('gaps_total', '-'):>4}  "
              f"{len(r.get('candle_mismatches', [])):>17}  {r.get('send_errors_delta', '-')}")
        if "api_probe" in r:
            print(f"              API availability {r['api_probe']['availability']}, sources {r['api_probe']['sources']}, "
                  f"WS trades resumed after {r['ws_trade_resumed_seconds']}s")
    print(f"\nAfter the repair jobs, over the whole run: {repaired['gaps_total']} trades missing, "
          f"{len(repaired['candle_mismatches'])} wrong candles")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", choices=SCENARIOS, action="append", help="run just these scenarios")
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    require_stack()
    started = utcnow()
    try:
        results, repaired = asyncio.run(run(args.only or SCENARIOS))
    finally:
        for c in list(stopped_containers):
            print(f"restoring {c}")
            docker("start", c)
    summarize(results, repaired)
    if not args.no_save:
        path = write_results("chaos", {"started": started, "conditions": run_conditions(), "scenarios": results,
                                       "after_repair": repaired})
        print(f"\nWrote {path}")


if __name__ == "__main__":
    main()
