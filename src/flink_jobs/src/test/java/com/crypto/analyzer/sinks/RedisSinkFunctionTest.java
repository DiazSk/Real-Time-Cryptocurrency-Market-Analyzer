package com.crypto.analyzer.sinks;

import com.crypto.analyzer.models.Candle;
import org.apache.flink.configuration.Configuration;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;

/** Redis is a cache: a job that starts or recovers while it is down must still run. */
class RedisSinkFunctionTest {

    @Test
    void unreachableRedisNeitherBlocksStartupNorFailsACandle() {
        RedisSinkFunction sink = new RedisSinkFunction("127.0.0.1", 1, 300);  // nothing listens on port 1
        Candle c = new Candle();
        c.symbol = "BTC";
        assertDoesNotThrow(() -> sink.open(new Configuration()));
        assertDoesNotThrow(() -> sink.invoke(c, null));
        assertDoesNotThrow(sink::close);
    }
}
