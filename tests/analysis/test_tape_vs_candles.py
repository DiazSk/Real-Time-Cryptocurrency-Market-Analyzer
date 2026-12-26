from datetime import datetime, timezone

from analysis.tape_vs_candles import count_misses, tape_candles

M0 = datetime(2026, 9, 26, 6, 31, tzinfo=timezone.utc)
M1 = datetime(2026, 9, 26, 6, 32, tzinfo=timezone.utc)


def trade(trade_id, time, price, size):
    return {"trade_id": trade_id, "time": time, "price": price, "size": size}


def test_a_trade_filed_under_the_wrong_minute_is_two_volume_misses_and_one_close_miss():
    # The real case: trade 5526636 happened at 06:32:32, but the official 06:31 candle contains it.
    tape = tape_candles([
        trade(5526635, "2026-09-26T06:31:29.384191Z", "0.11928", "175.12"),
        trade(5526636, "2026-09-26T06:32:32.232601Z", "0.11903", "86.61"),
        trade(5526637, "2026-09-26T06:32:59.000000Z", "0.11906", "228.42"),
    ])
    assert tape[M0] == (0.11928, 175.12)
    official = {M0: (0.11903, 175.12 + 86.61), M1: (0.11906, 228.42)}
    assert count_misses(tape, official) == (2, 1, 2)


def test_same_timestamp_trades_close_on_the_higher_trade_id():
    t = "2026-09-26T06:31:05.000000Z"
    assert tape_candles([trade(2, t, "11", "1"), trade(1, t, "10", "1")])[M0] == (11.0, 2.0)
