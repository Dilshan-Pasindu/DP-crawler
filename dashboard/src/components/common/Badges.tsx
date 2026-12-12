import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  HelpCircle,
  Info,
  Loader2,
  Lock,
  Monitor,
  ShieldAlert,
  Slash,
  Terminal,
  Globe,
  Cpu,
  UserCog,
} from "lucide-react";
import type { CapabilityState, CrawlSessionState, FindingSeverity, PlatformKind } from "@shared/types";
import { cn } from "@/utils/cn";

export function StatusBadge({ state, className }: { state: CrawlSessionState; className?: string }) {
  const map: Record<
    CrawlSessionState,
    { label: string; cls: string; icon: React.ReactNode }
  > = {
    queued: {
      label: "Queued",
      cls: "bg-status-neutral-bg text-status-neutral-fg border-status-neutral-border",
      icon: <CircleDashed className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    starting: {
      label: "Starting",
      cls: "bg-status-info-bg text-status-info-fg border-status-info-border",
      icon: <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />,
    },
    running: {
      label: "Running",
      cls: "bg-status-info-bg text-status-info-fg border-status-info-border",
      icon: <span className="h-2 w-2 rounded-full bg-status-info-fg animate-pulse" aria-hidden="true" />,
    },
    cancelling: {
      label: "Cancelling",
      cls: "bg-status-warning-bg text-status-warning-fg border-status-warning-border",
      icon: <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />,
    },
    cancelled: {
      label: "Cancelled",
      cls: "bg-status-neutral-bg text-status-neutral-fg border-status-neutral-border",
      icon: <Slash className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    interrupted: {
      label: "Interrupted",
      cls: "bg-status-warning-bg text-status-warning-fg border-status-warning-border",
      icon: <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    completed: {
      label: "Completed",
      cls: "bg-status-neutral-bg text-text-secondary border-transparent",
      icon: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    failed: {
      label: "Failed",
      cls: "bg-status-danger-bg text-status-danger-fg border-status-danger-border",
      icon: <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
  };

  const item = map[state];
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap items-center gap-1.5 rounded-control px-2 py-0.5 text-xs font-medium",
        item.cls,
        className
      )}
    >
      {item.icon}
      <span>{item.label}</span>
    </span>
  );
}

export function SeverityBadge({ severity, className }: { severity: FindingSeverity; className?: string }) {
  const styles: Record<FindingSeverity, { label: string; style: React.CSSProperties; icon: React.ReactNode }> = {
    CRITICAL: {
      label: "Critical",
      style: {
        color: "var(--severity-critical-fg)",
        backgroundColor: "var(--severity-critical-bg)",
        borderColor: "var(--severity-critical-border)",
      },
      icon: <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    HIGH: {
      label: "High",
      style: {
        color: "var(--severity-high-fg)",
        backgroundColor: "var(--severity-high-bg)",
        borderColor: "var(--severity-high-border)",
      },
      icon: <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    MEDIUM: {
      label: "Medium",
      style: {
        color: "var(--severity-medium-fg)",
        backgroundColor: "var(--severity-medium-bg)",
        borderColor: "var(--severity-medium-border)",
      },
      icon: <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    LOW: {
      label: "Low",
      style: {
        color: "var(--severity-low-fg)",
        backgroundColor: "var(--severity-low-bg)",
        borderColor: "var(--severity-low-border)",
      },
      icon: <Info className="h-3.5 w-3.5" aria-hidden="true" />,
    },
    INFO: {
      label: "Info",
      style: {
        color: "var(--severity-info-fg)",
        backgroundColor: "var(--severity-info-bg)",
        borderColor: "var(--severity-info-border)",
      },
      icon: <Info className="h-3.5 w-3.5" aria-hidden="true" />,
    },
  };

  const entry = styles[severity];
  return (
    <span
      style={entry.style}
      className={cn(
        "inline-flex items-center gap-1 rounded-control border px-2 py-0.5 text-xs font-medium",
        className
      )}
    >
      {entry.icon}
      <span>{entry.label}</span>
    </span>
  );
}

export function CapabilityBadge({
  state,
  reason,
  className,
}: {
  state: CapabilityState;
  reason?: string | null;
  className?: string;
}) {
  const config: Record<CapabilityState, { label: string; cls: string; icon: React.ReactNode }> = {
    supported: {
      label: "Supported",
      cls: "bg-status-success-bg text-status-success-fg border-status-success-border",
      icon: <CheckCircle2 className="h-3 w-3" aria-hidden="true" />,
    },
    not_verified: {
      label: "Not verified",
      cls: "bg-status-warning-bg text-status-warning-fg border-status-warning-border",
      icon: <HelpCircle className="h-3 w-3" aria-hidden="true" />,
    },
    unsupported: {
      label: "Unsupported",
      cls: "bg-status-neutral-bg text-status-neutral-fg border-status-neutral-border",
      icon: <Slash className="h-3 w-3" aria-hidden="true" />,
    },
  };

  const c = config[state];
  return (
    <span
      title={reason ?? c.label}
      className={cn(
        "inline-flex items-center gap-1 rounded-control border px-1.5 py-0.5 text-[11px] font-medium",
        c.cls,
        className
      )}
    >
      {c.icon}
      <span>{c.label}</span>
    </span>
  );
}

export function PlatformChip({ platform, className }: { platform: PlatformKind; className?: string }) {
  const icons: Record<PlatformKind, React.ReactNode> = {
    web: <Globe className="h-3.5 w-3.5" aria-hidden="true" />,
    electron: <Cpu className="h-3.5 w-3.5" aria-hidden="true" />,
    tauri: <Monitor className="h-3.5 w-3.5" aria-hidden="true" />,
    windows: <Monitor className="h-3.5 w-3.5" aria-hidden="true" />,
    macos: <Terminal className="h-3.5 w-3.5" aria-hidden="true" />,
    java: <Terminal className="h-3.5 w-3.5" aria-hidden="true" />,
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-control border border-border bg-surface-raised px-2 py-0.5 text-xs font-medium text-text-secondary",
        className
      )}
    >
      {icons[platform]}
      <span className="capitalize">{platform}</span>
    </span>
  );
}

export function ConfidenceMeter({ level }: { level: "HIGH" | "MEDIUM" | "LOW" }) {
  const bars = level === "HIGH" ? 3 : level === "MEDIUM" ? 2 : 1;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary" title={`Confidence: ${level}`}>
      <span className="inline-flex items-end gap-0.5" aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <span
            key={i}
            className={cn(
              "w-1 rounded-sm",
              i === 1 ? "h-2" : i === 2 ? "h-2.5" : "h-3",
              i <= bars ? "bg-accent" : "bg-border"
            )}
          />
        ))}
      </span>
      <span>{level}</span>
    </span>
  );
}

export function RedactedValue({ label = "Redacted" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-control border border-status-warning-border bg-status-warning-bg px-1.5 py-0.5 font-mono text-[11px] text-status-warning-fg">
      <Lock className="h-3 w-3" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function ObservedBadge({ kind }: { kind: "observed" | "inferred" }) {
  return kind === "observed" ? (
    <span className="inline-flex items-center gap-1 rounded-control border border-status-success-border bg-status-success-bg px-1.5 py-0.5 text-[11px] font-medium text-status-success-fg">
      Observed
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-control border border-dashed border-status-info-border bg-status-info-bg px-1.5 py-0.5 text-[11px] font-medium text-status-info-fg">
      Inferred
    </span>
  );
}

export function HumanInputBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-control border border-status-info-border bg-status-info-bg px-1.5 py-0.5 text-[11px] font-medium text-status-info-fg",
        className
      )}
    >
      <UserCog className="h-3 w-3" aria-hidden="true" />
      <span>Human Input</span>
    </span>
  );
}
