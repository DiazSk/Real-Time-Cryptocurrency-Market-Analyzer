"""Does Coinbase's official 1-minute candle match Coinbase's own trade tape?

Rebuilds candles from the public REST trades endpoint and compares them with the public candles
endpoint for the same three hours. No pipeline data is involved, so any disagreement is the
exchange's own. This is the evidence for question 4 in analysis/README.md.

Run: python -m analysis.tape_vs_candles [PRODUCT DATE ...]   e.g. POL-USD 2026-09-26 2026-12-20
"""

import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from src.backfill.candles import MINUTE, parse_candle
from src.backfill.coinbase import CoinbaseRest

HOURS = 3
CLOSE_TOLERANCE, VOLUME_TOLERANCE = 0.0005, 0.05  # same as mart_pipeline_vs_exchange


def event_time(trade):
    return datetime.fromisoformat(trade["time"])


def tape_candles(trades):
    """{minute: (close, volume)}, closing on the last trade by (time, trade_id) like the pipeline."""
    minutes = defaultdict(list)
    for t in trades:
        minutes[event_time(t).replace(second=0, microsecond=0)].append(t)
    return {
        m: (float(max(ts, key=lambda t: (event_time(t), t["trade_id"]))["price"]), sum(float(t["size"]) for t in ts))
        for m, ts in minutes.items()
    }


def count_misses(tape, official):
    """(minutes in both, close misses, volume misses); official is {minute: (close, volume)}."""
    both = [m for m in official if m in tape and official[m][1] > 0]
    close = sum(abs(tape[m][0] / official[m][0] - 1) > CLOSE_TOLERANCE for m in both)
    volume = sum(abs(tape[m][1] / official[m][1] - 1) > VOLUME_TOLERANCE for m in both)
    return len(both), close, volume


def first_trade_id_at(api, product, when):
    """A trade_id at or just after `when`: ids rise by one per trade, so bisect on them."""
    newest, _ = api.trades_page(product)
    lo, hi = 1, newest[0]["trade_id"]
    while hi - lo > 200:
        mid = (lo + hi) // 2
        page, _ = api.trades_page(product, mid)
        if page and event_time(page[0]) < when:
            lo = mid
        else:
            hi = mid
    return hi


def compare(api, product, day):
    start = datetime.fromisoformat(day).replace(hour=7, tzinfo=timezone.utc)
    end = start + timedelta(hours=HOURS)
    trades, after = [], first_trade_id_at(api, product, end) + 1
    while after is not None:
        page, after = api.trades_page(product, after)
        trades += [t for t in page if start <= event_time(t) < end]
        if not page or event_time(page[-1]) < start:
            break
    rows = [parse_candle(r) for r in api.candles(product, start, end - MINUTE)]
    return count_misses(tape_candles(trades), {r[0]: (float(r[4]), float(r[5])) for r in rows})


def main(argv):
    product, *days = argv or ["POL-USD", "2026-09-26", "2026-12-20"]
    api = CoinbaseRest()
    for day in days:
        n, close, volume = compare(api, product, day)
        print(f"{product} {day}: {n} minutes, close misses {close}, volume misses {volume}")


if __name__ == "__main__":
    main(sys.argv[1:])
