package com.crypto.analyzer;

import com.crypto.analyzer.models.Trade;
import com.crypto.analyzer.models.TradeRecord;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * A single malformed or tombstone Kafka record must never crash the job: it must come back as a
 * rejected record that keeps its payload for the dead-letter topic, rather than throwing.
 */
class TradeDeserializerTest {

    private static final String VALID_JSON =
            "{\"trade_id\":1,\"symbol\":\"BTC\",\"price\":\"83982.07\",\"size\":\"0.5\",\"side\":\"buy\","
            + "\"sequence\":10,\"event_time\":\"2026-09-26T04:07:20.310372Z\","
            + "\"ingest_time\":\"2026-09-26T04:07:21.000000Z\"}";

    private CryptoPriceAggregator.TradeDeserializer newDeserializer() throws Exception {
        return new CryptoPriceAggregator.TradeDeserializer();
    }

    private byte[] bytes(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static void assertRejected(String raw, TradeRecord r) {
        assertNull(r.trade);
        assertEquals(raw, r.raw);
        assertNotNull(r.error);
        assertEquals(Long.MIN_VALUE, r.eventTimeMillis());  // must not advance the watermark
    }

    @Test
    void validMessageDeserializes() throws Exception {
        Trade t = newDeserializer().deserialize(bytes(VALID_JSON)).trade;
        assertEquals(1L, t.tradeId);
        assertEquals(0, new BigDecimal("83982.07").compareTo(t.price));
    }

    @Test
    void uppercaseSideIsRejected() throws Exception {
        String json = VALID_JSON.replace("\"side\":\"buy\"", "\"side\":\"SELL\"");
        assertRejected(json, newDeserializer().deserialize(bytes(json)));
    }

    @Test
    void missingSideIsRejected() throws Exception {
        String json = "{\"trade_id\":1,\"symbol\":\"BTC\",\"price\":\"83982.07\",\"size\":\"0.5\","
                + "\"sequence\":10,\"event_time\":\"2026-09-26T04:07:20.310372Z\","
                + "\"ingest_time\":\"2026-09-26T04:07:21.000000Z\"}";
        assertRejected(json, newDeserializer().deserialize(bytes(json)));
    }

    @Test
    void jsonNullLiteralIsRejected() throws Exception {
        assertRejected("null", newDeserializer().deserialize(bytes("null")));
    }

    @Test
    void tombstoneIsRejected() throws Exception {
        assertRejected(null, newDeserializer().deserialize(null));
    }

    @Test
    void malformedJsonIsRejected() throws Exception {
        assertRejected("not json", newDeserializer().deserialize(bytes("not json")));
    }
}
