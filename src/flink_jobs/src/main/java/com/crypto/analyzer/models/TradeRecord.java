package com.crypto.analyzer.models;

/**
 * One record from crypto-trades after parsing: either a valid trade, or the original payload and
 * the reason it was rejected. Public fields plus a no-arg constructor keep this a Flink POJO.
 */
public class TradeRecord {

    public Trade trade;   // null when the record was rejected
    public String raw;    // the payload as received; null for valid trades and Kafka tombstones
    public String error;  // null for valid trades

    public TradeRecord() {}

    public static TradeRecord valid(Trade trade) {
        TradeRecord r = new TradeRecord();
        r.trade = trade;
        return r;
    }

    public static TradeRecord rejected(String raw, String error) {
        TradeRecord r = new TradeRecord();
        r.raw = raw;
        r.error = error;
        return r;
    }

    /** Event time, or Long.MIN_VALUE for a rejected record so that it can never advance the watermark. */
    public long eventTimeMillis() {
        return trade == null ? Long.MIN_VALUE : trade.getEventTimeMillis();
    }
}
