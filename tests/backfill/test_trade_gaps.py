from datetime import datetime, timezone

import httpx
import pytest

from src.backfill.coinbase import CoinbaseRest
from src.backfill.reconcile import reconcile_candles
from src.backfill.trade_gaps import fetch_gap, repair_gaps, rollup_windows, select_missing
from src.candle_sql import CANDLE_UPSERT_FROM_RAW_SQL


def trade(i, second=0, side="buy"):
    return {"trade_id": i, "side": side, "size": "0.5", "price": "100.0",
            "time": f"2026-09-27T07:50:{second:02d}.000000Z"}


def api_with_pages(pages):
    """pages: {after: (trades, cb_after)}; records every `after` requested."""
    requested = []

    def handler(request):
        after = int(request.url.params["after"])
        requested.append(after)
        trades, cursor = pages.get(after, ([], None))
        headers = {"cb-after": str(cursor)} if cursor is not None else {}
        return httpx.Response(200, json=trades, headers=headers)

    client = httpx.Client(base_url="https://api.test", transport=httpx.MockTransport(handler))
    return CoinbaseRest(client=client, sleep=lambda s: None, clock=lambda: 0.0), requested


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        self.conn.calls.append(("execute", sql, params))
        self.conn.autocommit_during_calls.append(self.conn.autocommit)

    def executemany(self, sql, rows):
        self.conn.calls.append(("executemany", sql, list(rows)))
        self.conn.autocommit_during_calls.append(self.conn.autocommit)

    def fetchall(self):
        return self.conn.gaps


class FakeConn:
    def __init__(self, gaps):
        self.gaps, self.calls, self.commits = gaps, [], 0
        self.autocommit = False
        self.autocommit_during_calls = []

    def cursor(self):
        return FakeCursor(self)

    def commit(self):
        self.commits += 1


def test_select_missing_keeps_only_ids_strictly_inside_the_gap():
    page = [trade(103), trade(102), trade(101), trade(100)]
    assert [t["trade_id"] for t in select_missing(page, prev_id=100, next_id=103)] == [102, 101]


def test_fetch_gap_pages_until_it_reaches_the_trade_before_the_gap():
    api, requested = api_with_pages({103: ([trade(102)], 102), 102: ([trade(101), trade(100)], 100)})
    assert [[t["trade_id"] for t in page] for page in fetch_gap(api, "BTC-USD", 100, 103)] == [[102], [101]]
    assert requested == [103, 102]


def test_fetch_gap_stops_on_empty_page():
    api, requested = api_with_pages({})
    assert list(fetch_gap(api, "BTC-USD", 100, 103)) == []
    assert requested == [103]


def test_repair_inserts_missing_trades_and_recomputes_their_minute():
    api, _ = api_with_pages({103: ([trade(102, 5, "sell")], 102), 102: ([trade(101, 7), trade(100)], 100)})
    conn = FakeConn(gaps=[(1, "BTC", "BTC-USD", 100, 103)])
    report = repair_gaps(conn, api)
    assert report == {"gaps_found": 1, "gaps_repaired": 1, "trades_inserted": 2, "minutes_recomputed": 1}
    inserted = [row for kind, _, rows in conn.calls if kind == "executemany" for row in rows]
    assert [(r[1], r[4], r[5]) for r in inserted] == [(102, "sell", None), (101, "buy", None)]  # side unchanged
    recomputes = [c for c in conn.calls if c[1] == CANDLE_UPSERT_FROM_RAW_SQL]
    minute = datetime(2026, 9, 27, 7, 50, tzinfo=timezone.utc)
    assert len(recomputes) == 1 and recomputes[0][2][0] == minute and recomputes[0][2][2] == "BTC"


def test_an_interrupted_repair_keeps_the_pages_it_already_fetched():
    # A long outage takes hundreds of pages. What was fetched is committed page by page, so the
    # next run only has the rest of the gap left to do.
    api, _ = api_with_pages({103: ([trade(102)], 102)})
    fetch = api.trades_page
    def fail_on_page_2(product, after):
        if after == 102:
            raise httpx.ConnectError("down")
        return fetch(product, after)
    api.trades_page = fail_on_page_2
    conn = FakeConn(gaps=[(1, "BTC", "BTC-USD", 100, 103)])
    with pytest.raises(httpx.ConnectError):
        repair_gaps(conn, api)
    assert conn.commits == 1 and [c[2][0][1] for c in conn.calls if c[0] == "executemany"] == [102]


def test_rollup_refresh_never_includes_the_bucket_that_is_still_open():
    # Materializing an open bucket freezes it: the rollup then ignores the trades still to come.
    def at(h, m):
        return datetime(2026, 9, 27, h, m, tzinfo=timezone.utc)
    assert rollup_windows(at(10, 14), at(10, 15), now=at(10, 20)) == [
        ("candles_5m", at(10, 5), at(10, 15)), ("candles_15m", at(9, 45), at(10, 15)), ("candles_1h", at(9, 0), at(10, 0))]


def test_repair_refreshes_the_continuous_aggregates_over_the_repaired_range():
    # The caggs' own refresh policies only look back 1-24 h; older repairs would never reach them.
    api, _ = api_with_pages({103: ([trade(102, 5)], 102), 102: ([trade(101, 7), trade(100)], 100)})
    conn = FakeConn(gaps=[(1, "BTC", "BTC-USD", 100, 103)])
    repair_gaps(conn, api)
    refreshes = [(sql, params, auto) for (kind, sql, params), auto in zip(conn.calls, conn.autocommit_during_calls, strict=True)
                 if "refresh_continuous_aggregate" in sql]
    minute = datetime(2026, 9, 27, 7, 50, tzinfo=timezone.utc)
    assert [sql.split("'")[1] for sql, _, _ in refreshes] == ["candles_5m", "candles_15m", "candles_1h"]
    assert all(lo <= minute and hi > minute for _, (lo, hi), _ in refreshes)
    assert all(auto for _, _, auto in refreshes)  # CALL can't run inside a transaction block
    assert conn.autocommit is False  # restored afterwards


def test_no_refresh_when_nothing_was_repaired():
    api, _ = api_with_pages({})
    conn = FakeConn(gaps=[])
    repair_gaps(conn, api)
    assert not any("refresh_continuous_aggregate" in c[1] for c in conn.calls)


def test_reconcile_recomputes_stale_minutes_and_refreshes_the_rollups():
    minute = datetime(2026, 9, 27, 7, 50, tzinfo=timezone.utc)
    conn = FakeConn(gaps=[("BTC", minute), ("ETH", minute)])
    assert reconcile_candles(conn) == 2
    recomputes = [c[2] for c in conn.calls if c[1] == CANDLE_UPSERT_FROM_RAW_SQL]
    assert [(p[0], p[2]) for p in recomputes] == [(minute, "BTC"), (minute, "ETH")]
    assert sum("refresh_continuous_aggregate" in c[1] for c in conn.calls) == 3


def test_reconcile_with_nothing_stale_touches_nothing():
    conn = FakeConn(gaps=[])
    assert reconcile_candles(conn) == 0
    assert len(conn.calls) == 1 and conn.commits == 1  # only the lookup; no transaction left open
