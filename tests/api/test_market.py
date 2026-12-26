from datetime import datetime, timezone

import asyncpg

NOW = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)


def test_overview_measures_every_coin_up_to_the_same_minute(fakes):
    client, conn, _ = fakes
    conn.fetchrow_result = {"minute": NOW}
    conn.fetch_result = [{"symbol": "BTC", "since": NOW, "price": 84000.0, "price_24h_ago": None}]
    body = client.get("/api/v1/overview").json()
    assert body == {"since": "2026-01-01T12:00:00+00:00", "as_of": "2026-01-01T12:01:00+00:00",
                    "coins": {"BTC": {"price": 84000.0, "price_24h_ago": None}}}
    assert conn.queries[1][1] == (NOW,)


def test_overview_without_candles_is_404(fakes):
    client, conn, _ = fakes
    conn.fetchrow_result = {"minute": None}
    assert client.get("/api/v1/overview").status_code == 404


def week(weeks=12.0):
    return [{"weekday": d + 1, "hour_utc": h, "ratio": d + h / 100, "weeks": weeks, "first_hour": NOW, "last_hour": NOW}
            for d in range(7) for h in range(24)]


def test_week_pattern_is_seven_days_of_24_hours(fakes):
    client, conn, _ = fakes
    conn.fetch_result = week()
    hours = client.get("/api/v1/patterns/week").json()["hours"]
    assert [len(day) for day in hours] == [24] * 7
    assert hours[6][23] == 6.23


def test_week_pattern_needs_a_month_of_history(fakes):
    client, conn, _ = fakes
    conn.fetch_result = week(weeks=3.0)
    assert client.get("/api/v1/patterns/week").status_code == 404


def test_week_pattern_before_dbt_has_run_is_404(fakes):
    client, conn, _ = fakes

    async def missing(*_):
        raise asyncpg.UndefinedTableError("analytics.mart_seasonality")

    conn.fetch = missing
    assert client.get("/api/v1/patterns/week").status_code == 404
