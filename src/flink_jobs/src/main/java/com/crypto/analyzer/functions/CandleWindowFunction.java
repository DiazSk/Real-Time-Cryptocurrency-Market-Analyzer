package com.crypto.analyzer.functions;

import com.crypto.analyzer.models.Candle;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.configuration.Configuration;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.windowing.ProcessWindowFunction;
import org.apache.flink.streaming.api.windowing.windows.TimeWindow;
import org.apache.flink.util.Collector;

import java.time.Instant;

/**
 * Stamps the aggregated candle with its window bounds and emits each minute at most once per symbol.
 *
 * <p>Flink does not checkpoint watermarks. After a restart a late trade therefore no longer counts as
 * late: it opens a second window for a minute that was already emitted, and that partial candle would
 * overwrite the complete one. Remembering the last emitted window prevents it. The trade itself is
 * in raw_trades, and src/backfill/reconcile.py adds it to its candle.
 */
public class CandleWindowFunction extends ProcessWindowFunction<Candle, Candle, String, TimeWindow> {

    private static final long serialVersionUID = 1L;
    private static final ValueStateDescriptor<Long> LAST_EMITTED =
            new ValueStateDescriptor<>("last-emitted-window", Types.LONG);

    private transient Counter lateTrades;

    @Override
    public void open(Configuration parameters) {
        lateTrades = getRuntimeContext().getMetricGroup().counter("lateTrades");
    }

    @Override
    public void process(String key, Context ctx, Iterable<Candle> elements, Collector<Candle> out) throws Exception {
        Candle c = elements.iterator().next();
        ValueState<Long> lastEmitted = ctx.globalState().getState(LAST_EMITTED);
        long start = ctx.window().getStart();
        if (lastEmitted.value() != null && start <= lastEmitted.value()) {
            lateTrades.inc(c.tradeCount);
            return;
        }
        lastEmitted.update(start);
        c.windowStart = Instant.ofEpochMilli(start);
        c.windowEnd = Instant.ofEpochMilli(ctx.window().getEnd());
        out.collect(c);
    }
}
