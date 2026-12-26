# Real-Time Cryptocurrency Market Analyzer

[![CI](https://github.com/DiazSk/Real-Time-Cryptocurrency-Market-Analyzer/actions/workflows/ci.yml/badge.svg)](https://github.com/DiazSk/Real-Time-Cryptocurrency-Market-Analyzer/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**A data platform that turns every Coinbase trade for eight cryptocurrencies into live charts, alerts for unusual moves, and tested historical data. One command runs all of it on a laptop.**

![Python](https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white) ![Apache Kafka](https://img.shields.io/badge/Apache_Kafka-231F20?logo=apachekafka&logoColor=white) ![Apache Flink](https://img.shields.io/badge/Apache_Flink-E6526F?logo=apacheflink&logoColor=white) ![TimescaleDB](https://img.shields.io/badge/TimescaleDB-FDB515?logo=timescale&logoColor=white) ![Apache Iceberg](https://img.shields.io/badge/Apache_Iceberg-4A9FD8) ![Redis](https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white) ![dbt](https://img.shields.io/badge/dbt-FF694B) ![Airflow](https://img.shields.io/badge/Airflow-017CEE?logo=apacheairflow&logoColor=white) ![Prometheus](https://img.shields.io/badge/Prometheus-E6522C?logo=prometheus&logoColor=white) ![Grafana](https://img.shields.io/badge/Grafana-F46800?logo=grafana&logoColor=white) ![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white) ![Next.js](https://img.shields.io/badge/Next.js-000000?logo=nextdotjs&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

![The live view: one-minute candles with unusual moves marked, a list of live trades, and a plain-language reading of how busy and restless Bitcoin is](docs/images/live.jpg)

## What it does

```mermaid
flowchart LR
  coinbase["Coinbase<br/>live trades"] --> kafka["Kafka<br/>queue"] --> flink["Flink<br/>candles, alerts"] --> db[("TimescaleDB")] --> api["FastAPI"] --> site["Next.js site"]
  db --> dbt["dbt<br/>tested models"] --> study["90-day analysis"]
  db --> lake[("Iceberg<br/>raw trade archive")]
  airflow["Airflow<br/>every hour"] -. "repairs, models, archives" .-> db
```

1. **Collects** each trade as it happens and queues it in Kafka.
2. **Processes** the stream in Flink: removes duplicates, builds one-minute price candles (open, high, low, close), and flags unusual moves.
3. **Stores** candles and trades in TimescaleDB for fast reads, and keeps the raw trades for good in an Apache Iceberg data lake.
4. **Repairs and models** the data every hour with Airflow and dbt: missing trades are found and fetched again, then turned into tested tables.
5. **Serves** everything through FastAPI to a website that updates with every trade. Redis carries the live updates.
6. **Watches itself** with Prometheus and Grafana, which raise an alert if the stream stalls or trades go missing.

## Results

| | Measured |
|---|---|
| **No lost data** | I broke it in eight ways, including three minutes without Kafka. It recovered by itself each time, and after the hourly repair 0 of 26,063 trades were missing and 0 candles were wrong |
| **Low delay** | Half of all trades are ingested within 63 ms of happening on the exchange, and 95% within 230 ms |
| **Handles load** | About 1,550 API requests per second, and every live trade delivered to 400 connected clients, on one laptop |
| **Tested** | 154 Python, 26 Java and 40 dbt checks. For every change, CI also sends duplicate, late and broken trades through the real pipeline, stops Flink halfway, and checks every candle |

How each number was measured: [docs/RESULTS.md](docs/RESULTS.md).

## Try it

You need Docker with 4 GB of memory.

```bash
git clone https://github.com/DiazSk/Real-Time-Cryptocurrency-Market-Analyzer.git
cd Real-Time-Cryptocurrency-Market-Analyzer
make start    # the first build takes a few minutes
```

Open http://localhost:3000. Prices are live at once, and the first candles appear within two minutes. The API is documented at http://localhost:8000/docs. `make stop` stops everything and keeps the data.

## Read more

| Question | Where |
|---|---|
| Why these tools, and what did each choice cost? | [Design decisions](docs/DECISIONS.md) |
| How does it work in detail? | [How it works](docs/HOW_IT_WORKS.md): guarantees, data models, API, tests, limits |
| What did 90 days of data show? | [Market analysis](analysis/README.md): for example, prices move 1.8 times as much at 14:00 UTC as in the quietest hour |
| How do I run and fix it? | [Runbook](docs/RUNBOOK.md) |
| Where is the code? | [Flink job](src/flink_jobs/), [producer](src/producers/), [API](src/api/), [dbt models](analytics/), [Airflow DAG](airflow/dags/), [data lake](src/lake/), [website](frontend/) |
