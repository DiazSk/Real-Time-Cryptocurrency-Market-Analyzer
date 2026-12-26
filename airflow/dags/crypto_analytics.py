"""Hourly batch run: load official candles, repair the stream's data, then dbt and the Iceberg archive.

Freshness is checked beside dbt, not in front of it: a stalled stream should show up as a failed
task without also stopping the models that only need Coinbase's official candles.

The Python steps run the project's own venv (venv/bin/python), and Cosmos calls the project's
dbt (venv/bin/dbt), so this Airflow venv only needs Airflow and Cosmos. Cosmos renders every dbt
model as its own run task followed by its tests, so a failing test points at the model that broke.
"""

from datetime import datetime, timedelta
from pathlib import Path

from airflow.providers.standard.operators.bash import BashOperator
from airflow.sdk import DAG
from cosmos import DbtTaskGroup, ExecutionConfig, ProfileConfig, ProjectConfig, RenderConfig
from cosmos.constants import TestBehavior

REPO = Path(__file__).resolve().parents[2]
PYTHON = REPO / "venv" / "bin" / "python"
DBT = REPO / "venv" / "bin" / "dbt"
DBT_PROJECT = REPO / "analytics"

with DAG(
    dag_id="crypto_analytics",
    schedule="@hourly",
    start_date=datetime(2026, 9, 24),
    catchup=False,
    max_active_runs=1,
    default_args={"retries": 2, "retry_delay": timedelta(minutes=5)},
    tags=["analytics", "dbt"],
    doc_md=__doc__,
):
    def python_step(task_id, module, **kwargs):
        return BashOperator(task_id=task_id, bash_command=f"cd {REPO} && {PYTHON} -m {module}", **kwargs)

    backfill_candles = python_step("backfill_candles", "src.backfill candles")
    repair_trade_gaps = python_step("repair_trade_gaps", "src.backfill gaps")
    reconcile_candles = python_step("reconcile_candles", "src.backfill reconcile")
    # Runs even if a step before it failed: raw trades are dropped after 7 days, archived or not.
    # Trades repaired later still reach the lake, because a day that gained trades is rewritten.
    archive_trades = python_step("archive_trades", "src.lake archive", trigger_rule="all_done")
    verify_archive = python_step("verify_archive", "src.lake verify")
    check_freshness = BashOperator(
        task_id="check_source_freshness",
        bash_command=f"cd {DBT_PROJECT} && {DBT} source freshness --profiles-dir .",
    )
    dbt = DbtTaskGroup(
        group_id="dbt",
        project_config=ProjectConfig(DBT_PROJECT),
        profile_config=ProfileConfig(
            profile_name="crypto_analytics",
            target_name="dev",
            profiles_yml_filepath=DBT_PROJECT / "profiles.yml",
        ),
        execution_config=ExecutionConfig(dbt_executable_path=str(DBT)),
        render_config=RenderConfig(
            test_behavior=TestBehavior.AFTER_EACH,
            should_detach_multiple_parents_tests=True,  # a test on two models waits for both
        ),
    )

    backfill_candles >> repair_trade_gaps >> reconcile_candles >> [dbt, check_freshness, archive_trades]
    archive_trades >> verify_archive
