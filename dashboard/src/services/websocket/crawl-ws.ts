import type { DashboardEventEnvelope } from "@shared/types";

export interface CrawlSocketOptions {
  readonly sessionId: string;
  readonly getLastSeq: () => number;
  readonly onEvents: (events: DashboardEventEnvelope[]) => void;
  readonly onStatusChange: (status: "connected" | "reconnecting" | "disconnected") => void;
}

/**
 * Resilient WebSocket client for `/ws/crawls/:id` with exponential backoff,
 * jitter, `since=<seq>` catch-up on reconnect, and 150ms event batching.
 */
export function connectCrawlSocket(options: CrawlSocketOptions): () => void {
  let disposed = false;
  let ws: WebSocket | null = null;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let batchTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingBatch: DashboardEventEnvelope[] = [];

  const flush = () => {
    batchTimer = null;
    if (pendingBatch.length > 0) {
      const toSend = pendingBatch;
      pendingBatch = [];
      options.onEvents(toSend);
    }
  };

  const enqueue = (evt: DashboardEventEnvelope) => {
    pendingBatch.push(evt);
    if (!batchTimer) {
      batchTimer = setTimeout(flush, 150);
    }
  };

  const connect = () => {
    if (disposed) return;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const since = options.getLastSeq();
    const url = `${proto}//${window.location.host}/ws/crawls/${encodeURIComponent(options.sessionId)}?since=${since}`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      attempt = 0;
      options.onStatusChange("connected");
    };

    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data as string) as DashboardEventEnvelope | { type: "ping" };
        if (parsed && "eventId" in parsed) {
          if (parsed.type === "browser.frame") {
            options.onEvents([parsed]);
          } else {
            enqueue(parsed);
          }
        }
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (disposed) {
        options.onStatusChange("disconnected");
        return;
      }
      options.onStatusChange("reconnecting");
      const base = Math.min(15000, 500 * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * 400);
      attempt += 1;
      reconnectTimer = setTimeout(connect, base + jitter);
    };

    ws.onerror = () => {
      ws?.close();
    };
  };

  connect();

  return () => {
    disposed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (batchTimer) clearTimeout(batchTimer);
    flush();
    ws?.close();
    options.onStatusChange("disconnected");
  };
}
