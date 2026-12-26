"""The crypto-trades message, checked from the Python side. TradeContractTest.java reads the same two
files, so the producer, the lite consumer and the Flink job can't drift apart."""

import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from src.consumers.simple_consumer import parse_trade
from src.producers.coinbase_trades_producer import parse_match

HERE = Path(__file__).parent
CONTRACT = json.loads((HERE / "trade.json").read_text())
INVALID = json.loads((HERE / "invalid_overrides.json").read_text())


def test_producer_writes_exactly_the_contract_message():
    match = {
        "type": "match", "trade_id": 1098679010, "side": "buy", "size": "0.00000011", "price": "83982.07",
        "product_id": "BTC-USD", "sequence": 136797320187, "time": "2026-09-26T04:07:20.310372Z",
    }
    received = datetime(2026, 9, 26, 4, 7, 21, tzinfo=timezone.utc)
    assert json.loads(parse_match(match, {"BTC-USD": "BTC"}, received).model_dump_json()) == CONTRACT


@pytest.mark.parametrize("override", INVALID, ids=json.dumps)
def test_lite_consumer_rejects_what_flink_rejects(override):
    with pytest.raises(ValueError):
        parse_trade(json.dumps(CONTRACT | override))
