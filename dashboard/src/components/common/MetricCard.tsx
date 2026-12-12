import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/utils/cn";

export interface MetricCardProps {
  label: string;
  value: string | number;
  icon?: ReactNode;
  secondary?: string;
  tone?: "neutral" | "success" | "warning" | "danger" | "info";
  onClick?: () => void;
}

export function MetricCard({ label, value, icon, secondary, tone = "neutral", onClick }: MetricCardProps) {
  const activeTone = value === 0 ? "neutral" : tone;
  const foreground = activeTone === "neutral" ? "var(--text-primary)" : `var(--status-${activeTone}-fg)`;
  const background = activeTone === "neutral" ? "var(--bg-surface-raised)" : `var(--status-${activeTone}-bg)`;
  const content = <>
    <div className="flex items-center gap-2">
      {icon && <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control" style={{ color: foreground, background }}>{icon}</span>}
      <span className="text-xs font-medium text-text-secondary">{label}</span>
    </div>
    <div className={cn("mt-3 font-semibold tabular-nums", typeof value === "string" && value.length > 12 ? "text-base" : "text-2xl")} style={{ color: foreground }}>{value}</div>
    {secondary && <p className="mt-1 text-xs text-text-muted tabular-nums">{secondary}</p>}
    {onClick && <ChevronRight aria-hidden="true" className="absolute right-3 bottom-4 h-4 w-4 text-text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />}
  </>;
  const className = cn("group relative min-w-0 rounded-card border border-border-subtle bg-surface p-4 text-left", onClick && "hover:bg-surface-raised");
  return onClick ? <button type="button" className={className} onClick={onClick}>{content}</button> : <div className={className}>{content}</div>;
}
