# Real-Time Cryptocurrency Market Analyzer

[![CI](https://github.com/DiazSk/Real-Time-Cryptocurrency-Market-Analyzer/actions/workflows/ci.yml/badge.svg)](https://github.com/DiazSk/Real-Time-Cryptocurrency-Market-Analyzer/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**An end-to-end crypto data platform. It streams every Coinbase trade through Kafka and Flink into TimescaleDB, archives the raw trades to Apache Iceberg, models 90 days of history with dbt and Airflow, and serves a live market analysis site.**

![Python](https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white) ![Apache Kafka](https://img.shields.io/badge/Apache_Kafka-231F20?logo=apachekafka&logoColor=white) ![Apache Flink](https://img.shields.io/badge/Apache_Flink-E6526F?logo=apacheflink&logoColor=white) ![TimescaleDB](https://img.shields.io/badge/TimescaleDB-FDB515?logo=timescale&logoColor=white) ![Apache Iceberg](https://img.shields.io/badge/Apache_Iceberg-4A9FD8) ![Redis](https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white) ![dbt](https://img.shields.io/badge/dbt-FF694B) ![Airflow](https://img.shields.io/badge/Airflow-017CEE?logo=apacheairflow&logoColor=white) ![Prometheus](https://img.shields.io/badge/Prometheus-E6522C?logo=prometheus&logoColor=white) ![Grafana](https://img.shields.io/badge/Grafana-F46800?logo=grafana&logoColor=white) ![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white) ![Next.js](https://img.shields.io/badge/Next.js-000000?logo=nextdotjs&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

```bash
make start    # Docker only: builds and starts the whole pipeline, then open http://localhost:3000
```

![The home page: a row of 3D metal candlesticks above the words "Every trade, as it happens"](docs/images/home.jpg)

*The opening. Each 3D candle is a real minute of Bitcoin trades, and the last one moves with every trade.*

![The live view: one-minute candles with unusual moves marked, a list of live trades, and a plain-language reading of how busy and restless Bitcoin is](docs/images/live.jpg)

*Scrolling turns those candles into the live view: the chart, every trade as it happens, unusual moves, and what they mean in plain words.*

## Highlights

- **Streams every trade, in event time:** 8 Coinbase pairs → Kafka → Flink (dedup, 1-minute OHLCV + VWAP, z-score anomaly alerts, dead-letter topic) → TimescaleDB and Redis → FastAPI → Next.js site.
- **Correct under failure:** chaos tests break Flink, Kafka, Postgres, Redis and the producer in eight ways, including a 3-minute Kafka outage. All recovered by themselves, and after the hourly repair jobs **0 of 26,063 trades were missing and 0 candles were wrong**.
- **Repairs itself:** an hourly Airflow job finds missing trades by their IDs, refetches them, and rebuilds every candle that lacks a trade.
- **Lakehouse and analytics:** raw trades go to an Apache Iceberg table on S3 storage before retention drops them. About 911k candles are modeled in dbt and feed a [written analysis](analysis/README.md) with baselines and 95% CIs.
- **Fast:** one API process serves about 1,550 requests/s with 100 clients and no errors, and delivers every live trade to 400 WebSocket clients. Half of all trades are ingested within 63 ms of happening on the exchange, 95% within 230 ms.
- **Observable:** a Grafana dashboard and Prometheus alerts for a stalled pipeline, missed trades, dead letters, failing checkpoints and consumer lag.
- **Tested like production:** besides 154 pytest, 26 JUnit and 40 dbt checks, CI replays duplicate, out-of-order, late and malformed trades through real Kafka and Flink, kills Flink halfway, and checks every candle exactly.

The reasoning behind each choice, and what it costs, is in [docs/DECISIONS.md](docs/DECISIONS.md).

## Architecture

**Streaming path:** every Coinbase trade, from the WebSocket feed to the live site.

![Streaming path: Coinbase trades flow through a Python producer and Kafka into Apache Flink, which writes candles to TimescaleDB and the latest candle to Redis, both served by FastAPI to the Next.js site](docs/diagrams/architecture-streaming.svg)

**Analytics path:** an hourly Airflow DAG backfills history, repairs gaps, archives raw trades to Iceberg, and builds the dbt marts behind the [analysis](analysis/README.md).

![Analytics path: Airflow runs the backfill from Coinbase REST into TimescaleDB, then dbt builds tested marts that feed the analysis notebook, and finished days of raw trades are archived to Apache Iceberg](docs/diagrams/architecture-analytics.svg)

The diagram sources are in [`docs/diagrams/`](docs/diagrams/) (HTML, exported to SVG). The UI also pulls market context from CoinGecko, which isn't shown.

- **Event time:** candles use the exchange's trade timestamp. Watermarks allow 2 s of out-of-order data and a 30 s idle timeout.
- **Dedup:** Flink keeps the last trade ID it has seen per symbol, and `raw_trades` also has a primary key.
- **Late trades:** a trade that arrives after its candle was written is still stored. The hourly `reconcile` job rebuilds any candle that has fewer trades than `raw_trades` does.
- **Bad messages:** Flink sends anything it can't parse to `crypto-trades-dlq` with the raw payload and the reason. They never stop the job or move event time forward.
- **Anomaly detection:** an EWMA z-score over 1-minute log returns. It needs 30 candles of warm-up and at least 5 trades per candle, and it fires at |z| > 4. The alert direction comes from the sign of the price move.
- **Live view:** the producer publishes each new trade to Redis so the site's chart moves on every trade. Candles come from the database at 1m, 5m, 15m or 1h.
- **Site:** the 3D candles use the same data as the flat chart they turn into. The weekly pattern, one bar per hour of the week, comes from a dbt mart. Each tracked coin has a page with its live measurements first and CoinGecko's wider facts after. Reduced motion and browsers without WebGL get a flat version of everything.

### Delivery guarantees

| Sink | How | Guarantee |
|---|---|---|
| `raw_trades`, `price_aggregates_1m`, `price_alerts` | JDBC writes with `ON CONFLICT` (insert-or-skip, or upsert) | Effectively once |
| Kafka `crypto-alerts` | Transactional `KafkaSink`, committed on each 30 s checkpoint | Exactly once (read_committed) |
| Kafka `crypto-trades-dlq` | `KafkaSink`, flushed on each checkpoint | At least once |
| Iceberg `raw_trades` | One partition per day, replaced in a single snapshot | Effectively once |
| Redis latest value + Pub/Sub | `SETEX` + `PUBLISH` | At least once (clients dedupe) |

Checkpoints run every 30 s in exactly-once mode with RocksDB state. After a crash, or a full stop and start, the job resumes from its newest checkpoint. Deploys go through a savepoint (`make deploy-flink`), so a redeploy keeps the in-progress minute and the detector's state.

## Measured results

Every number is measured, and `make load-test`, `make chaos-test` and `make lake` reproduce the ones they cover. The machine is an M-series MacBook (10 cores, 4 GB for Docker), with one API process and the load generator beside it.

### Failure tests

One run against the live feed, 25 December 2026 ([full results](benchmarks/results/2026-12-26-chaos.json)). Recovery is the time from the fault until every Flink task runs and a new trade is stored, so it includes the outage itself.

| Failure | Recovered after | Trades missed | Wrong candles |
|---|---|---|---|
| Flink TaskManager restarted | 12 s | 0 | 0 |
| Flink JobManager killed | 55 s | 0 | 0 |
| Kafka restarted | 8 s | 3 (see below) | 0 |
| Kafka down for 3 minutes | 216 s, 31 s after Kafka returned | 0 | 0 |
| Postgres down for 30 s | 33 s, 2 s after Postgres returned | 0 | 0 |
| Redis down for 30 s | trades kept being stored; the API answered 100% of requests, from Postgres | 0 | 0 |
| Flink restarted while Redis is down | 15 s | 0 | 0 |
| Producer killed | 4 s | 23 | 0 |
| **After the repair jobs, whole run (26,063 trades)** | | **0** | **0** |

- **Missed trades** come from the exchange's side of the pipeline: Coinbase doesn't resend what a disconnected client missed. The producer kill cost 23. The 3 in the Kafka row are part of 218 lost when Coinbase's connection went silent for reasons of its own. The gap repair fetched all of them by trade ID.
- **The JobManager is the slowest** because its TaskManager waits out Flink's 50 s heartbeat timeout before joining the new one.
- **Live ticks in the browser** can take up to 30 s to resume after a Redis outage, the limit of the API's reconnect backoff (29 s in this run).

### Speed and size

One API process, with the load generator on the same laptop ([25 December 2026](benchmarks/results/2026-12-26-load.json), `make load-test`):

| API clients | Requests/s | p50 | p95 | Errors |
|---|---|---|---|---|
| 10 | 1,345 | 7 ms | 14 ms | 0 |
| 50 | 1,559 | 30 ms | 61 ms | 0 |
| 100 | 1,553 | 30 ms | 205 ms | 0 |

| WebSocket clients | Trades sent to each | Delivered | Exchange to client, p50 | p95 |
|---|---|---|---|---|
| 25 | 539 | 100% | 64 ms | 119 ms |
| 100 | 619 | 100% | 70 ms | 155 ms |
| 200 | 442 | 100% | 71 ms | 156 ms |
| 400 | 1,659 | 100% | 390 ms | 1,696 ms |

- **The 400-client row caught a burst in the market:** 372 trades in one second, or about 149,000 messages to send. All of them arrived, 99% within 1.8 s.
- **September's run showed only 329 requests/s at 50 clients.** That was the single-process load generator's limit, not the API's, so the difference is a better measurement and not a faster API.

### Data quality

| What | Result |
|---|---|
| Trades ingested, September acceptance run | 17,969, with 0 duplicates and 0 missed (checked with trade-ID gap tracking) |
| Candle correctness | 0 bad candles: every candle has `trade_count > 0` and `low ≤ VWAP ≤ high` |
| Anomaly alert | Injected price jump detected at z = 63.3, written once to Postgres and once to Kafka (read_committed) |
| Trade-gap repair | 57 gaps found; **43 repaired exactly by trade ID** (68,793 trades, 2,573 candles recomputed); 14 overnight outages were over the 10,000-trade limit the job had then. The limit is gone: in December, 6 more gaps were filled with 42,608 trades in 16 s |
| Iceberg archive | 80,971 trades of one finished day (3 pairs) archived in about 3 s. A rerun writes nothing. All **4,123 candles rebuilt from the lake match** the stored ones, and a candle corrupted on purpose is caught |
| Pipeline vs exchange | Over about 180 minutes per pair, BTC, ETH, SOL and XRP match Coinbase's official candles on the close price for 99.5–100% of minutes, and on volume (within 5%) for 90–96%. Thin pairs agree less (POL 36%, DOGE 60%). For POL, the cause is Coinbase's side: its [candles disagree with its own trade tape](analysis/README.md) just as often |

### Market findings

These cover 90 days, from 2026-06-29 to 2026-09-27. The [analysis](analysis/README.md) explains each one.

| What | Result |
|---|---|
| Candle history | **About 911k** one-minute candles modeled in dbt (8 pairs, 90 days); the hourly incremental run picks up late-arriving backfill |
| Volatility clustering | Hour-to-hour autocorrelation of deseasonalized volatility is **0.76** (median across pairs, 0.61–0.85 per pair), above the 95% shuffle null for all 8 pairs ([analysis](analysis/README.md)) |
| Extreme moves | The 3,856 moves with \|z\| > 4 kept going 15 minutes later **45.2%** of the time, against a **49.5%** baseline for non-signal minutes: a difference of −4.2 points, 95% CI [−6.5, −2.0]. The average move isn't measurably given back (+2.1 bps, CI includes 0) |
| SQL rule vs Flink | 3 of Flink's 7 live alerts were also flagged by the SQL version of the rule. The rest differ because it uses a rolling 60-return window where Flink uses an exponentially weighted mean |
| Time-of-day effect | Volatility peaks at 14:00 UTC at **1.80x** the quietest hour (95% CI [1.60, 1.99]); the hour effect is clear for 7 of 8 pairs (POL marginal); weekday vs weekend is inconclusive |

The log of the September acceptance run is in [docs/ACCEPTANCE_RUN.md](docs/ACCEPTANCE_RUN.md).

## Analytics layer

The written analysis built on these marts, with four questions, baselines and 95% CIs, is in [`analysis/`](analysis/README.md).

The dbt project in [`analytics/`](analytics/) reads the pipeline's tables from TimescaleDB:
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

## Quick start

You need Docker with 4 GB of memory. The running pipeline uses about 1.5 GB.

```bash
make start         # Kafka, Flink, TimescaleDB, Redis, producer, API and site
make monitoring    # optional: Prometheus and the Grafana dashboard
make stop          # stop everything and keep the data
```

The first build takes a few minutes; after that, a start takes about 30 seconds. Live prices appear at once and the first candles after one to two minutes. To change a port or password, copy `.env.example` to `.env`.

**Lite mode:** `make start-lite` replaces Flink with a single Python consumer that recomputes each candle from `raw_trades`. It saves about 1 GB of memory, but has no anomaly alerts or dead-letter topic.

| Service | URL |
|---|---|
| Market analyzer | http://localhost:3000 |
| API docs (Swagger) | http://localhost:8000/docs |
| Flink UI | http://localhost:8082 |
| Grafana, Prometheus | http://localhost:3001, http://localhost:9090 (`make monitoring`) |
| Kafka UI, pgAdmin | http://localhost:8081, http://localhost:5050 (`make tools`) |

![The Grafana dashboard: alerts firing, trades per second, Kafka lag, missed, late and rejected trades, and the delay from exchange to producer](docs/images/grafana.png)

The [runbook](docs/RUNBOOK.md) covers what to do when an alert fires, how to deploy a changed Flink job, and how to repair data. `make help` lists every command.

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

The tracked symbols live in one place, the `cryptocurrencies` table. To add a pair, insert a row there and restart the producer and API. To show it on the site too, add its name, colour and icon to [`frontend/lib/coins.ts`](frontend/lib/coins.ts).

## Tests and benchmarks

| Command | What it checks |
|---|---|
| `make test` | Lint, 154 pytest tests and 26 JUnit tests. One [sample message](tests/contract/trade.json) is tested from both Python and Java, so the producer and Flink can't drift apart |
| `make e2e` | Fixed trades through real Kafka, Flink, Postgres and Redis (about 2 min). Includes duplicates, out-of-order, late and malformed messages, and a TaskManager killed inside an open window. Every candle must match exactly |
| `make load-test` | REST latency, WebSocket fan-out and freshness (about 9 min) |
| `make chaos-test` | Eight failures, each checked for lost trades and wrong candles (about 40 min) |

CI has 7 jobs: Python, Flink, the end-to-end test, the frontend (types, lint, 6 unit tests, build), the database schema, `dbt build` on a seeded database, and the Airflow DAG. The load and chaos tests write their results and conditions to [`benchmarks/results/`](benchmarks/results/).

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
