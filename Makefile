# `make help` lists every target. Running the pipeline needs only Docker; the batch and analysis
# targets also need the Python environment from `make setup`.

DC      = docker compose
PYTHON  = venv/bin/python
DB_ENV  = set -a; [ -f .env ] && . ./.env; set +a;

.DEFAULT_GOAL := help
.PHONY: help start start-lite monitoring tools stop status logs destroy deploy-flink reset-flink setup lint test e2e load-test chaos-test migrate backfill lake dbt dbt-docs analysis airflow-setup airflow

help: ## Show this help
	@awk 'BEGIN {FS = ":.*?## "} /^## / {printf "\n\033[1m%s\033[0m\n", substr($$0, 4)} /^[a-z-]+:.*?## / {printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

## Pipeline (Docker only)

start: ## Build and start everything: Kafka, Flink, TimescaleDB, Redis, producer, API, UI
	$(DC) --profile flink up -d --build --wait

start-lite: ## The same, with one Python consumer in place of the Flink cluster
	$(DC) --profile lite up -d --build --wait

monitoring: ## Add Prometheus (:9090) and the Grafana dashboard (:3001) to `make start`
	$(DC) --profile monitoring up -d --wait prometheus grafana

tools: ## Add Kafka UI (:8081) and pgAdmin (:5050)
	$(DC) --profile tools up -d --wait kafka-ui pgadmin

stop: ## Stop everything; data is kept
	$(DC) --profile '*' down

status: ## Show every container
	$(DC) --profile '*' ps -a

logs: ## Follow all logs (one service: docker compose logs -f producer)
	$(DC) --profile '*' logs -f --tail 50

destroy: ## Stop everything and DELETE all stored data (asks first)
	@printf 'This permanently deletes every stored trade and candle. Type "yes" to continue: '; read a; [ "$$a" = yes ]
	$(DC) --profile '*' down --volumes

deploy-flink: ## Deploy a changed Flink job: rebuild, take a savepoint, resume from it
	$(DC) --profile flink build jobmanager
	docker exec flink-jobmanager sh -c 'flink stop --savepointPath file:///opt/flink/data/savepoints $$(flink list -r 2>/dev/null | grep -oE "[0-9a-f]{32}")'
	$(DC) --profile flink up -d --wait jobmanager taskmanager

reset-flink: ## Restart the Flink job without its saved state, after an incompatible state change
	$(DC) --profile flink stop jobmanager taskmanager
	$(DC) --profile flink run --rm --no-deps --entrypoint touch jobmanager /opt/flink/data/ignore-older-state
	$(DC) --profile flink up -d --wait jobmanager taskmanager

## Development

setup: ## Create venv/ with everything: pipeline, API, dbt, analysis, tests
	python3.12 -m venv venv
	venv/bin/pip install --upgrade pip
	venv/bin/pip install -r requirements.txt -r requirements-api.txt -r requirements-analytics.txt -r requirements-analysis.txt -r requirements-dev.txt

lint: ## Lint the Python code
	$(PYTHON) -m ruff check .

test: lint ## Lint, then run the Python and Flink unit tests
	$(PYTHON) -m pytest -q
	cd src/flink_jobs && mvn -q test

E2E = $(DC) -p crypto-e2e --profile flink

e2e: ## Run fixed trades through real Kafka, Flink, Postgres and Redis (run `make stop` first)
	$(E2E) up -d --build --wait api jobmanager taskmanager
	KAFKA_BOOTSTRAP_SERVERS=127.0.0.1:9092 $(PYTHON) -m pytest -m e2e tests/e2e; result=$$?; \
	[ $$result = 0 ] || $(E2E) logs --tail 100 jobmanager taskmanager; \
	$(E2E) down --volumes; exit $$result

load-test: ## Measure REST latency, WebSocket fan-out and freshness (stack must be up)
	$(PYTHON) -m benchmarks.load_test

chaos-test: ## Break each component (about 40 min); measure recovery, lost trades and wrong candles (stack must be up)
	$(PYTHON) -m benchmarks.chaos_test

## Batch and analysis

migrate: ## Apply configs/migrations/ to an existing database (new databases already have it)
	docker exec -i postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB" -v ON_ERROR_STOP=1 -q' < configs/migrations/001_analytics.sql

backfill: ## Load 90 days of Coinbase candles (then only new ones), repair trade gaps and candles
	$(PYTHON) -m src.backfill all

lake: ## Archive finished days of raw trades to Iceberg, then rebuild the newest day's candles from it to check
	$(DC) --profile lake up -d --wait s3
	$(PYTHON) -m src.backfill reconcile
	$(PYTHON) -m src.lake archive
	$(PYTHON) -m src.lake verify

dbt: ## Build and test every dbt model
	$(DB_ENV) cd analytics && ../venv/bin/dbt deps --quiet && ../venv/bin/dbt build

dbt-docs: ## Serve the dbt docs and lineage graph on :8088
	$(DB_ENV) cd analytics && ../venv/bin/dbt docs generate && ../venv/bin/dbt docs serve --port 8088

analysis: dbt ## Rebuild the marts, then re-run analysis/market_analysis.ipynb in place
	venv/bin/jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=900 analysis/market_analysis.ipynb

AIRFLOW_VERSION = 3.3.2

airflow-setup: ## Create .venv-airflow (separate, because Airflow pins many shared packages)
	python3.12 -m venv .venv-airflow
	.venv-airflow/bin/pip install --quiet "apache-airflow==$(AIRFLOW_VERSION)" "astronomer-cosmos==1.15.1" --constraint https://raw.githubusercontent.com/apache/airflow/constraints-$(AIRFLOW_VERSION)/constraints-3.12.txt

airflow: ## Run Airflow on :8080; password in airflow/simple_auth_manager_passwords.json.generated
	$(DC) --profile lake up -d --wait s3
	$(DB_ENV) cd analytics && ../venv/bin/dbt deps --quiet
	$(DB_ENV) export AIRFLOW_HOME=$(CURDIR)/airflow AIRFLOW__CORE__LOAD_EXAMPLES=False; .venv-airflow/bin/airflow standalone
