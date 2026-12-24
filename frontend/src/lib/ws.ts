"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WsEnvelope } from "./types";

export type SocketStatus = "LIVE" | "RECONNECTING" | "OFFLINE";

export const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8000/ws/events";

interface UseAegisSocketOptions {
  enabled?: boolean;
  onMessage?: (envelope: WsEnvelope) => void;
}

interface UseAegisSocketResult {
  status: SocketStatus;
  lastMessage: WsEnvelope | null;
  lastHeartbeatAt: string | null;
  reconnectCount: number;
  reconnectNow: () => void;
}

export function useAegisSocket(
  options: UseAegisSocketOptions = {}
): UseAegisSocketResult {
  const { enabled = true, onMessage } = options;
  const [status, setStatus] = useState<SocketStatus>("RECONNECTING");
  const [lastMessage, setLastMessage] = useState<WsEnvelope | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<string | null>(null);
  const [reconnectCount, setReconnectCount] = useState(0);

  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const unmountedRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const connect = useCallback(() => {
    if (unmountedRef.current || !enabled || typeof window === "undefined") {
      return;
    }

    clearTimer();

    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }

    try {
      const socket = new WebSocket(WS_URL);
      wsRef.current = socket;

      socket.onopen = () => {
        if (unmountedRef.current) return;
        attemptRef.current = 0;
        setStatus("LIVE");
      };

      socket.onmessage = (event) => {
        if (unmountedRef.current) return;
        try {
          const parsed = JSON.parse(String(event.data)) as WsEnvelope;
          if (!parsed || typeof parsed.type !== "string") return;
          if (parsed.type === "heartbeat") {
            setLastHeartbeatAt(parsed.timestamp || new Date().toISOString());
          }
          setLastMessage(parsed);
          onMessageRef.current?.(parsed);
        } catch {
          // ignore malformed non-JSON messages
        }
      };

      socket.onerror = () => {
        if (unmountedRef.current) return;
        setStatus((prev) => (prev === "LIVE" ? "RECONNECTING" : prev));
      };

      socket.onclose = () => {
        if (unmountedRef.current) return;
        wsRef.current = null;
        attemptRef.current += 1;
        setReconnectCount((c) => c + 1);
        const delayMs = Math.min(15000, 1200 * Math.pow(1.6, attemptRef.current - 1));
        setStatus(attemptRef.current >= 5 ? "OFFLINE" : "RECONNECTING");
        retryTimerRef.current = setTimeout(() => {
          connect();
        }, delayMs);
      };
    } catch {
      setStatus("OFFLINE");
      attemptRef.current += 1;
      retryTimerRef.current = setTimeout(() => {
        connect();
      }, 4000);
    }
  }, [clearTimer, enabled]);

  const reconnectNow = useCallback(() => {
    attemptRef.current = 0;
    setStatus("RECONNECTING");
    connect();
  }, [connect]);

  useEffect(() => {
    unmountedRef.current = false;
    if (!enabled) {
      setStatus("OFFLINE");
      return;
    }
    connect();
    return () => {
      unmountedRef.current = true;
      clearTimer();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore cleanup error
        }
        wsRef.current = null;
      }
    };
  }, [clearTimer, connect, enabled]);

  return {
    status,
    lastMessage,
    lastHeartbeatAt,
    reconnectCount,
    reconnectNow,
  };
}
