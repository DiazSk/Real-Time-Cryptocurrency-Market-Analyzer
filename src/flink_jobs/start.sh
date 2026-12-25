#!/usr/bin/env bash
# Entrypoint of both Flink containers: `start.sh jobmanager` or `start.sh taskmanager`.
#
# The JobManager runs in application mode, so the job starts with it. After a crash, a restart or a
# deploy it resumes from the newest checkpoint or savepoint on the shared volume, which keeps open
# windows, dedup state and the anomaly detector's history.
set -euo pipefail

# A new volume belongs to root, but Flink runs as uid 9999 and writes its state there.
chown flink:flink /opt/flink/data

if [[ "$1" == taskmanager ]]; then
  exec /docker-entrypoint.sh taskmanager
fi

args=(
  --job-classname com.crypto.analyzer.CryptoPriceAggregator
  # Each start gets its own id, and with it its own checkpoint directory.
  --job-id "$(tr -d - < /proc/sys/kernel/random/uuid)"
)
# `make reset-flink` touches this marker, so that anything older is ignored.
marker=/opt/flink/data/ignore-older-state
newer=()
if [[ -e $marker ]]; then newer=(-newer "$marker"); fi
latest=$(find /opt/flink/data -name _metadata ${newer[@]+"${newer[@]}"} -printf '%T@ %h\n' | sort -rn | head -1 | cut -d' ' -f2-)
if [[ -n "$latest" ]]; then
  echo "Resuming from $latest"
  # CLAIM lets Flink delete the restored files once newer checkpoints no longer need them.
  args+=(--fromSavepoint "file://$latest" -D execution.savepoint-restore-mode=CLAIM)
fi
exec /docker-entrypoint.sh standalone-job "${args[@]}"
