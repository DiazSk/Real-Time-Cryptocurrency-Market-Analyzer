"""
Producer configuration. The API has its own pydantic settings in src/api/config.py.
"""

import os
from urllib.parse import quote

from dotenv import load_dotenv

load_dotenv()

# ============================================
# Kafka
# ============================================
KAFKA_BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "127.0.0.1:9092")
# A new variable name on purpose: older .env files set KAFKA_TOPIC=crypto-prices.
KAFKA_TOPIC_TRADES = os.getenv("KAFKA_TRADES_TOPIC", "crypto-trades")

KAFKA_PRODUCER_CONFIG = {
    "bootstrap_servers": KAFKA_BOOTSTRAP_SERVERS,
    "key_serializer": lambda k: k.encode("utf-8"),
    "value_serializer": lambda v: v.encode("utf-8"),
    # The broker drops retried batches it already has and keeps per-partition order, which is what
    # lets Flink's DedupByTradeId work with a single last-seen trade_id per symbol.
    "acks": "all",
    "enable_idempotence": True,
    # Trades wait in memory through a broker outage of up to 10 minutes. At ~10 trades/s that is a
    # few MB; anything lost beyond it is restored from the REST API by src/backfill/trade_gaps.py.
    "delivery_timeout_ms": 10 * 60 * 1000,
    # send() runs on the WebSocket's event loop, so it must never block for long.
    "max_block_ms": 1000,
    "linger_ms": 20,
    "compression_type": "gzip",
}

# ============================================
# Coinbase Exchange public market data
# ============================================
COINBASE_WS_URL = os.getenv("COINBASE_WS_URL", "wss://ws-feed.exchange.coinbase.com")

# ============================================
# PostgreSQL (symbol registry)
# ============================================
POSTGRES_CONNECT_KWARGS = {
    "host": os.getenv("POSTGRES_HOST", "localhost"),
    "port": int(os.getenv("POSTGRES_PORT", "5433")),
    "database": os.getenv("POSTGRES_DB", "crypto_db"),
    "user": os.getenv("POSTGRES_USER", "crypto_user"),
    "password": os.getenv("POSTGRES_PASSWORD", "crypto_pass"),
}

LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")

# ============================================
# Redis (crypto:trades tick stream for the live line chart)
# ============================================
REDIS_HOST = os.getenv("REDIS_HOST", "localhost")
REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))

# ============================================
# Iceberg lake (src/lake): files in S3-compatible storage, catalog in the PostgreSQL above
# ============================================
LAKE_CATALOG = {
    "uri": "postgresql+psycopg2://{user}:{password}@{host}:{port}/{database}".format(
        **POSTGRES_CONNECT_KWARGS | {"password": quote(POSTGRES_CONNECT_KWARGS["password"], safe="")}),
    "warehouse": os.getenv("LAKE_WAREHOUSE", "s3://crypto-lake"),
    "s3.region": os.getenv("LAKE_S3_REGION", "us-east-1"),
    # The defaults are the local container's. For real S3, set LAKE_S3_ENDPOINT=https://s3.<region>.amazonaws.com.
    "s3.endpoint": os.getenv("LAKE_S3_ENDPOINT", "http://127.0.0.1:8333"),
    "s3.access-key-id": os.getenv("LAKE_S3_ACCESS_KEY", "crypto"),
    "s3.secret-access-key": os.getenv("LAKE_S3_SECRET_KEY", "crypto-secret"),
}
