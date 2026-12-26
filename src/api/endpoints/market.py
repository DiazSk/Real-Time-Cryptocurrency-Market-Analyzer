"""
Whole-market reads: one row per tracked coin for the home page, and the weekly volatility pattern.

Both are computed in SQL, so a page that shows eight coins makes one small request
instead of downloading a day of 1-minute candles for each of them.
"""

from datetime import timedelta

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Response

from ..database import get_pool

router = APIRouter(tags=["Market"])

NEWEST_SQL = "SELECT max(window_start) AS minute FROM price_aggregates_1m"

# $1 is the newest finished minute, the same one for every coin: a coin without trades in it had 0.
OVERVIEW_SQL = """
    WITH day AS (
        SELECT *, ln(close_price / lag(close_price) OVER (PARTITION BY crypto_id ORDER BY window_start)) AS move
        FROM price_aggregates_1m
        WHERE window_start > $1::timestamptz - INTERVAL '24 hours' AND window_start <= $1
    ),
    history AS (  -- the hour the newest minute is compared with is shorter just after the first start
        SELECT min(window_start) AS since, LEAST(60, EXTRACT(EPOCH FROM $1 - min(window_start)) / 60) AS minutes FROM day
    )
    SELECT c.symbol, max(h.since) AS since,
           last(d.close_price, d.window_start)::float8                        AS price,
           max(d.high_price)::float8                                          AS high_24h,
           min(d.low_price)::float8                                           AS low_24h,
           (sum(d.quote_volume) / NULLIF(sum(d.volume), 0))::float8           AS vwap_24h,
           sum(d.volume)::float8                                              AS volume_24h,
           sum(d.quote_volume)::float8                                        AS quote_volume_24h,
           sum(d.trade_count)::int                                            AS trades_24h,
           count(*)::int                                                      AS minutes_24h,
           COALESCE(sum(d.trade_count) FILTER (WHERE d.window_start = $1), 0)::int AS last_minute_trades,
           (COALESCE(sum(d.trade_count) FILTER (WHERE d.window_start < $1
                AND d.window_start >= $1 - INTERVAL '60 minutes'), 0)
                / NULLIF(max(h.minutes), 0))::float8                          AS usual_minute_trades,
           -- Typical 1-minute move over the last hour, against the whole day's. 1 is a normal hour.
           (sqrt(avg(d.move * d.move) FILTER (WHERE d.window_start > $1 - INTERVAL '60 minutes'))
                / NULLIF(sqrt(avg(d.move * d.move)), 0))::float8              AS swing_ratio,
           array_agg(d.close_price::float8 ORDER BY d.window_start)
                FILTER (WHERE d.window_start > $1 - INTERVAL '60 minutes')    AS last_hour,
           (SELECT p.close_price::float8 FROM price_aggregates_1m p
             WHERE p.crypto_id = c.id AND p.window_start <= $1 - INTERVAL '1 hour'
               AND p.window_start > $1 - INTERVAL '90 minutes'
             ORDER BY p.window_start DESC LIMIT 1)                            AS price_1h_ago,
           (SELECT p.close_price::float8 FROM price_aggregates_1m p
             WHERE p.crypto_id = c.id AND p.window_start <= $1 - INTERVAL '24 hours'
               AND p.window_start > $1 - INTERVAL '26 hours'
             ORDER BY p.window_start DESC LIMIT 1)                            AS price_24h_ago
    FROM day d
    JOIN cryptocurrencies c ON c.id = d.crypto_id
    CROSS JOIN history h
    WHERE c.is_active
    GROUP BY c.id, c.symbol
"""


@router.get(
    "/overview",
    summary="Every tracked coin at a glance",
    description="Price, 24-hour totals, and how the last minute and hour compare with the coin's own recent past. "
                "Everything is measured from `since` (24 hours ago, or the pipeline's first minute if that is later) "
                "to `as_of`, the end of the newest finished minute. "
                "`price_1h_ago` and `price_24h_ago` are null until the pipeline has run that long.",
)
async def overview(pool: asyncpg.Pool = Depends(get_pool)):
    newest = await pool.fetchrow(NEWEST_SQL)
    if not newest or newest["minute"] is None:
        raise HTTPException(status_code=404, detail="No candles yet; the first ones appear after a full minute of trades.")
    minute = newest["minute"]
    rows = await pool.fetch(OVERVIEW_SQL, minute)
    return {
        "since": rows[0]["since"].isoformat(),
        "as_of": (minute + timedelta(minutes=1)).isoformat(),
        "coins": {row["symbol"]: {k: v for k, v in row.items() if k not in ("symbol", "since")} for row in rows},
    }


# Each coin is divided by its own average first, so a jumpy coin doesn't drown out a calm one.
WEEK_SQL = """
    WITH relative AS (
        SELECT weekday, hour_utc, n_hours,
               avg_realized_vol / avg(avg_realized_vol) OVER (PARTITION BY crypto_id) AS ratio
        FROM analytics.mart_seasonality
    )
    SELECT weekday, hour_utc, avg(ratio)::float8 AS ratio, avg(n_hours)::float8 AS weeks,
           (SELECT min(hour_start) FROM analytics.mart_volatility_hourly) AS first_hour,
           (SELECT max(hour_start) FROM analytics.mart_volatility_hourly) AS last_hour
    FROM relative
    GROUP BY weekday, hour_utc
    ORDER BY weekday, hour_utc
"""
MIN_WEEKS = 4  # fewer samples per hour of the week would show noise as a pattern


@router.get(
    "/patterns/week",
    summary="How much prices move in each hour of the week",
    description="7 rows (Monday first) of 24 hours (UTC), averaged over the tracked coins; 1 is an average hour. "
                "Read from the dbt mart `mart_seasonality`, so it answers 404 until the backfill and dbt have run.",
)
async def week_pattern(response: Response, pool: asyncpg.Pool = Depends(get_pool)):
    try:
        rows = await pool.fetch(WEEK_SQL)
    except (asyncpg.UndefinedTableError, asyncpg.InvalidSchemaNameError):
        rows = []
    if len(rows) != 7 * 24 or min(row["weeks"] for row in rows) < MIN_WEEKS:
        raise HTTPException(status_code=404, detail="Not enough history yet: run `make backfill` and `make dbt`.")
    response.headers["Cache-Control"] = "public, max-age=3600"  # dbt runs once an hour
    return {
        "from": rows[0]["first_hour"].isoformat(),
        "to": rows[0]["last_hour"].isoformat(),
        "hours": [[round(row["ratio"], 3) for row in rows[day * 24:(day + 1) * 24]] for day in range(7)],
    }
