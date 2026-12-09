import { useUiStore } from "@/stores/ui-store";
import { useEffect, useRef, useCallback } from "react";
import type { DashboardEventEnvelope } from "@shared/types";

interface UseCrawlEventsOptions {
  onInputRequested?: (event: DashboardEventEnvelope) => void;
  onInputResponded?: (event: DashboardEventEnvelope) => void;
  onInputSkipped?: (event: DashboardEventEnvelope) => void;
  onInputTimeout?: (event: DashboardEventEnvelope) => void;
  onCrawlProgress?: (event: DashboardEventEnvelope) => void;
  onFindingDetected?: (event: DashboardEventEnvelope) => void;
  onScreenshotCaptured?: (event: DashboardEventEnvelope) => void;
  sessionId?: string;
}

/**
 * Hook to subscribe to crawl events for a specific session or globally.
 * Uses the existing useDashboardEvent hook for WebSocket connection.
 */
export function useCrawlEvents(options: UseCrawlEventsOptions = {}) {
  const {
    onInputRequested,
    onInputResponded,
    onInputSkipped,
    onInputTimeout,
    onCrawlProgress,
    onFindingDetected,
    onScreenshotCaptured,
    sessionId,
  } = options;

  // Use refs to avoid re-subscribing when callbacks change
  const handlersRef = useRef(options);
  handlersRef.current = options;

  // Filter events by session if specified
  const handleEvent = useCallback(
    (event: DashboardEventEnvelope) => {
      if (sessionId && event.sessionId !== sessionId) return;

      switch (event.type) {
        case "input.requested":
          handlersRef.current.onInputRequested?.(event);
          break;
        case "input.responded":
          handlersRef.current.onInputResponded?.(event);
          break;
        case "input.skipped":
          handlersRef.current.onInputSkipped?.(event);
          break;
        case "input.timeout":
          handlersRef.current.onInputTimeout?.(event);
          break;
        case "crawl.progress":
          handlersRef.current.onCrawlProgress?.(event);
          break;
        case "finding.detected":
          handlersRef.current.onFindingDetected?.(event);
          break;
        case "screenshot.captured":
          handlersRef.current.onScreenshotCaptured?.(event);
          break;
      }
    },
    [sessionId]
  );

  // Subscribe to events using the base hook
  useDashboardEvent(handleEvent, sessionId);
}

/**
 * Base hook for subscribing to dashboard events via WebSocket.
 * Returns a subscribe function that can be used to listen for specific events.
 */
export function useDashboardEvent(
  onEvent: (event: DashboardEventEnvelope) => void,
  sessionId?: string
) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;
  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const route = sessionId ? `/ws/crawls/${encodeURIComponent(sessionId)}` : "/ws/events";
      socket = new WebSocket(`${proto}//${window.location.host}${route}`);
      socket.onopen = () => {
        attempt = 0;
        if (!sessionId && !disposed) useUiStore.getState().setGlobalWsStatus("connected");
      };
      socket.onmessage = (message) => {
        if (disposed) return;
        try {
          const event = JSON.parse(message.data as string);
          if (event && "eventId" in event) handlerRef.current(event);
        } catch { /* Ignore malformed frames. */ }
      };
      socket.onclose = () => {
        if (!disposed) {
          if (!sessionId) useUiStore.getState().setGlobalWsStatus("reconnecting");
          timer = setTimeout(connect, Math.min(15000, 500 * 2 ** attempt++));
        }
      };
      socket.onerror = () => socket?.close();
    };
    connect();
    return () => {
      disposed = true;
      if (!sessionId) useUiStore.getState().setGlobalWsStatus("disconnected");
      clearTimeout(timer);
      socket?.close();
    };
  }, [sessionId]);
}
