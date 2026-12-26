"""write_day against a real Iceberg table (SQLite catalog, local files)."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pyarrow as pa
import pytest
from pyiceberg.catalog.sql import SqlCatalog

from src.lake.archive import ARROW_SCHEMA, newest_day, rows_on, trades_table, write_day

DAY = date(2026, 12, 20)


@pytest.fixture
def table(tmp_path):
    return trades_table(SqlCatalog("t", uri=f"sqlite:///{tmp_path}/catalog.db", warehouse=f"file://{tmp_path}"))


def trades(n, day=DAY):
    start = datetime(day.year, day.month, day.day, tzinfo=timezone.utc)
    return pa.Table.from_pylist([{
        "symbol": "BTC", "trade_id": i, "price": Decimal("100.5"), "size": Decimal("0.1"), "side": "buy",
        "sequence": i, "event_time": start + timedelta(seconds=i), "ingest_time": start + timedelta(seconds=i),
        "source": "stream",
    } for i in range(n)], schema=ARROW_SCHEMA)


def test_rerunning_a_day_changes_nothing(table):
    assert write_day(table, DAY, trades(5))
    snapshot = table.current_snapshot().snapshot_id
    assert not write_day(table, DAY, trades(5))
    assert table.current_snapshot().snapshot_id == snapshot


def test_newest_day(table):
    assert newest_day(table) is None
    write_day(table, DAY, trades(1))
    write_day(table, DAY - timedelta(days=3), trades(1, DAY - timedelta(days=3)))
    assert newest_day(table) == DAY


def test_a_repaired_day_is_replaced_and_its_neighbours_are_kept(table):
    write_day(table, DAY, trades(5))
    write_day(table, DAY + timedelta(days=1), trades(3, DAY + timedelta(days=1)))
    assert write_day(table, DAY, trades(7))
    assert rows_on(table, DAY) == 7
    assert rows_on(table, DAY + timedelta(days=1)) == 3


def test_a_day_with_fewer_rows_never_replaces_the_archive(table):
    """raw_trades is trimmed after 7 days; the lake must not follow it."""
    write_day(table, DAY, trades(5))
    assert not write_day(table, DAY, trades(2))
    assert rows_on(table, DAY) == 5
