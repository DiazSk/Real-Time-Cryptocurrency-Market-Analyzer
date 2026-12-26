# Measured results

Every number is measured, and `make load-test`, `make chaos-test` and `make lake` reproduce the ones they cover. The machine is an M-series MacBook (10 cores, 4 GB for Docker), with one API process and the load generator beside it.

## Failure tests

One run against the live feed, 25 December 2026 ([full results](../benchmarks/results/2026-12-26-chaos.json)). Recovery is the time from the fault until every Flink task runs and a new trade is stored, so it includes the outage itself.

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

## Speed and size

One API process, with the load generator on the same laptop ([25 December 2026](../benchmarks/results/2026-12-26-load.json), `make load-test`):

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

## Data quality

| What | Result |
|---|---|
| Trades ingested, September acceptance run | 17,969, with 0 duplicates and 0 missed (checked with trade-ID gap tracking) |
| Candle correctness | 0 bad candles: every candle has `trade_count > 0` and `low ≤ VWAP ≤ high` |
| Anomaly alert | Injected price jump detected at z = 63.3, written once to Postgres and once to Kafka (read_committed) |
| Trade-gap repair | 57 gaps found; **43 repaired exactly by trade ID** (68,793 trades, 2,573 candles recomputed); 14 overnight outages were over the 10,000-trade limit the job had then. The limit is gone: in December, 6 more gaps were filled with 42,608 trades in 16 s |
| Iceberg archive | 80,971 trades of one finished day (3 pairs) archived in about 3 s. A rerun writes nothing. All **4,123 candles rebuilt from the lake match** the stored ones, and a candle corrupted on purpose is caught |
| Pipeline vs exchange | Over about 180 minutes per pair, BTC, ETH, SOL and XRP match Coinbase's official candles on the close price for 99.5–100% of minutes, and on volume (within 5%) for 90–96%. Thin pairs agree less (POL 36%, DOGE 60%). For POL, the cause is Coinbase's side: its [candles disagree with its own trade tape](../analysis/README.md) just as often |

## Market findings

These cover 90 days, from 2026-06-29 to 2026-09-27. The [analysis](../analysis/README.md) explains each one.

| What | Result |
|---|---|
| Candle history | **About 911k** one-minute candles modeled in dbt (8 pairs, 90 days); the hourly incremental run picks up late-arriving backfill |
| Volatility clustering | Hour-to-hour autocorrelation of deseasonalized volatility is **0.76** (median across pairs, 0.61–0.85 per pair), above the 95% shuffle null for all 8 pairs ([analysis](../analysis/README.md)) |
| Extreme moves | The 3,856 moves with \|z\| > 4 kept going 15 minutes later **45.2%** of the time, against a **49.5%** baseline for non-signal minutes: a difference of −4.2 points, 95% CI [−6.5, −2.0]. The average move isn't measurably given back (+2.1 bps, CI includes 0) |
| SQL rule vs Flink | 3 of Flink's 7 live alerts were also flagged by the SQL version of the rule. The rest differ because it uses a rolling 60-return window where Flink uses an exponentially weighted mean |
| Time-of-day effect | Volatility peaks at 14:00 UTC at **1.80x** the quietest hour (95% CI [1.60, 1.99]); the hour effect is clear for 7 of 8 pairs (POL marginal); weekday vs weekend is inconclusive |

The log of the September acceptance run is in [docs/ACCEPTANCE_RUN.md](ACCEPTANCE_RUN.md).
