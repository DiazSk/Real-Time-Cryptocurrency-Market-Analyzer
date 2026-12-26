"""Rebuilds candles that are missing trades raw_trades already has.

A trade that arrives after its window closed is stored in raw_trades but is too late for the
streamed candle, and a consumer killed between storing a trade and closing its window leaves no
candle at all. Rather than hold windows open longer, this batch pass compares trade counts and
recomputes the minutes that are behind.
"""

import logging

from src.backfill.trade_gaps import MINUTE, refresh_aggregates
from src.candle_sql import CANDLE_UPSERT_FROM_RAW_SQL

logger = logging.getLogger(__name__)

# Only minutes where the candle has fewer trades than raw_trades: a candle is never replaced by a
# smaller one. The 6-day floor stays clear of raw_trades' 7-day retention, whose oldest day can be
# partly dropped; the 5-minute ceiling leaves windows Flink may still be writing alone.
STALE_SQL = """
SELECT c.symbol, r.minute
FROM (
    SELECT crypto_id, date_trunc('minute', event_time) AS minute, count(*) AS trades
    FROM raw_trades
    WHERE event_time >= date_trunc('day', now()) - INTERVAL '6 days'
      AND event_time < date_trunc('minute', now()) - INTERVAL '5 minutes'
    GROUP BY 1, 2
) r
JOIN cryptocurrencies c ON c.id = r.crypto_id
LEFT JOIN price_aggregates_1m p ON p.crypto_id = r.crypto_id AND p.window_start = r.minute
WHERE COALESCE(p.trade_count, 0) < r.trades
ORDER BY 1, 2
"""


def reconcile_candles(conn):
    """Recompute every stale minute from raw_trades. Returns how many there were."""
    with conn.cursor() as cur:
        cur.execute(STALE_SQL)
        stale = cur.fetchall()
        for symbol, minute in stale:
            cur.execute(CANDLE_UPSERT_FROM_RAW_SQL, (minute, minute + MINUTE, symbol, minute, minute + MINUTE))
    conn.commit()
    if stale:
        minutes = [m for _, m in stale]
        refresh_aggregates(conn, min(minutes), max(minutes) + MINUTE)
    logger.info("reconcile: %d candles rebuilt from raw_trades", len(stale))
    return len(stale)
