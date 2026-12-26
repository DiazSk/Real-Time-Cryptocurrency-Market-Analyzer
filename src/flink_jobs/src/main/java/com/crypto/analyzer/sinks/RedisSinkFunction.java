package com.crypto.analyzer.sinks;

import com.crypto.analyzer.models.Candle;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import org.apache.flink.configuration.Configuration;
import org.apache.flink.streaming.api.functions.sink.RichSinkFunction;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.JedisPool;
import redis.clients.jedis.JedisPoolConfig;
import redis.clients.jedis.exceptions.JedisException;

/**
 * Writes the latest 1-minute candle per symbol to Redis ({@code crypto:{SYMBOL}:latest}, with a TTL)
 * and publishes it on the {@code crypto:updates} channel that drives WebSocket pushes.
 *
 * <p>At-least-once: a replay after a restart overwrites the same key and may re-publish, which
 * clients tolerate by keying on windowStart.
 *
 * <p>Redis is a cache in front of TimescaleDB, so nothing here may fail the job: connections are
 * opened on first use, and an outage costs cache misses, never candles.
 */
public class RedisSinkFunction extends RichSinkFunction<Candle> {

    private static final long serialVersionUID = 1L;
    private static final Logger LOG = LoggerFactory.getLogger(RedisSinkFunction.class);
    private static final String PUBSUB_CHANNEL = "crypto:updates";
    private static final int TIMEOUT_MS = 2000;

    private final String redisHost;
    private final int redisPort;
    private final int ttlSeconds;

    private transient JedisPool jedisPool;
    private transient ObjectMapper objectMapper;

    public RedisSinkFunction(String redisHost, int redisPort, int ttlSeconds) {
        this.redisHost = redisHost;
        this.redisPort = redisPort;
        this.ttlSeconds = ttlSeconds;
    }

    @Override
    public void open(Configuration parameters) {
        JedisPoolConfig config = new JedisPoolConfig();
        config.setMaxTotal(1);  // invoke() is single-threaded per subtask
        config.setTestOnBorrow(true);  // replaces a connection broken by a Redis restart
        jedisPool = new JedisPool(config, redisHost, redisPort, TIMEOUT_MS);  // does not connect yet
        objectMapper = new ObjectMapper().registerModule(new JavaTimeModule());
    }

    @Override
    public void invoke(Candle candle, Context context) throws Exception {
        String json = objectMapper.writeValueAsString(candle);
        try (Jedis jedis = jedisPool.getResource()) {
            jedis.setex("crypto:" + candle.symbol + ":latest", ttlSeconds, json);
            jedis.publish(PUBSUB_CHANNEL, json);
        } catch (JedisException e) {
            LOG.warn("Redis unavailable, {} candle not cached: {}", candle.symbol, e.getMessage());
        }
    }

    @Override
    public void close() {
        if (jedisPool != null) {
            jedisPool.close();
        }
    }
}
