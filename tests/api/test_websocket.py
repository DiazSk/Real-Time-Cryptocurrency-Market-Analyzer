import asyncio
import json
import time

from src.api.endpoints.websocket import ConnectionManager
from src.api.pubsub import pubsub_dispatcher


class FakeWebSocket:
    def __init__(self):
        self.sent = []
        self.closed = False

    async def send_text(self, text):
        self.sent.append(json.loads(text))

    async def close(self):
        self.closed = True


class HangingWebSocket(FakeWebSocket):
    """Never finishes sending — stands in for a stalled client."""

    async def send_text(self, text):
        await asyncio.sleep(10)


def test_trade_message_reaches_symbol_and_all_subscribers():
    manager = ConnectionManager()
    btc_ws = FakeWebSocket()
    all_ws = FakeWebSocket()
    manager.connections["BTC"] = {btc_ws}
    manager.connections["ALL"] = {all_ws}

    trade = {"symbol": "BTC", "id": 7, "price": 100.5, "size": 0.2, "taker_side": "buy", "time": 123.0}
    asyncio.run(manager.handle_message("crypto:trades", trade))

    for ws in (btc_ws, all_ws):
        assert len(ws.sent) == 1
        assert ws.sent[0] == {"type": "trade", **trade}


def test_trade_message_for_other_symbol_does_not_reach_subscriber():
    manager = ConnectionManager()
    eth_ws = FakeWebSocket()
    manager.connections["ETH"] = {eth_ws}
    manager.connections["ALL"] = set()

    asyncio.run(manager.handle_message("crypto:trades", {"symbol": "BTC", "price": 1.0, "time": 1.0}))

    assert eth_ws.sent == []


def test_candle_message_still_produces_price_update():
    manager = ConnectionManager()
    ws = FakeWebSocket()
    manager.connections["BTC"] = {ws}
    manager.connections["ALL"] = set()
    candle = {
        "symbol": "BTC", "windowStart": 1.0, "windowEnd": 61.0,
        "open": 1, "high": 1, "low": 1, "close": 1, "vwap": 1,
        "volume": 1, "quoteVolume": 1, "tradeCount": 1,
    }

    asyncio.run(manager.handle_message("crypto:updates", candle))

    assert len(ws.sent) == 1
    assert ws.sent[0]["type"] == "price_update"
    assert ws.sent[0]["symbol"] == "BTC"
    assert ws.sent[0]["data"] == candle


def test_manager_handle_message_is_registered_on_the_shared_dispatcher():
    from src.api.endpoints.websocket import manager
    assert manager.handle_message in pubsub_dispatcher._handlers


def test_ws_stats_reports_pubsub_active(fakes):
    client, _, _ = fakes

    class _FakePubSub:
        async def subscribe(self, *a):
            pass

        async def listen(self):
            await asyncio.sleep(3600)
            yield  # pragma: no cover — makes this an async generator, never reached

        async def unsubscribe(self, *a):
            pass

        async def aclose(self):
            pass

    class _FakeRedis:
        def pubsub(self):
            return _FakePubSub()

    async def scenario():
        pubsub_dispatcher.start(_FakeRedis())
        await asyncio.sleep(0.01)  # let the task run up to its subscribe() before checking
        try:
            r = client.get("/ws/stats")
            assert r.json()["pubsub_active"] is True
        finally:
            await pubsub_dispatcher.stop()
        r = client.get("/ws/stats")
        assert r.json()["pubsub_active"] is False

    asyncio.run(scenario())


def test_waiting_for_a_dropped_client_to_close_holds_up_nobody():
    # A client that vanished never answers the closing handshake; the server waits 10 s for it.
    class Vanished(HangingWebSocket):
        async def close(self):
            await asyncio.sleep(10)

    async def scenario():
        manager = ConnectionManager()
        manager.SEND_TIMEOUT_SECONDS = 0.05
        manager.connections["ALL"] = {Vanished()}
        await asyncio.wait_for(manager.broadcast_to_symbol("BTC", {"type": "trade", "symbol": "BTC"}), timeout=1)
        assert manager.total_connections == 0

    asyncio.run(scenario())


def test_slow_client_does_not_block_delivery_and_is_dropped():
    manager = ConnectionManager()
    manager.SEND_TIMEOUT_SECONDS = 0.05  # keep the test fast
    healthy = FakeWebSocket()
    slow = HangingWebSocket()
    manager.connections["ALL"] = {healthy, slow}
    manager.connections["BTC"] = set()

    started = time.monotonic()
    asyncio.run(manager.broadcast_to_symbol("BTC", {"type": "trade", "symbol": "BTC"}))
    elapsed = time.monotonic() - started

    assert elapsed < 1.0  # not the 10s the hanging socket would take
    assert healthy.sent == [{"type": "trade", "symbol": "BTC"}]
    assert slow not in manager.connections["ALL"]
    assert slow.closed is True
    assert manager.total_connections == 1
