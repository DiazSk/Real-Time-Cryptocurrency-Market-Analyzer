from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pyarrow as pa

from src.lake.archive import ARROW_SCHEMA
from src.lake.verify import candles_from_trades, count_differences

T0 = datetime(2026, 12, 20, tzinfo=timezone.utc)


def test_candles_follow_event_time_then_trade_id():
    rows = [(3, 40, "105", "1"), (2, 20, "110", "2"), (1, 20, "100", "1"), (4, 61, "90", "3")]
    trades = pa.Table.from_pylist([{
        "symbol": "BTC", "trade_id": i, "price": Decimal(p), "size": Decimal(s), "side": "buy", "sequence": i,
        "event_time": T0 + timedelta(seconds=sec), "ingest_time": T0, "source": "stream",
    } for i, sec, p, s in rows], schema=ARROW_SCHEMA)
    got = sorted(tuple(r.values()) for r in candles_from_trades(trades).to_pylist())
    d = Decimal
    assert got == [
        ("BTC", T0, d(100), d(110), d(100), d(105), d(4), 3),
        ("BTC", T0 + timedelta(minutes=1), d(90), d(90), d(90), d(90), d(3), 1),
    ]


def test_a_candle_missing_from_either_side_is_a_difference():
    trades = pa.Table.from_pylist([{
        "symbol": "BTC", "trade_id": i, "price": Decimal(100), "size": Decimal(1), "side": "buy", "sequence": i,
        "event_time": T0 + timedelta(minutes=i), "ingest_time": T0, "source": "stream",
    } for i in range(3)], schema=ARROW_SCHEMA)
    candles = candles_from_trades(trades)
    assert count_differences(candles, candles) == 0
    assert count_differences(candles.slice(1), candles) == 1  # the lake lacks a minute
    assert count_differences(candles, candles.slice(1)) == 1  # TimescaleDB lacks a minute
    wrong = candles.set_column(6, "volume", pa.array([Decimal(2)] * 3, candles.schema.field("volume").type))
    assert count_differences(wrong, candles) == 3  # a changed candle counts once
