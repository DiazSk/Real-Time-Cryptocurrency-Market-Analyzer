"""Archives raw trades to an Apache Iceberg table before TimescaleDB drops them after 7 days.

The table is partitioned by day, and a day is always written whole, in one atomic snapshot. A day is
rewritten only when raw_trades holds more of it than the lake does, so the job can run at any time:
a rerun does nothing, and a day that gained repaired trades is replaced.
"""

import io
import logging
from datetime import date, datetime, timedelta, timezone

import pyarrow as pa
import pyarrow.csv
from pyiceberg.catalog import Catalog
from pyiceberg.expressions import And, GreaterThanOrEqual, LessThan
from pyiceberg.table import Table
from pyiceberg.transforms import DayTransform

logger = logging.getLogger(__name__)

TABLE = "crypto.raw_trades"
TIMESTAMP = pa.timestamp("us", tz="UTC")
ARROW_SCHEMA = pa.schema([
    ("symbol", pa.string()),
    ("trade_id", pa.int64()),
    ("price", pa.decimal128(20, 8)),
    ("size", pa.decimal128(28, 10)),
    ("side", pa.string()),
    ("sequence", pa.int64()),
    ("event_time", TIMESTAMP),
    ("ingest_time", TIMESTAMP),
    ("source", pa.string()),
])
# A day counts as finished 10 minutes after midnight, once reconcile (5 minutes behind) has covered all of it.
DAYS_SQL = """
SELECT (event_time AT TIME ZONE 'UTC')::date AS day, count(*)
FROM raw_trades
WHERE event_time < date_trunc('day', now() - INTERVAL '10 minutes', 'UTC')
GROUP BY 1 ORDER BY 1
"""
# Sorted, so that Parquet's min/max statistics let a query for one symbol skip the rest of the file.
DAY_SQL = """
COPY (
    SELECT c.symbol, trade_id, price, size, side, sequence, event_time AT TIME ZONE 'UTC' AS event_time,
           ingest_time AT TIME ZONE 'UTC' AS ingest_time, source
    FROM raw_trades r JOIN cryptocurrencies c ON c.id = r.crypto_id
    WHERE event_time >= '{start}' AND event_time < '{end}'
    ORDER BY c.symbol, event_time, trade_id
) TO STDOUT WITH (FORMAT csv, HEADER)
"""


def trades_table(catalog: Catalog) -> Table:
    catalog.create_namespace_if_not_exists("crypto")
    if not catalog.table_exists(TABLE):
        table = catalog.create_table(TABLE, schema=ARROW_SCHEMA)
        with table.update_spec() as spec:
            spec.add_field("event_time", DayTransform(), "day")
    return catalog.load_table(TABLE)


def bounds(day: date) -> tuple[str, str]:
    start = datetime(day.year, day.month, day.day, tzinfo=timezone.utc)
    return start.isoformat(), (start + timedelta(days=1)).isoformat()


def on_day(day: date):
    start, end = bounds(day)
    return And(GreaterThanOrEqual("event_time", start), LessThan("event_time", end))


def rows_on(table: Table, day: date) -> int:
    return table.scan(row_filter=on_day(day)).count()


def newest_day(table: Table) -> date | None:
    if table.current_snapshot() is None:
        return None
    return max((p["partition"]["day"] for p in table.inspect.partitions().to_pylist()), default=None)


def write_day(table: Table, day: date, trades: pa.Table) -> bool:
    """Replace the day in one snapshot, unless the lake already holds at least as many of its trades."""
    archived = rows_on(table, day)
    if trades.num_rows <= archived:
        return False
    if archived:
        table.overwrite(trades, overwrite_filter=on_day(day))
    else:
        table.append(trades)
    return True


def copy_to_arrow(conn, copy_sql: str, schema: pa.Schema) -> pa.Table:
    """Run a COPY ... TO STDOUT and parse it straight into Arrow, without a Python object per value."""
    # ponytail: buffers one day in memory, about 110 bytes per trade; stream it if a day outgrows that.
    buffer = io.BytesIO()
    with conn.cursor() as cur:
        cur.copy_expert(copy_sql, buffer)
    buffer.seek(0)
    naive = {f.name: pa.timestamp("us") if pa.types.is_timestamp(f.type) else f.type for f in schema}
    return pa.csv.read_csv(buffer, convert_options=pa.csv.ConvertOptions(column_types=naive)).cast(schema)


def archive(conn, table: Table) -> dict[date, int]:
    """Archive every finished day that raw_trades has more of than the lake. Returns rows per day written."""
    with conn.cursor() as cur:
        cur.execute(DAYS_SQL)
        days = cur.fetchall()
    written = {}
    for day, count in days:
        if count <= rows_on(table, day):
            continue
        start, end = bounds(day)
        trades = copy_to_arrow(conn, DAY_SQL.format(start=start, end=end), ARROW_SCHEMA)
        if write_day(table, day, trades):
            written[day] = trades.num_rows
            logger.info("%s: archived %d trades", day, trades.num_rows)
    return written
