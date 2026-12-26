# Design decisions

Why the pipeline is built this way, what each choice costs, and when I would choose differently.

## Streaming

**Flink rather than a plain Kafka consumer.** Candles need event time: a trade belongs to the minute it happened in, not the minute it arrived. Flink provides watermarks, windows and state that is checkpointed together with the Kafka offsets. The cost is a JVM cluster to run. The `lite` profile shows the alternative: one Python consumer that recomputes each minute from `raw_trades`. It is much simpler, but it has no anomaly detection and no dead-letter topic.

**Idempotent writes rather than exactly-once sinks for Postgres.** After a crash Flink replays from its last checkpoint and writes some rows twice. Every table has a natural key (symbol and trade ID, or symbol and minute), so a repeat changes nothing. Two-phase commit would hold a Postgres transaction open for a whole checkpoint interval and add recovery cases, for the same end state. The alerts topic has no key to deduplicate on, so that sink does use Kafka transactions. It pays for them with up to 30 s of delay.

**Dedup keeps one number per symbol.** Coinbase trade IDs rise by exactly 1 per product, and the producer keeps their order, so the last ID seen is enough. A general solution would keep every ID for some time. The same property turns a jump in IDs into an exact list of missing trades, which is what the gap repair works from.

**Late trades are repaired in batch.** Windows wait 2 s for out-of-order trades. Waiting longer would delay every candle for the sake of rare cases. A later trade is still stored in `raw_trades`, and the hourly `reconcile` job rebuilds any candle that has fewer trades than `raw_trades` does.

**A minute is emitted once per symbol.** Flink doesn't checkpoint watermarks. After a restart, a late trade could open a second window for a finished minute, and its partial candle would overwrite the complete one. The end-to-end test caught this. The window function now remembers the last minute it emitted.

**Rejected messages go to a dead-letter topic.** A malformed record must not stop the job, but dropping it hides the problem. `crypto-trades-dlq` keeps the raw payload and the reason, and an alert fires when anything arrives there.

**Application mode rather than a session cluster.** The job starts with the JobManager and resumes from the newest checkpoint, so a JobManager crash needs no one to resubmit it. There is no standby JobManager: that needs ZooKeeper or Kubernetes, which a single machine doesn't justify.

## Storage

**TimescaleDB for serving, Iceberg for history.** The terminal needs indexed reads in milliseconds, and TimescaleDB adds rollups and retention to plain Postgres. Raw trades are kept there for 7 days only. Iceberg keeps them for good, as Parquet files on cheap object storage that Spark, Trino or DuckDB can read.

**The lake writes whole days.** One partition per day, replaced in a single atomic snapshot, and only when Postgres holds more of that day. That makes the job safe to rerun and lets repaired trades flow in. The cost is that today's trades aren't in the lake yet. Streaming into Iceberg from Flink would fix that, at the price of many small files and a compaction job.

**PyIceberg rather than Spark.** A day is around 100,000 to 200,000 trades and takes about 3 seconds to archive. Spark becomes the right tool when a day no longer fits in memory.

**Redis is a cache and nothing more.** The API falls back to Postgres and Flink ignores Redis failures, so losing it costs latency and live ticks, not data.

## Batch and analytics

**dbt marts keep history that their sources drop.** The source tables hold 90 to 120 days of candles. `fct_candles_1m` is incremental and refuses `--full-refresh`, which would rebuild it from what the sources still have and delete the rest.

**Disagreement with the exchange is reported, not failed.** A test that fails whenever Coinbase and the pipeline differ would fail for reasons outside this repository. Coinbase's own candles have disagreed with its own trades ([analysis, question 4](../analysis/README.md)). A mart reports the agreement rate instead. What the pipeline controls is a test: every candle must include every trade in `raw_trades`.

**Freshness is checked beside dbt, not in front of it.** If the stream stops, the freshness task fails and shows it, while the models that only need official candles still update.

## Left out on purpose

- **Schema registry.** One producer and two consumers live in this repository. A [shared sample message](../tests/contract/trade.json), tested from both Python and Java, stops the format from drifting. With several teams producing, I would use Avro and a registry.
- **Kubernetes and a cloud deployment.** Everything here runs with one command on a laptop, which matters more for a project people should be able to try. The lake's storage address is configuration, so it can point at S3.
- **More brokers.** With one broker and a replication factor of 1, losing its disk loses whatever Flink hasn't read. In production that would be three brokers with `min.insync.replicas=2`.
