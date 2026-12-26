package com.crypto.analyzer.functions;

import com.crypto.analyzer.models.Trade;
import com.crypto.analyzer.models.TradeRecord;
import org.apache.flink.configuration.Configuration;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.ProcessFunction;
import org.apache.flink.util.Collector;
import org.apache.flink.util.OutputTag;

/** Passes valid trades on and sends rejected records to the {@link #DEAD_LETTERS} side output. */
public class DeadLetterRouter extends ProcessFunction<TradeRecord, Trade> {

    private static final long serialVersionUID = 1L;

    public static final OutputTag<TradeRecord> DEAD_LETTERS = new OutputTag<TradeRecord>("dead-letters") {};

    private transient Counter deadLetters;

    @Override
    public void open(Configuration parameters) {
        deadLetters = getRuntimeContext().getMetricGroup().counter("deadLetters");
    }

    @Override
    public void processElement(TradeRecord r, Context ctx, Collector<Trade> out) {
        if (r.trade != null) {
            out.collect(r.trade);
        } else {
            deadLetters.inc();
            ctx.output(DEAD_LETTERS, r);
        }
    }
}
