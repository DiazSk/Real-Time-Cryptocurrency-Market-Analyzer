"""The streaming path, end to end: fixed trades in through Kafka, exact candles out of Postgres, Redis
and the API, with a TaskManager crash in the middle. Expected values are worked out by hand.

`make e2e` starts an empty stack without the live producer, runs this and removes the stack again.
"""

import json
import subprocess
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import httpx
import psycopg2
import pytest
from kafka import KafkaConsumer, KafkaProducer

from src.backfill.reconcile import reconcile_candles
from src.config import KAFKA_BOOTSTRAP_SERVERS, KAFKA_PRODUCER_CONFIG, KAFKA_TOPIC_TRADES, POSTGRES_CONNECT_KWARGS

pytestmark = pytest.mark.e2e

FLINK = "http://localhost:8082"
API = "http://localhost:8000"
# Far enough back for reconcile (which leaves the last 5 minutes alone), and aligned to a minute.
START = datetime.now(timezone.utc).replace(second=0, microsecond=0) - timedelta(minutes=30)


def trade(symbol, trade_id, second, price, size="1", **override):
    """A crypto-trades message whose event time is `second` seconds after START."""
    at = (START + timedelta(seconds=second)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    return symbol, json.dumps({
        "trade_id": trade_id, "symbol": symbol, "price": price, "size": size, "side": "buy",
        "sequence": trade_id, "event_time": at, "ingest_time": at,
    } | override)


def candle(open_, high, low, close, vwap, volume, trades):
    return tuple(Decimal(v) for v in (open_, high, low, close, vwap, volume)) + (trades,)


MINUTE_0 = [
    trade("BTC", 1, 5, "100"),
    trade("BTC", 2, 20, "110", size="2"),
    trade("BTC", 2, 20, "110", size="2"),   # sent twice
    trade("BTC", 3, 19, "90"),              # one second out of order
    trade("BTC", 4, 40, "105"),
    trade("ETH", 1, 10, "10", size="3"),    # another key, on another partition
]
MINUTE_1 = [trade("BTC", 5, 65, "106"), trade("BTC", 6, 100, "104")]
MINUTE_2_OPENS = [trade("BTC", 7, 130, "104"), trade("ETH", 2, 130, "11")]
INVALID = [
    ("BTC", "not json"),
    # A far-future timestamp on a rejected record must not advance the watermark and close windows early.
    trade("BTC", 99, 0, "-1", event_time="2099-01-01T00:00:00Z"),
]
LATE = trade("BTC", 8, 30, "200")           # belongs to minute 0, which has closed by then
MINUTE_2_REST = [trade("BTC", 9, 170, "103")]
MINUTE_3_OPENS = [trade("BTC", 10, 190, "103"), trade("ETH", 3, 190, "11")]


def eventually(check, timeout=120):
    """The first truthy result of check(), polled once a second."""
    deadline = time.monotonic() + timeout
    while not (result := check()):
        assert time.monotonic() < deadline, f"timed out after {timeout}s"
        time.sleep(1)
    return result


@pytest.fixture(scope="module")
def db():
    project = subprocess.run(
        ["docker", "inspect", "postgres", "--format", '{{index .Config.Labels "com.docker.compose.project"}}'],
        capture_output=True, text=True).stdout.strip()
    if project != "crypto-e2e":
        pytest.exit("Refusing to write made-up trades into a real database; use `make e2e`.", returncode=2)
    conn = psycopg2.connect(**POSTGRES_CONNECT_KWARGS)
    conn.autocommit = True
    yield conn
    conn.close()


def candles(db):
    """{(symbol, minutes after START): candle}"""
    with db.cursor() as cur:
        cur.execute("""
            SELECT c.symbol, p.window_start, open_price, high_price, low_price, close_price, vwap, volume, trade_count
            FROM price_aggregates_1m p JOIN cryptocurrencies c ON c.id = p.crypto_id""")
        return {(s, int((start - START).total_seconds() // 60)): tuple(rest) for s, start, *rest in cur}


def stored_trade_ids(db, symbol):
    with db.cursor() as cur:
        cur.execute("""SELECT trade_id FROM raw_trades r JOIN cryptocurrencies c ON c.id = r.crypto_id
                       WHERE c.symbol = %s ORDER BY 1""", (symbol,))
        return [i for (i,) in cur]


def send(messages):
    producer = KafkaProducer(**KAFKA_PRODUCER_CONFIG)
    for key, value in messages:
        producer.send(KAFKA_TOPIC_TRADES, key=key, value=value)
    producer.flush()
    producer.close()


def completed_checkpoints():
    try:
        jobs = httpx.get(f"{FLINK}/jobs").json()["jobs"]
        running = next(j["id"] for j in jobs if j["status"] == "RUNNING")
        return httpx.get(f"{FLINK}/jobs/{running}/checkpoints").json()["counts"]["completed"]
    except (httpx.HTTPError, StopIteration, KeyError):
        return -1


def test_streaming_pipeline(db):
    first = MINUTE_0 + INVALID + MINUTE_1 + MINUTE_2_OPENS
    send(first)

    # Minutes 0 and 1 close once every partition has moved on or gone idle.
    expected = {
        ("BTC", 0): candle("100", "110", "90", "105", "103", "5", 4),
        ("ETH", 0): candle("10", "10", "10", "10", "10", "3", 1),
        ("BTC", 1): candle("106", "106", "104", "104", "105", "2", 2),
    }
    eventually(lambda: len(candles(db)) >= len(expected))
    assert candles(db) == expected

    latest = httpx.get(f"{API}/api/v1/latest/BTC")
    assert latest.headers["x-data-source"] == "redis"
    assert Decimal(str(latest.json()["close"])) == 104

    dead_letters = KafkaConsumer(
        "crypto-trades-dlq", bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS, auto_offset_reset="earliest",
        consumer_timeout_ms=10_000)
    rejected = [json.loads(m.value) for m in dead_letters]
    dead_letters.close()
    assert sorted(r["raw"] for r in rejected) == sorted(raw for _, raw in INVALID)
    assert all(r["error"] for r in rejected)

    # Kill Flink's worker while minute 2 is open and checkpointed, then replay everything already sent.
    before = completed_checkpoints()
    eventually(lambda: completed_checkpoints() > before, timeout=60)
    subprocess.run(["docker", "kill", "flink-taskmanager"], check=True, capture_output=True)
    subprocess.run(["docker", "start", "flink-taskmanager"], check=True, capture_output=True)
    send(MINUTE_0 + MINUTE_1 + MINUTE_2_OPENS + [LATE] + MINUTE_2_REST + MINUTE_3_OPENS)

    expected |= {
        ("BTC", 2): candle("104", "104", "103", "103", "103.5", "2", 2),  # one trade from before the crash
        ("ETH", 2): candle("11", "11", "11", "11", "11", "1", 1),
    }
    eventually(lambda: len(candles(db)) >= len(expected))
    assert candles(db) == expected
    assert eventually(lambda: stored_trade_ids(db, "BTC") == list(range(1, 11)), timeout=30)
    assert stored_trade_ids(db, "ETH") == [1, 2, 3]

    # The late trade missed its candle but was stored, so the batch job can put it back.
    reconcile_candles(db)
    assert candles(db)["BTC", 0] == candle("100", "200", "90", "105", "119.16666667", "6", 5)
