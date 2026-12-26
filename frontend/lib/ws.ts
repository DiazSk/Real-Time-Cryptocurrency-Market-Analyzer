"use client";

import { useEffect, useRef, useState } from "react";
import { wsMessageSchema, type TradeFrame, type WsMessage } from "./types";

export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000";

export type WsStatus = "connecting" | "open" | "closed" | "error";

/**
 * Backend candle shape inside WS messages (matches Flink's Redis JSON dump,
 * which uses camelCase / epoch-second timestamps — different from REST).
 */
export type WsCandle = {
  symbol: string;
  windowStart: number;
  windowEnd: number;
  open: number;
  high: number;
  low: number;
  close: number;
  vwap: number;
  volume: number;
  quoteVolume: number;
  tradeCount: number;
};

type Listener = (msg: WsMessage) => void;

interface Options {
  /** Optional callback for every parsed message. */
  onMessage?: Listener;
  /** Optional callback for every trade tick (~10/s across symbols). */
  onTrade?: (trade: TradeFrame) => void;
}

const PING_INTERVAL_MS = 25_000;
const DEAD_THRESHOLD_MS = 60_000;
const RECONNECT_INITIAL_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

/**
 * Subscribes to ws://API/ws/prices/<symbol>. Handles:
 *   - Exponential backoff reconnect (1s → 30s)
 *   - Ping every 25s; reconnect if no frame seen in 60s
 *   - Zod-validated discriminated-union messages
 *
 * Returns the latest message, the most recent candle data per symbol,
 * the connection status, and lets the caller subscribe to a stream.
 */
export function useCryptoSocket(symbol: string, opts: Options = {}) {
  const [status, setStatus] = useState<WsStatus>("connecting");
  const [latestBySymbol, setLatestBySymbol] = useState<Record<string, WsCandle>>({});

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Set on every connect(); no render-time Date.now() (react-hooks/purity).
  const lastFrameAtRef = useRef(0);
  const onMessageRef = useRef(opts.onMessage);
  const onTradeRef = useRef(opts.onTrade);

  // Keep the latest listeners without re-opening the socket on identity churn.
  useEffect(() => {
    onMessageRef.current = opts.onMessage;
    onTradeRef.current = opts.onTrade;
  }, [opts.onMessage, opts.onTrade]);

  useEffect(() => {
    let cancelled = false;

    function clearTimers() {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (pingTimerRef.current) clearInterval(pingTimerRef.current);
      reconnectTimerRef.current = null;
      pingTimerRef.current = null;
    }

    function scheduleReconnect() {
      if (cancelled) return;
      const attempt = reconnectAttemptsRef.current++;
      const delay = Math.min(
        RECONNECT_INITIAL_MS * 2 ** attempt,
        RECONNECT_MAX_MS,
      );
      reconnectTimerRef.current = setTimeout(connect, delay);
    }

    function connect() {
      if (cancelled) return;
      clearTimers();
      setStatus("connecting");

      const url = `${WS_BASE}/ws/prices/${symbol}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;
      lastFrameAtRef.current = Date.now();

      ws.onopen = () => {
        if (cancelled) return;
        reconnectAttemptsRef.current = 0;
        setStatus("open");

        pingTimerRef.current = setInterval(() => {
          if (Date.now() - lastFrameAtRef.current > DEAD_THRESHOLD_MS) {
            // No frames for too long — force a reconnect.
            ws.close();
            return;
          }
          try {
            ws.send(JSON.stringify({ type: "ping" }));
          } catch {
            ws.close();
          }
        }, PING_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        lastFrameAtRef.current = Date.now();

        let parsed: WsMessage;
        try {
          parsed = wsMessageSchema.parse(JSON.parse(event.data));
        } catch {
          return; // Drop frames that don't match the protocol.
        }

        onMessageRef.current?.(parsed);

        if (parsed.type === "trade") {
          onTradeRef.current?.(parsed);
          return;
        }

        if (parsed.type === "initial_data" || parsed.type === "price_update") {
          const candle = parsed.data as WsCandle;
          if (candle && typeof candle.close === "number") {
            setLatestBySymbol((prev) => ({ ...prev, [candle.symbol]: candle }));
          }
        }
      };

      ws.onerror = () => {
        if (cancelled) return;
        setStatus("error");
      };

      ws.onclose = () => {
        if (cancelled) return;
        setStatus("closed");
        clearTimers();
        scheduleReconnect();
      };
    }

    connect();

    return () => {
      cancelled = true;
      clearTimers();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [symbol]);

  return { status, latestBySymbol };
}

export type LivePoint = { time: number; value: number };

/** Trade points kept per symbol for the live line (60 s window on screen). */
const MAX_POINTS = 500;
/** A busy second holds dozens of trades. React hears about them this often; `onTrade` hears each one. */
const FLUSH_MS = 250;

/**
 * useCryptoSocket plus the per-symbol state both live surfaces need: last trade
 * price and a rolling buffer of trade points for every symbol on the stream, so
 * switching symbols shows a line immediately instead of starting empty.
 */
export function useLiveTrades(symbol: string, onTrade?: (trade: TradeFrame) => void) {
  const [series, setSeries] = useState<Record<string, LivePoint[]>>({});
  const waiting = useRef<Record<string, LivePoint[]>>({});

  useEffect(() => {
    const id = setInterval(() => {
      const batch = Object.entries(waiting.current);
      if (!batch.length) return;
      waiting.current = {};
      setSeries((prev) => {
        const next = { ...prev };
        for (const [s, pts] of batch) next[s] = [...(prev[s] ?? []), ...pts].slice(-MAX_POINTS);
        return next;
      });
    }, FLUSH_MS);
    return () => clearInterval(id);
  }, []);

  const socket = useCryptoSocket(symbol, {
    onTrade: (t) => {
      onTrade?.(t);
      (waiting.current[t.symbol] ??= []).push({ time: t.time, value: t.price });
    },
  });

  return { ...socket, series };
}

/**
 * The latest value, handed over at most every `ms`. In a rush there are dozens of
 * trades a second; digits that never stop rolling can't be read.
 */
export function useSettled<T>(value: T, ms = 1500) {
  const [shown, setShown] = useState(value);
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  useEffect(() => {
    const id = setInterval(() => setShown(latest.current), ms);
    return () => clearInterval(id);
  }, [ms]);
  return shown;
}

/** Wall-clock seconds, re-rendering every `ms`. For "updated 2 s ago" lines. */
export function useNowSeconds(ms = 1000) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
