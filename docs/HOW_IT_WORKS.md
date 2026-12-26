# How it works

The engineering detail behind the [README](../README.md). The reasons for each choice are in [DECISIONS.md](DECISIONS.md), and the measurements in [RESULTS.md](RESULTS.md).

[Architecture](#architecture) · [Delivery guarantees](#delivery-guarantees) · [Analytics layer](#analytics-layer) · [API](#api) · [Tests](#tests-and-benchmarks) · [Monitoring](#monitoring) · [Limits](#known-limitations) · [Code layout](#repository-layout)

## Architecture

**Streaming path:** every Coinbase trade, from the WebSocket feed to the live site.

![Streaming path: Coinbase trades flow through a Python producer and Kafka into Apache Flink, which writes candles to TimescaleDB and the latest candle to Redis, both served by FastAPI to the Next.js site](diagrams/architecture-streaming.svg)

**Analytics path:** an hourly Airflow DAG backfills history, repairs gaps, archives raw trades to Iceberg, and builds the dbt marts behind the [analysis](../analysis/README.md).

![Analytics path: Airflow runs the backfill from Coinbase REST into TimescaleDB, then dbt builds tested marts that feed the analysis notebook, and finished days of raw trades are archived to Apache Iceberg](diagrams/architecture-analytics.svg)

The diagram sources are in [`docs/diagrams/`](diagrams/) (HTML, exported to SVG). The UI also pulls market context from CoinGecko, which isn't shown.

- **Event time:** candles use the exchange's trade timestamp. Watermarks allow 2 s of out-of-order data and a 30 s idle timeout.
- **Dedup:** Flink keeps the last trade ID it has seen per symbol, and `raw_trades` also has a primary key.
- **Late trades:** a trade that arrives after its candle was written is still stored. The hourly `reconcile` job rebuilds any candle that has fewer trades than `raw_trades` does.
- **Bad messages:** Flink sends anything it can't parse to `crypto-trades-dlq` with the raw payload and the reason. They never stop the job or move event time forward.
- **Anomaly detection:** an EWMA z-score over 1-minute log returns. It needs 30 candles of warm-up and at least 5 trades per candle, and it fires at |z| > 4. The alert direction comes from the sign of the price move.
- **Live view:** the producer publishes each new trade to Redis so the site's chart moves on every trade. Candles come from the database at 1m, 5m, 15m or 1h.
- **Site:** the 3D candles use the same data as the flat chart they turn into. The weekly pattern, one bar per hour of the week, comes from a dbt mart. Each tracked coin has a page with its live measurements first and CoinGecko's wider facts after. Reduced motion and browsers without WebGL get a flat version of everything.

![The site's opening: a row of 3D metal candlesticks above the words "Every trade, as it happens"](images/home.jpg)

### Delivery guarantees

| Sink | How | Guarantee |
|---|---|---|
| `raw_trades`, `price_aggregates_1m`, `price_alerts` | JDBC writes with `ON CONFLICT` (insert-or-skip, or upsert) | Effectively once |
| Kafka `crypto-alerts` | Transactional `KafkaSink`, committed on each 30 s checkpoint | Exactly once (read_committed) |
| Kafka `crypto-trades-dlq` | `KafkaSink`, flushed on each checkpoint | At least once |
| Iceberg `raw_trades` | One partition per day, replaced in a single snapshot | Effectively once |
| Redis latest value + Pub/Sub | `SETEX` + `PUBLISH` | At least once (clients dedupe) |

Checkpoints run every 30 s in exactly-once mode with RocksDB state. After a crash, or a full stop and start, the job resumes from its newest checkpoint. Deploys go through a savepoint (`make deploy-flink`), so a redeploy keeps the in-progress minute and the detector's state.

## Analytics layer

The written analysis built on these marts, with four questions, baselines and 95% CIs, is in [`analysis/`](../analysis/README.md).

The dbt project in [`analytics/`](../analytics/) reads the pipeline's tables from TimescaleDB:
- **Staging:** renames and casts only.
- **Intermediate:** one unified candle per symbol-minute (pipeline first, exchange as fallback) and gap-aware log returns.
- **Marts**, one per question:

| Mart | Question |
|---|---|
| `mart_volatility_hourly` | Do volatile hours follow volatile hours? |
| `mart_seasonality` | Which weekday and hour is each market most active? |
| `mart_signals`, `mart_signal_precision` | After an extreme move, does the price continue or revert? A SQL version of Flink's z-score rule, rerun over 90 days |
| `mart_pipeline_vs_exchange` | How often does the streaming pipeline agree with Coinbase's official candles? |

`dbt build` runs 57 nodes: 15 models, a seed, 35 data tests and 5 **dbt unit tests** on the riskiest logic (source precedence, gap-aware returns, the z-score warm-up, late-arriving backfill). One data test fails if any candle has fewer trades than `raw_trades` holds. `fct_candles_1m` refuses `--full-refresh`, because the source tables only keep recent months. Disagreement between the pipeline and the exchange is reported in a mart, never failed as a test.

**Airflow** runs this every hour:

```
backfill_candles → repair_trade_gaps → reconcile_candles ─┬→ dbt (one run task and one test task per model)
                                                          ├→ check_source_freshness
                                                          └→ archive_trades → verify_archive
```

Freshness is checked beside dbt, so a stalled stream shows up as a failed task without stopping the models that only need official candles. `verify_archive` rebuilds the newest archived day's candles from Iceberg and fails if any differ from the ones the stream wrote.

```bash
make setup                           # Python 3.12 venv: dbt, PyIceberg, notebooks, tests
make backfill                        # 90 days of candles, then gap and candle repair (about 15 min the first time)
make dbt                             # build and test every model
make lake                            # archive finished days to Iceberg and check them
make dbt-docs                        # lineage graph and column docs on :8088
make airflow-setup && make airflow   # Airflow UI on :8080 (separate venv)
```

## API

| Endpoint | Returns |
|---|---|
| `GET /api/v1/overview` | Every tracked coin at a glance: price, 24 h totals, and how busy and restless it is compared with its own recent past |
| `GET /api/v1/latest/{symbol\|all}` | Latest candle from Redis, falling back to Postgres (`X-Data-Source` header) |
| `GET /api/v1/historical/{symbol}?interval=1m\|5m\|15m\|1h` | OHLCV candles |
| `GET /api/v1/historical/{symbol}/stats` | 24 h low, high, average and volume |
| `GET /api/v1/trades/{symbol}?seconds=` | Recent raw trades with size and taker side (up to 300 s) |
| `GET /api/v1/alerts/{symbol\|ALL}` | Z-score alerts |
| `GET /api/v1/patterns/week` | How much prices move in each hour of the week, from the dbt mart `mart_seasonality` |
| `GET /api/v1/symbols`, `/trending` | Tracked symbols; biggest 24 h movers |
| `WS /ws/prices/{symbol\|ALL}` | Live `trade` and `price_update` frames |
| `GET /health`, `/metrics` | Health check; Prometheus metrics |

The tracked symbols live in one place, the `cryptocurrencies` table. To add a pair, insert a row there and restart the producer and API. To show it on the site too, add its name, colour and icon to [`frontend/lib/coins.ts`](../frontend/lib/coins.ts).

## Tests and benchmarks

| Command | What it checks |
|---|---|
| `make test` | Lint, 154 pytest tests and 26 JUnit tests. One [sample message](../tests/contract/trade.json) is tested from both Python and Java, so the producer and Flink can't drift apart |
| `make e2e` | Fixed trades through real Kafka, Flink, Postgres and Redis (about 2 min). Includes duplicates, out-of-order, late and malformed messages, and a TaskManager killed inside an open window. Every candle must match exactly |
| `make load-test` | REST latency, WebSocket fan-out and freshness (about 9 min) |
| `make chaos-test` | Eight failures, each checked for lost trades and wrong candles (about 40 min) |

CI has 7 jobs: Python, Flink, the end-to-end test, the frontend (types, lint, 6 unit tests, build), the database schema, `dbt build` on a seeded database, and the Airflow DAG. The load and chaos tests write their results and conditions to [`benchmarks/results/`](../benchmarks/results/).

## Monitoring

`make monitoring` adds Prometheus and this Grafana dashboard. Alerts cover a stalled pipeline, missed trades, dead letters, failing checkpoints and growing Kafka lag. The [runbook](RUNBOOK.md) says what to do about each.

![The Grafana dashboard: alerts firing, trades per second, Kafka lag, missed, late and rejected trades, and the delay from exchange to producer](images/grafana.png)

## Known limitations

- It runs on one machine with one Kafka broker and one Flink JobManager. Losing the broker's disk would lose the trades Flink hasn't read yet.
- Coinbase doesn't replay its feed. Trades missed during a reconnect are absent until the next hourly repair.
- A minute with no trades produces no candle.
- The lake holds finished days only, so today's trades aren't in it yet.
- `/trending` stays empty until about 24 hours of candles exist.
- One API process handled about 1,550 requests/s in the load test, and a burst of trades delays live prices when hundreds of clients are connected. More API processes would share the load.

## Repository layout

```
src/producers/     Coinbase → Kafka trade producer
src/flink_jobs/    Flink job (Java): dedup, candles, anomaly detector, sinks
src/consumers/     Lite-mode Python consumer
src/backfill/      Candle backfill, trade-gap repair and candle reconciliation
src/lake/          Iceberg archive of raw trades, and its check
src/api/           FastAPI app (asyncpg, redis.asyncio)
analytics/         dbt project: staging, intermediate, marts, tests, docs
airflow/dags/      Hourly crypto_analytics DAG (Cosmos renders the dbt models)
analysis/          Market analysis notebook, statistics helpers and charts (make analysis)
frontend/          Next.js 16 site: 3D scenes (three.js), motion (GSAP, Lenis) and canvas charts
monitoring/        Prometheus config, alert rules with tests, Grafana dashboard
benchmarks/        Load and chaos tests, with their results
configs/           TimescaleDB schema, continuous aggregates, migrations
tests/             Python tests, the end-to-end test and the message contract
docs/              Decisions, runbook, diagrams, acceptance-run log
```
