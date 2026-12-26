-- A candle must hold every trade raw_trades has for its minute. `python -m src.backfill reconcile` fixes
-- the ones that don't, so a failure here means that it did not run or did not work.
-- It stays clear of the 7-day retention and of anything newer than the last hourly run.
select r.crypto_id, r.bucket, r.trades, coalesce(p.trade_count, 0) as candle_trades
from (
    select crypto_id, date_trunc('minute', event_time) as bucket, count(*) as trades
    from {{ ref('stg_trades') }}
    where event_time >= date_trunc('day', now()) - interval '6 days'
      and event_time < date_trunc('minute', now()) - interval '70 minutes'
    group by 1, 2
) r
left join {{ ref('stg_pipeline_candles') }} p using (crypto_id, bucket)
where coalesce(p.trade_count, 0) < r.trades
