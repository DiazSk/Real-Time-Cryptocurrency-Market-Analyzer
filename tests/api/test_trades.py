def test_recent_trades_are_oldest_first_and_say_who_started_them(fakes):
    client, conn, _ = fakes
    conn.fetch_result = [
        {"id": 2, "time": 1_790_000_001.0, "price": 84001.0, "size": 0.2, "side": "buy"},
        {"id": 1, "time": 1_790_000_000.25, "price": 84000.5, "size": 0.1, "side": "sell"},
    ]

    res = client.get("/api/v1/trades/btc?seconds=60")

    assert res.status_code == 200
    body = res.json()
    assert body["symbol"] == "BTC" and body["seconds"] == 60
    assert body["trades"] == [
        {"id": 1, "time": 1_790_000_000.25, "price": 84000.5, "size": 0.1, "taker_side": "buy"},
        {"id": 2, "time": 1_790_000_001.0, "price": 84001.0, "size": 0.2, "taker_side": "sell"},
    ]
    sql, args = conn.queries[-1]
    assert "raw_trades" in sql and "ORDER BY t.event_time DESC" in sql  # so the limit keeps the newest
    assert args == ("BTC", 60)


def test_recent_trades_rejects_unknown_symbol(fakes):
    client, _, _ = fakes
    assert client.get("/api/v1/trades/NOPE").status_code == 400


def test_recent_trades_caps_window_at_300s(fakes):
    client, _, _ = fakes
    assert client.get("/api/v1/trades/BTC?seconds=301").status_code == 422
    assert client.get("/api/v1/trades/BTC?seconds=300").status_code == 200
