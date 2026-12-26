package com.crypto.analyzer;

import com.crypto.analyzer.models.Trade;
import com.crypto.analyzer.models.TradeRecord;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import java.io.File;
import java.math.BigDecimal;
import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

/** The crypto-trades message, checked from the Flink side. tests/contract/ holds the files both languages read. */
class TradeContractTest {

    private static final File DIR = new File("../../tests/contract");
    private static final ObjectMapper JSON = new ObjectMapper();

    private static TradeRecord parse(JsonNode message) throws Exception {
        return new CryptoPriceAggregator.TradeDeserializer().deserialize(JSON.writeValueAsBytes(message));
    }

    @Test
    void readsTheProducersMessageExactly() throws Exception {
        Trade t = parse(JSON.readTree(new File(DIR, "trade.json"))).trade;
        assertEquals(1098679010L, t.tradeId);
        assertEquals("BTC", t.symbol);
        assertEquals(new BigDecimal("83982.07"), t.price);
        assertEquals(new BigDecimal("0.00000011"), t.size);
        assertEquals("buy", t.side);
        assertEquals(136797320187L, t.sequence);
        assertEquals(Instant.parse("2026-09-26T04:07:20.310372Z"), t.eventTime);
        assertEquals(Instant.parse("2026-09-26T04:07:21Z"), t.ingestTime);
    }

    @Test
    void rejectsWhatTheLiteConsumerRejects() throws Exception {
        for (JsonNode override : JSON.readTree(new File(DIR, "invalid_overrides.json"))) {
            ObjectNode message = (ObjectNode) JSON.readTree(new File(DIR, "trade.json"));
            message.setAll((ObjectNode) override);
            TradeRecord r = parse(message);
            assertNull(r.trade, "should have been rejected: " + override);
            assertNotNull(r.error);
        }
    }
}
