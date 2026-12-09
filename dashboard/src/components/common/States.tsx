import { MetricCard } from "./MetricCard";
import { useState } from "react";
import { AlertCircle, Check, Copy, HelpCircle, Info, RefreshCw, Slash } from "lucide-react";
import { cn } from "@/utils/cn";
import { formatRelativeTime, middleTruncate } from "@/utils/format";

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-border-subtle bg-surface p-10 text-center">
      <div className="mb-3 rounded-full border border-border-subtle bg-surface-raised p-3 text-text-muted">
        {icon ?? <Info className="h-5 w-5" aria-hidden="true" />}
      </div>
      <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-text-secondary">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = "Unable to load data",
  message,
  correlationId,
  onRetry,
}: {
  title?: string;
  message: string;
  correlationId?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-card border border-status-danger-border bg-status-danger-bg p-4 text-sm"
    >
      <div className="flex items-center gap-2 font-semibold text-status-danger-fg">
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
        <span>{title}</span>
      </div>
      <p className="text-xs text-text-primary">{message}</p>
      <div className="flex flex-wrap items-center gap-3">
        {correlationId ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-text-secondary">
            ID: {correlationId}
            <CopyButton value={correlationId} label="Copy correlation ID" />
          </span>
        ) : null}
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface px-2.5 py-1 text-xs font-medium text-text-primary hover:bg-surface-raised"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function UnsupportedState({ title, reason }: { title: string; reason: string }) {
  return (
    <div className="flex items-start gap-3 rounded-card border border-status-neutral-border bg-status-neutral-bg p-4">
      <Slash className="mt-0.5 h-4 w-4 shrink-0 text-status-neutral-fg" aria-hidden="true" />
      <div>
        <div className="text-sm font-medium text-text-primary">{title} — Unsupported</div>
        <p className="mt-1 text-xs text-text-secondary">{reason}</p>
      </div>
    </div>
  );
}

export function NotVerifiedState({ title, reason }: { title: string; reason: string }) {
  return (
    <div className="flex items-start gap-3 rounded-card border border-status-warning-border bg-status-warning-bg p-4">
      <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-fg" aria-hidden="true" />
      <div>
        <div className="text-sm font-medium text-status-warning-fg">{title} — Not verified</div>
        <p className="mt-1 text-xs text-text-secondary">{reason}</p>
      </div>
    </div>
  );
}

export function PartialDataBanner({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-control border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg">
      <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function SkeletonCard({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn("animate-pulse rounded-card border border-border-subtle bg-surface p-4", className)}>
      <div className="h-4 w-1/3 rounded bg-surface-raised" />
      <div className="mt-3 space-y-2">
        {Array.from({ length: lines }).map((_, idx) => (
          <div key={idx} className="h-3 rounded bg-surface-raised" style={{ width: `${90 - idx * 14}%` }} />
        ))}
      </div>
    </div>
  );
}

export function MetricTile({
  label,
  value,
  delta,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  delta?: string;
  tone?: "neutral" | "success" | "warning" | "danger" | "info";
}) {
  return <MetricCard label={label} value={value} secondary={delta} tone={tone} />;
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable in some headless contexts
    }
  };

  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={label}
      title={copied ? "Copied" : label}
      className="inline-flex h-6 w-6 items-center justify-center rounded-control text-text-muted hover:bg-surface-raised hover:text-text-primary"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-status-success-fg" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

export function MiddleTruncate({ value, maxLen = 48 }: { value: string; maxLen?: number }) {
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs" title={value}>
      <span>{middleTruncate(value, maxLen)}</span>
      <CopyButton value={value} label={`Copy ${value}`} />
    </span>
  );
}

export function RelativeTime({ iso }: { iso?: string }) {
  if (!iso) return <span className="text-text-muted">—</span>;
  return (
    <time dateTime={iso} title={new Date(iso).toUTCString()} className="text-xs text-text-secondary tabular-nums">
      {formatRelativeTime(iso)}
    </time>
  );
}
