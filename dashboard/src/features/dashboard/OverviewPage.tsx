import { MetricCard } from "@/components/common/MetricCard";
import { RowActions } from "@/components/common/RowActions";
import { useUiStore } from "@/stores/ui-store";
import { FindingsTrend } from "@/components/data-display/FindingsTrend";
import { PageHeader } from "@/components/common/PageHeader";
import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FolderPlus,
  Play,
  ShieldAlert,
  Activity,
  Clock,
  Server,
  Bug,
  BarChart2,
  ExternalLink,
  ChevronRight,
} from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Legend,
} from "recharts";
import { PlatformChip, SeverityBadge, StatusBadge } from "@/components/common/Badges";
import { EmptyState, ErrorState, MetricTile, RelativeTime, SkeletonCard, MiddleTruncate } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { dashboardApi } from "@/services/api/client";
import { formatDurationMs } from "@/utils/format";
import type { CrawlSessionRecord } from "@shared/types";
import type { ColumnDef } from "@tanstack/react-table";
import { cn } from "@/utils/cn";

// Severity colors from design tokens (CSS variables)
const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: "var(--severity-critical-fg)",
  HIGH: "var(--severity-high-fg)",
  MEDIUM: "var(--severity-medium-fg)",
  LOW: "var(--severity-low-fg)",
  INFO: "var(--severity-info-fg)",
};

// Platform icons
const PLATFORM_ICONS: Record<string, React.ReactNode> = {
  web: <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>,
  electron: <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="3" width="20" height="14" rx="2" ry="2" /><path d="M8 21h8" /><path d="M12 17v4" /></svg>,
  tauri: <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="3" width="20" height="14" rx="2" ry="2" /><path d="M8 21h8" /><path d="M12 17v4" /></svg>,
  windows: <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="3" width="20" height="14" rx="2" ry="2" /><path d="M8 21h8" /><path d="M12 17v4" /></svg>,
  macos: <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="3" width="20" height="14" rx="2" ry="2" /><path d="M8 21h8" /><path d="M12 17v4" /></svg>,
  java: <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" /></svg>,
};

// KPI card icon mapping
const KPI_ICONS: Record<string, React.ReactNode> = {
  Projects: <FolderPlus className="h-4 w-4" />,
  "Total Sessions": <Activity className="h-4 w-4" />,
  Running: <Play className="h-4 w-4" />,
  Completed: <CheckCircle2 className="h-4 w-4" />,
  Failed: <AlertTriangle className="h-4 w-4" />,
  "Total Findings": <Bug className="h-4 w-4" />,
};

// Custom tooltip for charts
function ChartTooltip({ active, payload, label, total: suppliedTotal }: { active?: boolean; payload?: Array<{ value: number; name: string; color: string; payload: any }>; label?: string; total?: number }) {
  if (!active || !payload || !payload.length) return null;
  const total = suppliedTotal ?? payload.reduce((acc, p) => acc + p.value, 0);
  return (
    <div className="rounded-control border border-border bg-surface p-2.5 shadow-2 text-xs">
      {label && <p className="mb-1 font-medium">{label}</p>}
      {payload.map((entry, index) => (
        <div key={index} className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="font-medium text-text-primary">{entry.name}</span>
          <span className="text-text-secondary tabular-nums">{entry.value}</span>
          <span className="text-text-muted">({((entry.value / total) * 100).toFixed(1)}%)</span>
        </div>
      ))}
    </div>
  );
}

// Mini severity bar component - uses severityCounts record from KPIs
function MiniSeverityBar({ severityCounts, total }: { severityCounts: Record<string, number>; total: number }) {
  if (total === 0) {
    return <span className="inline-flex items-center gap-1.5 text-xs text-text-muted"><span className="h-2 w-2 rounded bg-border" /> Clean</span>;
  }
  const severityOrder = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
  return (
    <span className="inline-flex items-center gap-1" title={`${total} findings`}>
      {severityOrder.map((severity) => {
        const count = severityCounts[severity] ?? 0;
        return count > 0 ? (
          <span
            key={severity}
            className="h-2 rounded-sm"
            style={{ backgroundColor: SEVERITY_COLORS[severity], width: `${Math.max(3, count / total * 48)}px` }}
            title={`${severity}: ${count}`}
          />
        ) : null;
      })}
      <span className="ml-1 text-xs font-medium tabular-nums text-text-primary">{total}</span>
    </span>
  );
}

export function OverviewPage() {
  const navigate = useNavigate();
  const wsStatus = useUiStore(s => s.globalWsStatus);
  const pendingInputs = useUiStore(s => s.inputRequests).filter(r => r.status === "pending");
  const healthQ = useQuery({ queryKey: ["health"], queryFn: dashboardApi.getHealth, refetchInterval: 10000 });

  const projectsQ = useQuery({ queryKey: ["projects"], queryFn: () => dashboardApi.listProjects() });
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls(), refetchInterval: 5000 });
  const findingsQ = useQuery({ queryKey: ["findings"], queryFn: () => dashboardApi.listFindings() });
  const capsQ = useQuery({ queryKey: ["capabilities"], queryFn: dashboardApi.getCapabilities });

  const projects = projectsQ.data?.items ?? [];
  const sessions = crawlsQ.data?.items ?? [];
  const findings = findingsQ.data?.items ?? [];
  const adapters = capsQ.data?.adapters ?? [];

  const running = sessions.filter((s) => ["queued", "starting", "running", "cancelling"].includes(s.state));
  const completed = sessions.filter((s) => s.state === "completed");
  const failed = sessions.filter((s) => s.state === "failed");
  const interrupted = sessions.filter((s) => s.state === "interrupted");
  const criticalFindings = findings.filter((f) => f.severity === "CRITICAL" && f.triageStatus === "open");

  const capCounts = useMemo(() => {
    let supported = 0;
    let notVerified = 0;
    let unsupported = 0;
    for (const a of adapters) {
      for (const c of Object.values(a.capabilities)) {
        if (c.state === "supported") supported += 1;
        else if (c.state === "not_verified") notVerified += 1;
        else unsupported += 1;
      }
    }
    return { supported, notVerified, unsupported };
  }, [adapters]);

  const severityChartData = useMemo(() => {
    const counts: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 };
    for (const f of findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
    return Object.entries(counts)
      .filter(([, v]) => v > 0)
      .map(([name, value]) => ({ name, value, color: SEVERITY_COLORS[name] }));
  }, [findings]);

  const platformChartData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) counts.set(s.platform, (counts.get(s.platform) ?? 0) + 1);
    return [...counts.entries()].map(([name, count]) => ({ name, count }));
  }, [sessions]);

  // Session outcome over time data (for future chart)
  const outcomeChartData = useMemo(() => {
    const byDate = new Map<string, { completed: number; failed: number; running: number; cancelled: number; interrupted: number }>();
    for (const s of sessions) {
      const date = new Date(s.startedAt ?? s.createdAt).toISOString().split("T")[0];
      if (!byDate.has(date)) byDate.set(date, { completed: 0, failed: 0, running: 0, cancelled: 0, interrupted: 0 });
      const state = s.state;
      const entry = byDate.get(date)!;
      if (state === "completed") entry.completed += 1;
      else if (state === "failed") entry.failed += 1;
      else if (["queued", "starting", "running", "cancelling"].includes(state)) entry.running += 1;
      else if (state === "cancelled") entry.cancelled += 1;
      else if (state === "interrupted") entry.interrupted += 1;
    }
    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([date, counts]) => ({ date, ...counts }));
  }, [sessions]);

  const columns: ColumnDef<CrawlSessionRecord>[] = [
    {
      accessorKey: "state",
      header: "Status",
      cell: ({ row }) => <StatusBadge state={row.original.state} />,
    },
    {
      accessorKey: "projectName",
      header: "Project",
      cell: ({ row }) => (
        <div className="min-w-0">
          <span className="font-medium text-text-primary block truncate">{row.original.projectName}</span>
          <div className="text-text-muted"><MiddleTruncate value={row.original.targetEntryPoint} maxLen={40} /></div>
          <span title={row.original.id} className="text-xs text-text-muted font-mono">{row.original.id.slice(0, 14)}</span>
        </div>
      ),
    },
    {
      accessorKey: "platform",
      header: "Platform",
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-1.5">
          {PLATFORM_ICONS[row.original.platform] ?? <Server className="h-3.5 w-3.5" />}
          <span className="capitalize text-xs text-text-secondary">{row.original.platform}</span>
        </span>
      ),
    },
    {
      accessorKey: "durationMs",
      header: "Duration",
      cell: ({ row }) => <span className="block text-right tabular-nums text-text-secondary font-mono">{formatDurationMs(row.original.durationMs)}</span>,
    },
    {
      id: "findings",
      header: "Findings",
      cell: ({ row }) => (
        <div className="text-right"><MiniSeverityBar severityCounts={row.original.kpis.severityCounts} total={row.original.kpis.findingsCount} /></div>
      ),
    },
    {
      accessorKey: "createdAt",
      header: "Started",
      cell: ({ row }) => (
        <time dateTime={row.original.startedAt ?? row.original.createdAt} title={new Date(row.original.startedAt ?? row.original.createdAt).toUTCString()}>
          <RelativeTime iso={row.original.startedAt ?? row.original.createdAt} />
        </time>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => <RowActions label={row.original.projectName} actions={[
        { label: "Open session", to: `/crawls/${row.original.id}` },
        { label: "Inspect findings", to: `/findings?sessionId=${row.original.id}` },
        { label: "View evidence", to: `/evidence?sessionId=${row.original.id}` },
      ]} />,
    },
  ];

  if (projectsQ.isLoading || crawlsQ.isLoading || findingsQ.isLoading || capsQ.isLoading) {
    return (
      <div className="space-y-4">
        <SkeletonCard lines={2} className="max-w-2xl" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <SkeletonCard key={i} lines={1} />
          ))}
        </div>
        <SkeletonCard lines={2} />
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
        <SkeletonCard lines={5} />
      </div>
    );
  }

  if (projectsQ.isError || crawlsQ.isError || findingsQ.isError || capsQ.isError) {
    return (
      <ErrorState
        message={(projectsQ.error ?? crawlsQ.error ?? findingsQ.error ?? capsQ.error)?.message ?? "Failed to load dashboard overview."}
        onRetry={() => {
          void projectsQ.refetch();
          void crawlsQ.refetch();
          void findingsQ.refetch();
          void capsQ.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-6 max-w-[1400px]">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <PageHeader title={<> Overview </>} description={<> Real-time operational health, adapter readiness, and recent crawl activity. </>} />
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            to="/projects"
            className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text-primary hover:bg-surface-raised"
          >
            <FolderPlus className="h-4 w-4" />
            Create Project
          </Link>
          <Link
            to="/crawls/new"
            className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
          >
            <Play className="h-4 w-4" />
            New Crawl
          </Link>
        </div>
      </div>

      {/* System Health Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border-subtle bg-surface px-4 py-2.5 text-sm">
        <div className="flex flex-wrap items-center gap-4">
          <span className={cn("inline-flex items-center gap-1.5 font-medium", healthQ.isError ? "text-status-danger-fg" : healthQ.data ? "text-status-success-fg" : "text-text-muted")}>
            <CheckCircle2 className="h-4 w-4" />
            {healthQ.isError ? "API unavailable" : healthQ.data ? "API connected" : "Checking API…"}
          </span>
          <span className="inline-flex items-center gap-1.5 text-text-secondary">
            <Activity className="h-3.5 w-3.5 text-status-info-fg" aria-hidden="true" />
            <span>WebSocket: <strong className="capitalize text-text-primary">{wsStatus}</strong></span>
          </span>
          <Link to="/settings" className="text-text-secondary hover:text-text-primary">
            <span className="font-medium">Capabilities:</span>{" "}
            <span className="text-status-success-fg">{capCounts.supported} supported</span> ·{" "}
            <span className="text-status-warning-fg">{capCounts.notVerified} not verified</span> ·{" "}
            <span className="text-text-muted">{capCounts.unsupported} unsupported</span>
          </Link>
        </div>
        {sessions[0] ? (
          <Link to={`/crawls/${sessions[0].id}`} className="inline-flex items-center gap-1 text-accent hover:underline text-sm">
            Open last session <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        ) : null}
      </div>

      {/* Attention Needed Strip */}
      {(failed.length > 0 || interrupted.length > 0 || criticalFindings.length > 0 || pendingInputs.length > 0) ? (
        <div className="rounded-card border border-status-warning-border bg-status-warning-bg p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 font-semibold text-status-warning-fg">
              <AlertTriangle className="h-5 w-5" />
              <span>Attention Needed</span>
            </div>
            <div className="flex flex-wrap gap-4 text-sm text-text-primary">
              {pendingInputs.length > 0 && <Link className="underline" to={`/crawls/${pendingInputs[0]!.sessionId}`}>{pendingInputs.length} pending input requests</Link>}
              {failed.length > 0 && (
                <Link to="/crawls?state=failed" className="inline-flex items-center gap-1 font-medium underline hover:text-accent">
                  <Bug className="h-3.5 w-3.5" />
                  {failed.length} failed session{failed.length !== 1 ? "s" : ""}
                </Link>
              )}
              {interrupted.length > 0 && (
                <Link to="/crawls?state=interrupted" className="inline-flex items-center gap-1 font-medium underline hover:text-accent">
                  {interrupted.length} interrupted session{interrupted.length !== 1 ? "s" : ""}
                </Link>
              )}
              {criticalFindings.length > 0 && (
                <Link to="/findings?severity=CRITICAL" className="inline-flex items-center gap-1 font-medium underline hover:text-accent">
                  <ShieldAlert className="h-3.5 w-3.5 text-status-danger-fg" />
                  {criticalFindings.length} open critical finding{criticalFindings.length !== 1 ? "s" : ""}
                </Link>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-card border border-border-subtle bg-surface px-4 py-2 text-sm text-text-secondary">
          <CheckCircle2 className="h-4 w-4 text-status-success-fg" />
          <span>{healthQ.isError || wsStatus !== "connected" ? "Connection needs attention — check system health above." : "All systems normal — no failed sessions, critical findings, or pending input."}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <MetricCard
          label="Projects"
          icon={KPI_ICONS["Projects"]}
          value={projects.length}
          tone="neutral"
          onClick={() => navigate("/projects")}
        />
        <MetricCard
          label="Total Sessions"
          icon={KPI_ICONS["Total Sessions"]}
          value={sessions.length}
          tone="neutral"
          onClick={() => navigate("/crawls")}
        />
        <MetricCard
          label="Running"
          icon={KPI_ICONS["Running"]}
          value={running.length}
          tone={running.length > 0 ? "info" : "neutral"}
          onClick={running.length > 0 ? () => navigate("/crawls?state=running") : undefined}
        />
        <MetricCard
          label="Completed"
          icon={KPI_ICONS["Completed"]}
          value={completed.length}
          secondary={`of ${sessions.length} sessions`}
          tone="neutral"
          onClick={() => navigate("/crawls?state=completed")}
        />
        <MetricCard
          label="Failed"
          icon={KPI_ICONS["Failed"]}
          value={failed.length}
          tone={failed.length > 0 ? "danger" : "neutral"}
          onClick={failed.length > 0 ? () => navigate("/crawls?state=failed") : undefined}
        />
        <MetricCard
          label="Total Findings"
          icon={KPI_ICONS["Total Findings"]}
          value={findings.length}
          tone={criticalFindings.length > 0 ? "danger" : "neutral"}
          onClick={() => navigate("/findings")}
        />
      </div>

      {/* First-run checklist when empty */}
      {projects.length === 0 || sessions.length === 0 ? (
        <div className="rounded-card border border-border bg-surface p-6">
          <h2 className="text-sm font-semibold text-text-primary">Get Started with DP Crawler V5</h2>
          <p className="mt-1 text-sm text-text-secondary">
            Complete these steps to run your first evidence-backed inspection:
          </p>
          <ol className="mt-4 grid gap-3 sm:grid-cols-3">
            <li className="rounded-control border border-border-subtle bg-sunken p-4 text-sm">
              <div className="flex items-center gap-2 font-semibold text-text-primary">
                <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-accent/10 text-accent text-xs font-bold">1</span>
                Create a Project {projects.length > 0 && <CheckCircle2 className="h-4 w-4 text-status-success-fg" />}
              </div>
              <p className="mt-2 text-text-secondary">Define your local web or desktop target.</p>
              <Link to="/projects" className="mt-3 inline-block text-accent hover:underline text-sm font-medium">
                Go to Projects →
              </Link>
            </li>
            <li className="rounded-control border border-border-subtle bg-sunken p-4 text-sm">
              <div className="flex items-center gap-2 font-semibold text-text-primary">
                <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-accent/10 text-accent text-xs font-bold">2</span>
                Configure & Pre-flight
              </div>
              <p className="mt-2 text-text-secondary">Set safety boundaries, depth, and capture options.</p>
              <Link to="/crawls/new" className="mt-3 inline-block text-accent hover:underline text-sm font-medium">
                Open Crawl Wizard →
              </Link>
            </li>
            <li className="rounded-control border border-border-subtle bg-sunken p-4 text-sm">
              <div className="flex items-center gap-2 font-semibold text-text-primary">
                <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-accent/10 text-accent text-xs font-bold">3</span>
                Monitor & Triage
              </div>
              <p className="mt-2 text-text-secondary">Watch live events, inspect screenshots, and export reports.</p>
            </li>
          </ol>
        </div>
      ) : (
        <>
          {/* Charts Row */}
          <div className="grid items-start gap-4 xl:grid-cols-2">
            {/* Findings by Severity Donut */}
            <div className="rounded-card border border-border-subtle bg-surface p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-text-primary">Findings by Severity</h2>
                {findings.length > 0 && (
                  <Link to="/findings" className="text-xs text-accent hover:underline inline-flex items-center gap-1">
                    View all <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </div>
              {findings.length === 0 ? (
                <div className="flex items-center justify-center h-52 text-center">
                  <p className="text-sm text-text-muted">No findings detected across sessions yet.</p>
                </div>
              ) : (
                <div className="grid items-center gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
                  <div className="relative h-40">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={severityChartData}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={50}
                          outerRadius={70}
                          paddingAngle={2}
                          labelLine={false}
                          isAnimationActive={false}
                        >
                          {severityChartData.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} role="img" aria-label={`${entry.name}: ${entry.value} findings`} onClick={() => navigate(`/findings?severity=${entry.name}`)} />
                          ))}
                        </Pie>
                        <Tooltip content={<ChartTooltip total={findings.length} />} />

                      </PieChart>
                    </ResponsiveContainer>
                    {/* Center total */}
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="text-center">
                        <div className="text-2xl font-bold tabular-nums text-text-primary">{findings.length}</div>
                        <div className="text-[11px] text-text-muted">Total</div>
                      </div>
                    </div>
                  </div>
                  {/* Accessible table alternative */}
                  <div className="mt-3 overflow-hidden" role="region" aria-label="Findings by severity breakdown">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-border-subtle">
                          <th className="text-left py-1.5 px-2 font-medium text-text-muted">Severity</th>
                          <th className="text-right py-1.5 px-2 font-medium text-text-muted">Count</th>
                          <th className="text-right py-1.5 px-2 font-medium text-text-muted">%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {severityChartData.map((entry) => (
                          <tr key={entry.name} className="border-b border-border-subtle/50 last:border-0">
                            <td className="py-1.5 px-2">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: entry.color }} />
                                <Link to={`/findings?severity=${entry.name}`} className="font-medium text-text-primary hover:underline">{entry.name}</Link>
                              </span>
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-text-primary">{entry.value}</td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-text-secondary">
                              {((entry.value / findings.length) * 100).toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Sessions by Platform - Horizontal Bars */}
            <div className="rounded-card border border-border-subtle bg-surface p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-text-primary">Sessions by Platform</h2>
                {sessions.length > 0 && (
                  <Link to="/crawls" className="text-xs text-accent hover:underline inline-flex items-center gap-1">
                    View all <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </div>
              {platformChartData.length === 0 ? (
                <div className="flex items-center justify-center h-52 text-center">
                  <p className="text-sm text-text-muted">No sessions recorded yet.</p>
                </div>
              ) : (
                <ul className="space-y-5 py-2" aria-label="Session counts by platform">
                  {platformChartData.map(platform => <li key={platform.name}>
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <PlatformChip platform={platform.name as CrawlSessionRecord["platform"]} />
                      <span className="text-sm tabular-nums">{platform.count} <span className="text-text-muted">sessions · {Math.round(platform.count / sessions.length * 100)}%</span></span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-raised" aria-hidden="true"><div className="h-full rounded-full bg-accent" style={{ width: `${platform.count / sessions.length * 100}%` }} /></div>
                  </li>)}
                </ul>

              )}
            </div>
          </div>

          {/* Additional Charts Row - Sessions over time and Findings trend */}
          {sessions.length > 0 && (
            <div className="grid items-start gap-4 xl:grid-cols-2">
              {outcomeChartData.length > 1 ? (
                <div className="rounded-card border border-border-subtle bg-surface p-4">
                  <h2 className="text-sm font-semibold text-text-primary">Sessions Over Time</h2>
                  <div className="mt-3 h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={outcomeChartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                        <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 10 }} interval="preserveStartEnd" />
                        <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 10 }} allowDecimals={false} />
                        <Tooltip content={<ChartTooltip />} />
                        <Legend layout="horizontal" align="center" verticalAlign="bottom" iconType="circle" iconSize={8} />
                        <Bar dataKey="completed" fill="var(--status-success-fg)" stackId="a" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="failed" fill="var(--status-danger-fg)" stackId="a" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="running" fill="var(--status-info-fg)" stackId="a" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="cancelled" fill="var(--status-neutral-fg)" stackId="a" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="interrupted" fill="var(--status-warning-fg)" stackId="a" radius={[2, 2, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <details className="mt-3 text-xs text-text-secondary"><summary className="cursor-pointer">View session counts</summary><div className="overflow-x-auto"><table className="mt-2 w-full text-left tabular-nums"><thead><tr>{["Date", "Completed", "Failed", "Running", "Cancelled", "Interrupted"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{outcomeChartData.map(day => <tr key={day.date}>{[day.date, day.completed, day.failed, day.running, day.cancelled, day.interrupted].map((value, index) => <td key={index} className="p-2">{value}</td>)}</tr>)}</tbody></table></div></details>
                </div>
              ) : <div className="rounded-card border border-border-subtle bg-surface p-5"><h2>Sessions over time</h2><p className="mt-2 text-sm text-text-muted">Run sessions on another day to compare recorded outcomes.</p></div>}
              <FindingsTrend findings={findings} />
            </div>
          )}

          {/* Recent Crawls Table */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-text-primary">Recent Crawls</h2>
              <Link to="/crawls" className="text-sm text-accent hover:underline inline-flex items-center gap-1">
                View all <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
            {sessions.length === 0 ? (
              <EmptyState
                title="No crawl sessions yet"
                description="Launch a crawl from the New Crawl wizard to inspect your application."
                action={
                  <Link
                    to="/crawls/new"
                    className="rounded-control bg-accent px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
                  >
                    New Crawl
                  </Link>
                }
              />
            ) : (
              <DataTable
                data={sessions.slice(0, 10)}
                columns={columns}
                ariaLabel="Recent crawl sessions"
                onRowClick={(row) => navigate(`/crawls/${row.id}`)}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

