# Runbook

Commands assume the stack was started with `make start`. `make help` lists every target. To change a port or password, copy `.env.example` to `.env`.

## Where things are

| Service | Address | Notes |
|---|---|---|
| Market analyzer | http://localhost:3000 | |
| API | http://localhost:8000/docs | `/health`, and `/metrics` for Prometheus |
| Flink UI | http://localhost:8082 | |
| Grafana | http://localhost:3001 | `make monitoring` |
| Prometheus | http://localhost:9090/alerts | `make monitoring` |
| Kafka UI, pgAdmin | http://localhost:8081, http://localhost:5050 | `make tools`; in pgAdmin the database host is `postgres`, port 5432 |
| Postgres | `127.0.0.1:5433` | `docker exec -it postgres psql -U crypto_user crypto_db` |
| Kafka | `127.0.0.1:9092` | Use the address, not `localhost`, which can resolve to IPv6 first |
| Iceberg storage (S3) | `127.0.0.1:8333` | `make lake`; bucket `crypto-lake` |

## Is it healthy?

`make status` shows every container. The first candles appear one to two minutes after the start, because a minute has to end first. This query shows how far behind each table is:

```sql
SELECT 'trades' AS what, now() - max(ingest_time) AS behind FROM raw_trades
UNION ALL SELECT 'candles', now() - max(window_end) FROM price_aggregates_1m;
```

Trades should be seconds behind. Candles should be at most about 70 seconds behind.

## When an alert fires

| Alert | Look at | Usual cause and fix |
|---|---|---|
| `PipelineStalled` | `docker compose logs --tail 50 producer`, then the Flink UI | If the producer logs trades, Flink is stuck: open the job's Exceptions tab. If it doesn't, Coinbase or the network is down, and it reconnects by itself |
| `TargetDown` | `make status` | Containers restart by themselves. One that keeps restarting says why in its log |
| `CheckpointsFailing` | Flink UI → Checkpoints | Usually a sink that can't write (Postgres down) or a full disk |
| `KafkaLagGrowing` | Grafana → Trades per second | Normal for a few minutes after an outage while Flink catches up. If it keeps growing, Postgres is too slow |
| `TradesMissed` | `docker compose logs producer \| grep missed` | A reconnect. The hourly job repairs it; `make backfill` does it now |
| `DeadLetters` | The command below | The message format changed, at Coinbase or in the producer |

```bash
docker exec kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server kafka:29092 --topic crypto-trades-dlq --from-beginning --timeout-ms 10000
```

## Common jobs

- **Deploy a changed Flink job:** `make deploy-flink`. It takes a savepoint and resumes from it, so open minutes survive.
- **The new job can't read the old state:** `make reset-flink`. The job starts without its saved state and continues from the Kafka offsets it last committed. Minutes that were open are rebuilt by the next `reconcile`.
- **Repair data now:** `make backfill` loads official candles, fills trade gaps by ID and rebuilds incomplete candles.
- **Change the database schema on an existing volume:** `make migrate`. It can be run again safely.
- **Add a pair:** insert a row into `cryptocurrencies`, then `docker compose restart producer api`.
- **Trigger a real anomaly alert:** `PYTHONPATH=. venv/bin/python scripts/inject_test_alert.py` (about 35 minutes; the script explains why, and which row to insert first).
- **Back up the database:** `docker exec postgres pg_dump -U crypto_user -Fc crypto_db > crypto.dump`

## Low memory

The full stack uses about 1.5 GB. Run `make stop`, then `make start-lite`: one Python consumer takes the place of Flink and saves about 1 GB. It builds the same candles, without anomaly alerts or the dead-letter topic. The Prometheus alerts watch Flink, so `make monitoring` only makes sense with the full stack.
