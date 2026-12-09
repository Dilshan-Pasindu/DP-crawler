import { useMemo } from "react";
import { cn } from "@/utils/cn";
import type { NetworkRequestRecord } from "@shared/types";

interface NetworkWaterfallProps {
  requests: NetworkRequestRecord[];
  selectedRequest?: NetworkRequestRecord | null;
  onRequestClick?: (request: NetworkRequestRecord) => void;
  className?: string;
}

const RESOURCE_COLORS: Record<string, string> = {
  document: "var(--chart-1)",
  stylesheet: "var(--chart-2)",
  script: "var(--chart-3)",
  image: "var(--chart-4)",
  font: "var(--chart-5)",
  xhr: "var(--chart-6)",
  fetch: "var(--chart-6)",
  websocket: "var(--chart-7)",
  manifest: "var(--chart-8)",
  other: "var(--text-muted)",
};

export function NetworkWaterfall({
  requests,
  selectedRequest,
  onRequestClick,
  className,
}: NetworkWaterfallProps) {
  const sortedRequests = useMemo(() => {
    const valid = requests.filter((r) => r.startedAt && r.durationMs !== undefined && r.durationMs >= 0);
    return [...valid].sort((a, b) => {
      const timeA = new Date(a.startedAt!).getTime();
      const timeB = new Date(b.startedAt!).getTime();
      return timeA - timeB;
    });
  }, [requests]);

  if (sortedRequests.length === 0) {
    return (
      <div className={cn("py-8 text-center text-text-muted", className)}>
        No timing data available for waterfall view
      </div>
    );
  }

  const firstStart = new Date(sortedRequests[0].startedAt!).getTime();
  const lastEnd = Math.max(
    ...sortedRequests.map((r) => new Date(r.startedAt!).getTime() + (r.durationMs ?? 0))
  );
  const totalDuration = lastEnd - firstStart;

  const maxBarWidth = 800; // Max pixel width for longest request
  const pxPerMs = maxBarWidth / Math.max(totalDuration, 1);

  return (
    <div className={cn("space-y-2 overflow-x-auto", className)}>
      <div style={{ width: `${maxBarWidth + 200}px` }} className="flex flex-col gap-1.5">
        {sortedRequests.map((req) => {
          const startTime = new Date(req.startedAt!).getTime();
          const duration = req.durationMs ?? 0;
          const offset = (startTime - firstStart) * pxPerMs;
          const barWidth = Math.max(2, duration * pxPerMs);
          const isSelected = selectedRequest?.requestId === req.requestId;
          const color = RESOURCE_COLORS[req.resourceType] ?? RESOURCE_COLORS.other;

          return (
            <div
              key={req.requestId}
              onClick={() => onRequestClick?.(req)}
              className={cn(
                "group flex items-center gap-3 cursor-pointer rounded px-2 py-1.5 transition-colors",
                isSelected && "bg-surface-raised"
              )}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onRequestClick?.(req);
                }
              }}
            >
              <div className="flex items-center gap-2 w-48 flex-shrink-0 text-[11px]">
                <span
                  className={cn(
                    "inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-mono font-semibold",
                    req.failed ? "bg-status-danger-bg text-status-danger-fg" : "bg-status-success-bg text-status-success-fg"
                  )}
                >
                  {req.method}
                </span>
                <span className="truncate text-text-primary font-mono" title={req.url}>
                  {req.url.length > 50 ? req.url.slice(0, 47) + "..." : req.url}
                </span>
              </div>

              <div className="relative flex-1 min-w-0 h-6">
                <div
                  className="absolute inset-y-0"
                  style={{
                    left: `${offset}px`,
                    width: `${barWidth}px`,
                    backgroundColor: color,
                  }}
                >
                  <div
                    className="absolute inset-0 flex items-center justify-center px-1 text-[9px] font-mono text-[var(--on-accent)] opacity-0 group-hover:opacity-100 transition-opacity"
                    style={{ color: "var(--on-accent)", mixBlendMode: "difference" }}
                  >
                    {req.durationMs !== undefined ? `${req.durationMs}ms` : "—"}
                  </div>
                </div>

                {req.failed && (
                  <div
                    className="absolute top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-status-danger-fg"
                    style={{ left: `${offset + barWidth - 0.75}px` }}
                    title="Request failed"
                  />
                )}
              </div>

              <div className="flex items-center gap-2 w-32 flex-shrink-0 text-[11px] text-text-secondary">
                <span className="tabular-nums font-mono">{req.durationMs ?? 0}ms</span>
                {req.status && <span className="font-mono">{req.status}</span>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-4 pt-2 text-[11px] text-text-muted">
        <span>Timeline: 0ms</span>
        <div className="flex-1 h-0.5 bg-border-subtle relative">
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => (
            <span
              key={frac}
              className="absolute top-1/2 -translate-y-1/2 translate-x-[-50%] text-[9px]"
              style={{ left: `${frac * 100}%` }}
            >
              {Math.round(totalDuration * frac)}ms
            </span>
          ))}
        </div>
        <span>{Math.round(totalDuration)}ms</span>
      </div>
    </div>
  );
}