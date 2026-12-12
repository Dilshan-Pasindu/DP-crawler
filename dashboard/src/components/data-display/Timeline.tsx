import { useMemo } from "react";
import { cn } from "@/utils/cn";
import type { DashboardEventEnvelope } from "@shared/types";

interface TimelineProps {
  events: DashboardEventEnvelope[];
  className?: string;
  onEventClick?: (event: DashboardEventEnvelope) => void;
  highlightedSeq?: number;
}

export function Timeline({ events, className, onEventClick, highlightedSeq }: TimelineProps) {
  const grouped = useMemo(() => {
    const groups: Record<string, DashboardEventEnvelope[]> = {};
    for (const evt of events) {
      const date = new Date(evt.timestamp).toLocaleDateString();
      if (!groups[date]) groups[date] = [];
      groups[date].push(evt);
    }
    return groups;
  }, [events]);

  const dates = Object.keys(grouped).sort((a, b) => new Date(b).getTime() - new Date(a).getTime());

  if (events.length === 0) {
    return <div className={cn("py-8 text-center text-text-muted", className)}>No events to display</div>;
  }

  return (
    <div className={cn("space-y-4", className)}>
      {dates.map((date) => (
        <div key={date} className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="flex-1 h-px bg-border" />
            <span className="px-2 text-[10px] font-medium text-text-muted uppercase">{date}</span>
            <div className="flex-1 h-px bg-border" />
          </div>
          <div className="space-y-1.5 pl-4 border-l border-border-subtle">
            {grouped[date].map((evt) => (
              <button
                key={evt.eventId}
                type="button"
                onClick={() => onEventClick?.(evt)}
                className={cn(
                  "w-full flex items-center gap-2 rounded-control px-2 py-1.5 text-[11px] transition-colors",
                  "hover:bg-surface-raised",
                  highlightedSeq === evt.seq && "bg-accent/10 border border-accent/30",
                )}
              >
                <span className="flex-shrink-0 w-8 text-right tabular-nums text-text-muted">
                  {new Date(evt.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </span>
                <span
                  className={cn(
                    "flex-shrink-0 w-5 h-5 rounded-full",
                    evt.level === "error" && "bg-status-danger-fg",
                    evt.level === "warn" && "bg-status-warning-fg",
                    evt.level === "info" && "bg-status-info-fg",
                    evt.level === "debug" && "bg-text-muted",
                  )}
                  title={evt.level}
                />
                <span className="truncate text-text-primary">{evt.message}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}