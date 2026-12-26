"""Proves the archive is usable: rebuilds one day's candles from the lake and compares them to TimescaleDB."""

from datetime import date

import pyarrow as pa
import pyarrow.compute as pc
from pyiceberg.table import Table

from src.lake.archive import TIMESTAMP, bounds, copy_to_arrow, on_day

PRICE, SIZE = pa.decimal128(20, 8), pa.decimal128(28, 10)
CANDLES_SQL = """
COPY (
    SELECT c.symbol, window_start AT TIME ZONE 'UTC' AS minute, open_price AS open, high_price AS high,
           low_price AS low, close_price AS close, volume, trade_count AS trades
    FROM price_aggregates_1m p JOIN cryptocurrencies c ON c.id = p.crypto_id
    WHERE window_start >= '{start}' AND window_start < '{end}'
) TO STDOUT WITH (FORMAT csv, HEADER)
"""
CANDLE_SCHEMA = pa.schema([
    ("symbol", pa.string()), ("minute", TIMESTAMP), ("open", PRICE), ("high", PRICE), ("low", PRICE),
    ("close", PRICE), ("volume", SIZE), ("trades", pa.int64()),
])


def candles_from_trades(trades: pa.Table) -> pa.Table:
    trades = trades.sort_by([("event_time", "ascending"), ("trade_id", "ascending")])
    trades = trades.append_column("minute", pc.floor_temporal(trades["event_time"], unit="minute"))
    # Arrow has no first/last for decimals: find each minute's first and last row, then look up the price.
    trades = trades.append_column("row", pa.array(range(trades.num_rows)))
    grouped = trades.group_by(["symbol", "minute"]).aggregate([
        ("row", "min"), ("row", "max"), ("price", "max"), ("price", "min"), ("size", "sum"), ("row", "count"),
    ])
    price = trades["price"]
    return pa.table({
        "symbol": grouped["symbol"], "minute": grouped["minute"],
        "open": price.take(grouped["row_min"]), "high": grouped["price_max"],
        "low": grouped["price_min"], "close": price.take(grouped["row_max"]),
        "volume": grouped["size_sum"], "trades": grouped["row_count"],
    }).cast(CANDLE_SCHEMA)


def count_differences(a: pa.Table, b: pa.Table) -> int:
    """How many candles are missing from either side or not identical."""
    a, b = ({(r["symbol"], r["minute"]): r for r in t.to_pylist()} for t in (a, b))
    return sum(a.get(key) != b.get(key) for key in a.keys() | b.keys())


def verify_day(conn, table: Table, day: date) -> tuple[int, int]:
    """(candles rebuilt from the lake, how many differ from TimescaleDB's or exist on one side only)"""
    start, end = bounds(day)
    rebuilt = candles_from_trades(table.scan(row_filter=on_day(day)).to_arrow())
    stored = copy_to_arrow(conn, CANDLES_SQL.format(start=start, end=end), CANDLE_SCHEMA)
    return rebuilt.num_rows, count_differences(rebuilt, stored)
