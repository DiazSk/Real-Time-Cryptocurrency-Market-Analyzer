"""
Recent raw trades for one symbol.

Seeds the frontend's live trade line so it opens with the last N seconds of
Coinbase trades (as stored by the Flink raw_trades sink) instead of an empty
window. The WebSocket `trade` frames carry it forward from there.
"""

import asyncpg
from fastapi import APIRouter, Depends, Query, Request

from ...symbols import taker_side
from ..database import get_pool
from ..registry import require_symbol, symbols_of

router = APIRouter(tags=["Trades"])


@router.get(
    "/trades/{symbol}",
    summary="Recent trades",
    description="The symbol's trades in the last `seconds` (max 300; the newest 5,000), oldest first, with the same fields as the "
                "WebSocket `trade` frame. `time` is epoch seconds; `taker_side` is who started the trade.",
)
async def recent_trades(
    request: Request,
    symbol: str,
    seconds: int = Query(60, ge=1, le=300, description="Look-back window in seconds (1-300)"),
    pool: asyncpg.Pool = Depends(get_pool),
):
    symbol = require_symbol(symbols_of(request), symbol)
    rows = await pool.fetch(
        """
        SELECT t.trade_id AS id, EXTRACT(EPOCH FROM t.event_time)::float8 AS time,
               t.price::float8 AS price, t.size::float8 AS size, t.side
        FROM raw_trades t
        JOIN cryptocurrencies c ON t.crypto_id = c.id
        WHERE c.symbol = $1
          AND t.event_time >= now() - make_interval(secs => $2)
        ORDER BY t.event_time DESC, t.trade_id DESC
        LIMIT 5000
        """,
        symbol,
        seconds,
    )
    return {
        "symbol": symbol,
        "seconds": seconds,
        "trades": [
            {"id": r["id"], "time": r["time"], "price": r["price"], "size": r["size"], "taker_side": taker_side(r["side"])}
            for r in reversed(rows)  # the limit has to drop the oldest trades of a busy minute, not the newest
        ],
    }
