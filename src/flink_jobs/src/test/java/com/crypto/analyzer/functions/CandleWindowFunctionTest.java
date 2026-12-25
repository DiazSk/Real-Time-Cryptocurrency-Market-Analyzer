package com.crypto.analyzer.functions;

import com.crypto.analyzer.models.Candle;
import com.crypto.analyzer.models.Trade;
import org.apache.flink.api.common.ExecutionConfig;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.runtime.checkpoint.OperatorSubtaskState;
import org.apache.flink.streaming.api.windowing.assigners.TumblingEventTimeWindows;
import org.apache.flink.streaming.api.windowing.time.Time;
import org.apache.flink.streaming.api.windowing.triggers.EventTimeTrigger;
import org.apache.flink.streaming.runtime.operators.windowing.WindowOperatorBuilder;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;

class CandleWindowFunctionTest {

    private static final long T0 = Instant.parse("2026-01-01T00:00:00Z").toEpochMilli();

    private static KeyedOneInputStreamOperatorTestHarness<String, Trade, Candle> harness() throws Exception {
        return new KeyedOneInputStreamOperatorTestHarness<>(
                new WindowOperatorBuilder<>(
                        TumblingEventTimeWindows.of(Time.minutes(1)), EventTimeTrigger.create(), new ExecutionConfig(),
                        TypeInformation.of(Trade.class), Trade::getSymbol, Types.STRING)
                        .aggregate(new CandleAggregator(), new CandleWindowFunction(),
                                TypeInformation.of(CandleAggregator.Accumulator.class)),
                Trade::getSymbol, Types.STRING);
    }

    private static void send(KeyedOneInputStreamOperatorTestHarness<String, Trade, Candle> h, long id, int second)
            throws Exception {
        Instant t = Instant.ofEpochMilli(T0 + second * 1000L);
        h.processElement(new Trade(id, "BTC", BigDecimal.TEN, BigDecimal.ONE, "buy", id, t, t), t.toEpochMilli());
    }

    private static List<String> candles(KeyedOneInputStreamOperatorTestHarness<String, Trade, Candle> h) {
        return h.extractOutputValues().stream()
                .map(c -> c.windowStart + " " + c.tradeCount).collect(Collectors.toList());
    }

    /** Watermarks aren't checkpointed, so after a restart a late trade can reopen a window that has closed. */
    @Test
    void aLateTradeAfterARestartCannotReplaceTheCompleteCandle() throws Exception {
        OperatorSubtaskState checkpoint;
        try (KeyedOneInputStreamOperatorTestHarness<String, Trade, Candle> before = harness()) {
            before.open();
            send(before, 1, 5);
            send(before, 2, 6);
            send(before, 3, 70);
            before.processWatermark(T0 + 62_000);
            assertEquals(List.of("2026-01-01T00:00:00Z 2"), candles(before));
            checkpoint = before.snapshot(1, 1);
        }
        try (KeyedOneInputStreamOperatorTestHarness<String, Trade, Candle> after = harness()) {
            after.initializeState(checkpoint);
            after.open();
            send(after, 4, 30);  // belongs to the minute that was already emitted
            send(after, 5, 80);
            after.processWatermark(T0 + 122_000);
            assertEquals(List.of("2026-01-01T00:01:00Z 2"), candles(after));
        }
    }
}
