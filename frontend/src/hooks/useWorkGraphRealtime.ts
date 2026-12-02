"use client";

import { useEffect, useRef, useState } from "react";
import type { WorkGraphRealtimeEvent } from "@/lib/v2-api";

export type RealtimeStatus =
  | "connecting"
  | "ws"
  | "sse"
  | "reconnecting"
  | "offline";

export function useWorkGraphRealtime(params: {
  projectId: string;
  enabled: boolean;
  onEvent: (event: WorkGraphRealtimeEvent) => void;
}): { status: RealtimeStatus } {
  const { projectId, enabled, onEvent } = params;
  const [status, setStatus] = useState<RealtimeStatus>("connecting");
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || !projectId || typeof window === "undefined") {
      setStatus("offline");
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let sse: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const cleanup = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
        ws = null;
      }
      if (sse) {
        sse.close();
        sse = null;
      }
    };

    const startSse = () => {
      if (disposed) return;
      if (sse) {
        sse.close();
      }
      setStatus("connecting");
      const source = new EventSource(`/api/v2/events/stream?projectId=${encodeURIComponent(projectId)}`, {
        withCredentials: true,
      });
      sse = source;

      source.addEventListener("connected", () => {
        if (disposed) return;
        attempt = 0;
        setStatus("sse");
      });

      const handleEvent = (ev: MessageEvent) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(String(ev.data)) as WorkGraphRealtimeEvent;
          if (parsed && parsed.type === "workgraph.event") {
            onEventRef.current(parsed);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      const eventNames = [
        "task.moved",
        "task.section_changed",
        "task.created",
        "task.updated",
        "task.deleted",
        "task.dependency_added",
        "task.dependency_removed",
        "task.dates_shifted",
        "section.created",
        "section.updated",
        "section.moved",
      ];
      for (const name of eventNames) {
        source.addEventListener(name, handleEvent);
      }

      source.onerror = () => {
        if (disposed) return;
        setStatus("reconnecting");
      };
    };

    const startWs = () => {
      if (disposed) return;
      setStatus("connecting");

      const configuredWs = process.env.NEXT_PUBLIC_WS_URL?.trim();
      const wsBase =
        configuredWs && configuredWs.length > 0
          ? configuredWs.replace(/\/$/, "")
          : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;

      const wsUrl = `${wsBase}/api/v2/ws?projectId=${encodeURIComponent(projectId)}`;

      let opened = false;
      try {
        const socket = new WebSocket(wsUrl);
        ws = socket;

        socket.onopen = () => {
          if (disposed) return;
          opened = true;
          attempt = 0;
          setStatus("ws");
        };

        socket.onmessage = (msg) => {
          if (disposed) return;
          try {
            const parsed = JSON.parse(String(msg.data)) as
              | WorkGraphRealtimeEvent
              | { type: string; projectId?: string };
            if (parsed.type === "workgraph.event") {
              onEventRef.current(parsed as WorkGraphRealtimeEvent);
            }
          } catch {
            // Ignore malformed JSON frame
          }
        };

        socket.onclose = () => {
          if (disposed) return;
          ws = null;
          // Nếu handshake thất bại ngay lần đầu (ví dụ Next dev server không upgrade WS rewrite) -> fallback SSE tức thì
          if (!opened) {
            startSse();
            return;
          }
          setStatus("reconnecting");
          attempt += 1;
          const delayMs = Math.min(10000, 1000 * 2 ** Math.min(4, attempt));
          retryTimer = setTimeout(startWs, delayMs);
        };

        socket.onerror = () => {
          // `onclose` will fire immediately after `onerror`
        };
      } catch {
        startSse();
      }
    };

    startWs();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [projectId, enabled]);

  return { status };
}
