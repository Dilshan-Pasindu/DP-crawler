import { PageHeader } from "@/components/common/PageHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertCircle, ArrowDown, FileText, Globe, Monitor, Pause, Play, Square, Wifi, WifiOff, Film, Clock, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { PlatformChip, SeverityBadge, StatusBadge } from "@/components/common/Badges";
import {
  CopyButton,
  EmptyState,
  ErrorState,
  MetricTile,
  RelativeTime,
  SkeletonCard,
  UnsupportedState,
} from "@/components/common/States";
import { ConfirmDialog } from "@/components/dialogs/ConfirmDialog";
import { dashboardApi } from "@/services/api/client";
import { connectCrawlSocket } from "@/services/websocket/crawl-ws";
import { useUiStore } from "@/stores/ui-store";
import type { InputRequest } from "@/components/ui/InputRequestModal";
import { formatDurationMs } from "@/utils/format";
import type { DashboardEventEnvelope } from "@shared/types";
import { Timeline, Filmstrip } from "@/components/data-display";
import { BehaviorGraphMap } from "./BehaviorGraphMap";

const EMPTY_EVENTS: DashboardEventEnvelope[] = [];

export function LiveMonitorPage() {
  const { sessionId = "" } = useParams();
  const qc = useQueryClient();
  const openDetails = useUiStore((s) => s.openDetails);
  const wsStatus = useUiStore((s) => s.wsStatus);
  const setWsStatus = useUiStore((s) => s.setWsStatus);
  const liveEvents = useUiStore((s) => s.liveEventsBySession[sessionId] ?? EMPTY_EVENTS);
  const appendLiveEvents = useUiStore((s) => s.appendLiveEvents);
  const inputRequests = useUiStore((s) => s.inputRequests) as InputRequest[];
  const addInputRequest = useUiStore((s) => s.addInputRequest);
  const updateInputRequest = useUiStore((s) => s.updateInputRequest);
  const setActiveInputRequestId = useUiStore((s) => s.setActiveInputRequestId);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [logSearch, setLogSearch] = useState("");
  const [logLevel, setLogLevel] = useState("all");
  const [autoScroll, setAutoScroll] = useState(true);
  const [nowMs, setNowMs] = useState(Date.now());
  const [filmstripIndex, setFilmstripIndex] = useState<number | undefined>(undefined);
  const [timelineHighlightedSeq, setTimelineHighlightedSeq] = useState<number | undefined>(undefined);
  const [liveFrame, setLiveFrame] = useState<{ data: string; mimeType: string; url: string } | null>(null);
  const logParentRef = useRef<HTMLDivElement>(null);

  const sessionQ = useQuery({
    queryKey: ["crawl", sessionId],
    queryFn: () => dashboardApi.getCrawl(sessionId),
    refetchInterval: (q) => {
      const state = q.state.data?.state;
      return state && ["queued", "starting", "running", "cancelling"].includes(state) ? 2000 : false;
    },
  });

  const evidenceQ = useQuery({
    queryKey: ["crawl-evidence", sessionId],
    queryFn: () => dashboardApi.listSessionEvidence(sessionId),
    refetchInterval: 4000,
  });

  const findingsQ = useQuery({
    queryKey: ["crawl-findings", sessionId],
    queryFn: () => dashboardApi.listFindings({ sessionId }),
    refetchInterval: 4000,
  });

  const reportsQ = useQuery({
    queryKey: ["reports"],
    queryFn: dashboardApi.listReports,
    refetchInterval: 10000,
  });

  const networkQ = useQuery({
    queryKey: ["crawl-network", sessionId],
    queryFn: () => dashboardApi.listSessionNetwork(sessionId),
    refetchInterval: 4000,
  });

  const graphQ = useQuery({
    queryKey: ["crawl-graph", sessionId],
    queryFn: () => dashboardApi.getCrawlGraph(sessionId),
    refetchInterval: 4000,
  });

  const inputRequestsQ = useQuery({
    queryKey: ["crawl-input-requests", sessionId],
    queryFn: () => dashboardApi.listInputRequests(sessionId),
    refetchInterval: (q) => {
      const state = sessionQ.data?.state;
      return state && ["queued", "starting", "running", "cancelling"].includes(state) ? 2000 : false;
    },
  });

  useEffect(() => {
    const items = inputRequestsQ.data?.items;
    if (!items) return;
    for (const req of items) {
      addInputRequest(req as InputRequest);
    }
  }, [inputRequestsQ.data, addInputRequest]);

  // Initial persisted event catch-up + WebSocket live stream
  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    void dashboardApi.getCrawlEvents(sessionId, 0).then((res) => {
      if (active && res.events.length > 0) {
        appendLiveEvents(sessionId, res.events);
      }
    }).catch(() => { /* WebSocket reconnect also replays persisted events. */ });

    const disconnect = connectCrawlSocket({
      sessionId,
      getLastSeq: () => {
        const current = useUiStore.getState().liveEventsBySession[sessionId] ?? [];
        return current.length > 0 ? current[current.length - 1]!.seq : 0;
      },
      onEvents: (evts) => {
        const frameEvts = evts.filter((e) => e.type === "browser.frame");
        if (frameEvts.length > 0) {
          const lastFrame = frameEvts[frameEvts.length - 1]!;
          const p = lastFrame.payload as { data?: string; mimeType?: string; url?: string };
          if (typeof p.data === "string") {
            setLiveFrame({
              data: p.data,
              mimeType: p.mimeType ?? "image/jpeg",
              url: p.url ?? "",
            });
          }
        }
        const persistentEvts = evts.filter((e) => e.type !== "browser.frame");
        if (persistentEvts.length > 0) {
          appendLiveEvents(sessionId, persistentEvts);
        }
        if (persistentEvts.some((e) => e.type === "screenshot.captured")) {
          void qc.invalidateQueries({ queryKey: ["crawl-evidence", sessionId] });
          void qc.invalidateQueries({ queryKey: ["crawl", sessionId] });
        }
        if (persistentEvts.some((e) => e.type === "graph.updated")) {
          void qc.invalidateQueries({ queryKey: ["crawl-graph", sessionId] });
        }
        if (persistentEvts.some((e) => e.type === "interaction.completed" || e.type === "page.discovered")) {
          void qc.invalidateQueries({ queryKey: ["crawl", sessionId] });
        }
        if (persistentEvts.some((e) => e.type === "crawl.completed" || e.type === "crawl.failed" || e.type === "crawl.cancelled")) {
          void qc.invalidateQueries({ queryKey: ["crawl", sessionId] });
          void qc.invalidateQueries({ queryKey: ["crawl-evidence", sessionId] });
          void qc.invalidateQueries({ queryKey: ["crawl-findings", sessionId] });
          void qc.invalidateQueries({ queryKey: ["crawl-network", sessionId] });
          void qc.invalidateQueries({ queryKey: ["crawl-graph", sessionId] });
        }
      },
      onStatusChange: setWsStatus,
    });

    return () => {
      active = false;
      disconnect();
    };
  }, [sessionId, appendLiveEvents, qc, setWsStatus]);

  // Live elapsed timer
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const cancelMut = useMutation({
    mutationFn: () => dashboardApi.cancelCrawl(sessionId),
    onSuccess: () => {
      toast.info("Cancellation requested");
      void qc.invalidateQueries({ queryKey: ["crawl", sessionId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Cancel failed"),
  });

  const skipInputMut = useMutation({
    mutationFn: (requestId: string) => dashboardApi.skipInputRequest(sessionId, requestId),
    onSuccess: (_res, requestId) => {
      updateInputRequest(requestId, { status: "skipped", respondedAt: new Date().toISOString() });
      toast.info("Skipped input request");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to skip request"),
  });

  const filteredLogs = useMemo(() => {
    return liveEvents.filter((evt) => {
      if (logLevel !== "all" && evt.level !== logLevel) return false;
      if (logSearch.trim() && !evt.message.toLowerCase().includes(logSearch.toLowerCase())) return false;
      return true;
    });
  }, [liveEvents, logLevel, logSearch]);

  const rowVirtualizer = useVirtualizer({
    count: filteredLogs.length,
    getScrollElement: () => logParentRef.current,
    estimateSize: () => 34,
    overscan: 12,
  });

  useEffect(() => {
    if (autoScroll && filteredLogs.length > 0) {
      rowVirtualizer.scrollToIndex(filteredLogs.length - 1);
    }
  }, [filteredLogs.length, autoScroll]);

  if (sessionQ.isLoading) return <div className="space-y-4">
    <PageHeader title="Live Monitor" description="Loading crawl session and live evidence." />
    <SkeletonCard lines={5} />
  </div>;
  if (sessionQ.isError || !sessionQ.data) {
    return <div className="space-y-4">
      <PageHeader title="Live Monitor" description="Crawl session status and captured evidence." />
      <ErrorState title="Crawl session unavailable" message={sessionQ.error?.message ?? "Session not found"} onRetry={() => void sessionQ.refetch()} />
      <Link to="/crawls" className="inline-flex text-sm font-medium text-accent hover:underline">Back to Crawl History</Link>
    </div>;
  }

  const session = sessionQ.data;
  const isActive = ["queued", "starting", "running", "cancelling"].includes(session.state);
  const elapsedMs =
    session.durationMs !== undefined
      ? session.durationMs
      : session.startedAt
        ? Math.max(0, nowMs - Date.parse(session.startedAt))
        : 0;

  const screenshots = (evidenceQ.data?.items ?? []).filter((e) => e.type === "screenshot");
  const latestShotId = session.latestScreenshotId ?? screenshots[screenshots.length - 1]?.evidenceId;
  const findings = findingsQ.data?.items ?? [];
  const reports = (reportsQ.data?.items ?? []).filter((report) => report.sessionId === sessionId);
  const networkReqs = networkQ.data?.items ?? [];
  const sessionInputRequests = inputRequests.filter((r) => r.sessionId === sessionId);
  const pendingInputRequests = sessionInputRequests.filter((r) => r.status === "pending");

  return (
    <div className="space-y-4">
      <PageHeader title="Live Monitor" description={`${session.projectName} · ${session.targetEntryPoint}`} />
      {/* Sticky Header */}
      <div className="sticky top-0 z-20 shadow-1 flex flex-wrap items-center justify-between gap-3 rounded-card border border-border-subtle bg-surface p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-text-primary">{session.projectName}</h2>
            <StatusBadge state={session.state} />
            <PlatformChip platform={session.platform} />
            <span className="inline-flex items-center gap-1 font-mono text-xs text-text-muted">
              {session.id}
              <CopyButton value={session.id} />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-text-secondary">
            <span className="font-mono">{session.targetEntryPoint}</span>
            <span role="timer" className="tabular-nums">Elapsed: {formatDurationMs(elapsedMs)}</span>
            <span className="inline-flex items-center gap-1">
              {wsStatus === "connected" ? (
                <Wifi className="h-3.5 w-3.5 text-status-success-fg" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-status-warning-fg" />
              )}
              <span className="capitalize">{wsStatus}</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled
            title="Pause/Resume is unsupported by the underlying sequential crawl engine."
            className="inline-flex cursor-not-allowed items-center gap-1 rounded-control border border-border bg-surface-raised px-2.5 py-1.5 text-text-muted opacity-50"
          >
            <Pause className="h-3.5 w-3.5" />
            Pause (Unsupported)
          </button>
          {isActive ? (
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="inline-flex items-center gap-1 rounded-control bg-[var(--action-danger)] px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-[var(--action-danger-hover)]"
            >
              <Square className="h-3.5 w-3.5" />
              Cancel
            </button>
          ) : (
            <Link
              to={`/reports?sessionId=${encodeURIComponent(sessionId)}`}
              className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
            >
              <FileText className="h-3.5 w-3.5" />
              Reports
            </Link>
          )}
        </div>
      </div>

      {/* Disconnect Banner */}
      {isActive && wsStatus !== "connected" ? (
        <div className="rounded-control border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg">
          Connection lost. The crawl continues on the server. Reconnecting…
        </div>
      ) : null}

      {/* Failure Banner */}
      {(session.state === "failed" || session.state === "interrupted") && session.failureReason ? (
        <div className={`flex items-start gap-2 rounded-card border p-3 text-xs ${session.state === "interrupted" ? "border-status-warning-border bg-status-warning-bg text-status-warning-fg" : "border-status-danger-border bg-status-danger-bg text-status-danger-fg"}`}>
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-semibold">{session.state === "interrupted" ? "Crawl interrupted" : "Crawl failed"}: {session.failureReason}</div>
            {session.lastSuccessfulStep ? (
              <div className="mt-0.5 text-text-primary">Last successful step: {session.lastSuccessfulStep}</div>
            ) : null}
          </div>
        </div>
      ) : null}

      {liveEvents.some(event => event.type === "network.failure" && event.payload.blockedBySafetyGuard === true) ? (
        <div role="status" className="rounded-card border border-status-warning-border bg-status-warning-bg p-3 text-sm">
          <p className="font-semibold text-text-primary">A request was blocked by crawl safety policy</p>
          <p className="mt-1 break-words text-text-secondary">{[...liveEvents].reverse().find(event => event.type === "network.failure" && event.payload.blockedBySafetyGuard === true)?.message}</p>
          <p className="mt-1 text-xs text-text-secondary">Submitting credentials does not grant HTTP permission. Review the configured endpoint exceptions and environment verification before starting another crawl.</p>
        </div>
      ) : null}

      {/* Pending Human Input Action Banner */}
      {pendingInputRequests.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-status-warning-border bg-status-warning-bg p-3 text-xs">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-status-warning-fg" />
            <div>
              <div className="font-semibold text-text-primary">
                Human Input Required ({pendingInputRequests.length} pending)
              </div>
              <div className="text-text-secondary">
                {pendingInputRequests[0]!.prompt}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveInputRequestId(pendingInputRequests[0]!.requestId)}
              className="rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
            >
              Provide Input Now
            </button>
            {pendingInputRequests[0]!.allowSkip ? (
              <button
                type="button"
                onClick={() => skipInputMut.mutate(pendingInputRequests[0]!.requestId)}
                disabled={skipInputMut.isPending}
                className="rounded-control border border-border bg-surface px-3 py-1.5 font-medium text-text-secondary hover:text-text-primary"
              >
                Skip
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <MetricTile label="Pages" value={session.kpis.pagesDiscovered} />
        <MetricTile label="Elements" value={session.kpis.elementsInspected} />
        <MetricTile label="Actions" value={session.kpis.actionsExecuted} />
        <MetricTile label="Screenshots" value={session.kpis.screenshotsCaptured} />
        <MetricTile
          label="Findings"
          value={session.kpis.findingsCount}
          tone={session.kpis.findingsCount > 0 ? "danger" : "neutral"}
        />
        <MetricTile label="Network Reqs" value={session.kpis.networkRequests} />
        <MetricTile label="Failed Reqs" value={session.kpis.failedRequests} tone={session.kpis.failedRequests > 0 ? "warning" : "neutral"} />
      </div>

      {/* Main Split: Tabs + Persistent "Now" Card */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]">
        <Tabs.Root defaultValue="live-browser" className="min-w-0 space-y-3">
          <Tabs.List className="flex flex-wrap gap-1 border-b border-border-subtle">
            {[
              ["live-browser", "Live Browser"],
              ["logs", `Logs (${liveEvents.length})`],
              ["timeline", `Timeline (${liveEvents.length})`],
              ["filmstrip", `Filmstrip (${screenshots.length})`],
              ["screenshots", `Screenshots (${screenshots.length})`],
              ["findings", `Findings (${findings.length})`],
              ["reports", `Reports (${reports.length})`],
              ["network", `Network (${networkReqs.length})`],
              ["input-requests", `Input Requests (${pendingInputRequests.length})`],
              ["map", "Map"],
            ].map(([val, label]) => (
              <Tabs.Trigger
                key={val}
                value={val}
                className="border-b-2 border-transparent px-3 py-2 text-xs font-medium text-text-secondary data-[state=active]:border-accent data-[state=active]:text-text-primary flex items-center gap-1.5"
              >
                {val === "live-browser" && <Monitor className="h-3.5 w-3.5" />}
                {val === "timeline" && <Clock className="h-3.5 w-3.5" />}
                {val === "filmstrip" && <Film className="h-3.5 w-3.5" />}
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          <Tabs.Content value="live-browser" className="space-y-3">
            <div className="overflow-hidden rounded-card border border-border-subtle bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-sunken px-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" />
                  <span className="truncate font-mono text-text-primary">
                    {liveFrame?.url || session.currentUrl || session.targetEntryPoint}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-control bg-surface-raised px-2 py-0.5 text-[11px] text-text-secondary">
                  {isActive ? (
                    <>
                      <span className="h-1.5 w-1.5 rounded-full bg-status-success-fg animate-pulse" />
                      <span>{session.currentStep ?? "Running"}</span>
                    </>
                  ) : (
                    <span>{session.state}</span>
                  )}
                </span>
              </div>
              <div className="screenshot-checkerboard relative aspect-video w-full bg-sunken flex items-center justify-center overflow-hidden">
                {liveFrame ? (
                  <img
                    src={`data:${liveFrame.mimeType};base64,${liveFrame.data}`}
                    alt="Live browser viewport"
                    className="h-full w-full object-contain"
                  />
                ) : latestShotId ? (
                  <img
                    src={`/api/evidence/${encodeURIComponent(latestShotId)}/content`}
                    alt="Latest captured screenshot"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="p-8 text-center text-xs text-text-muted">
                    {isActive
                      ? "Connecting to browser viewport stream..."
                      : "No live frames captured for this session."}
                  </div>
                )}
              </div>
            </div>
          </Tabs.Content>

          <Tabs.Content value="logs" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <input
                  data-page-search
                  aria-label="Filter crawl logs"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter logs..."
                  className="rounded-control border border-border bg-surface px-2.5 py-1 text-text-primary"
                />
                <select
                  aria-label="Filter logs by level"
                  value={logLevel}
                  onChange={(e) => setLogLevel(e.target.value)}
                  className="rounded-control border border-border bg-surface px-2 py-1 text-text-primary"
                >
                  <option value="all">All levels</option>
                  <option value="info">Info</option>
                  <option value="warn">Warn</option>
                  <option value="error">Error</option>
                  <option value="debug">Debug</option>
                </select>
              </div>
              {!autoScroll ? (
                <button
                  type="button"
                  onClick={() => setAutoScroll(true)}
                  className="inline-flex items-center gap-1 rounded-control bg-accent px-2.5 py-1 text-[var(--on-accent)]"
                >
                  <ArrowDown className="h-3 w-3" />
                  Jump to latest
                </button>
              ) : null}
            </div>

            <div
              ref={logParentRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                if (!atBottom && autoScroll) setAutoScroll(false);
              }}
              className="h-96 overflow-y-auto rounded-card border border-border-subtle bg-sunken p-2 font-mono text-[11px]"
            >
              {filteredLogs.length === 0 ? (
                <div className="py-12 text-center text-text-muted">Waiting for crawl events...</div>
              ) : (
                <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: "relative" }}>
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const evt = filteredLogs[vRow.index]!;
                    return (
                      <div
                        key={evt.eventId}
                        onClick={() => openDetails({ kind: "event", id: evt.eventId, payload: evt })}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`,
                        }}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 hover:bg-surface-raised"
                      >
                        <span className="text-text-muted tabular-nums">#{evt.seq}</span>
                        <span
                          className={
                            evt.level === "error"
                              ? "text-status-danger-fg"
                              : evt.level === "warn"
                                ? "text-status-warning-fg"
                                : "text-status-info-fg"
                          }
                        >
                          [{evt.level}]
                        </span>
                        <span className="truncate text-text-primary">{evt.message}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Tabs.Content>

          <Tabs.Content value="timeline" className="space-y-2">
            <Timeline
              events={filteredLogs}
              highlightedSeq={timelineHighlightedSeq}
              onEventClick={(evt) => setTimelineHighlightedSeq(evt.seq)}
            />
          </Tabs.Content>

          <Tabs.Content value="filmstrip" className="space-y-2">
            <Filmstrip
              screenshots={screenshots}
              currentIndex={filmstripIndex}
              onIndexChange={setFilmstripIndex}
            />
          </Tabs.Content>

          <Tabs.Content value="screenshots">
            {screenshots.length === 0 ? (
              <EmptyState title="No screenshots captured yet" description="Captured screenshots will appear here automatically." />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                {screenshots.map((s) => (
                  <div
                    key={s.evidenceId}
                    onClick={() => openDetails({ kind: "evidence", id: s.evidenceId, payload: s })}
                    className="cursor-pointer overflow-hidden rounded-card border border-border-subtle bg-surface"
                  >
                    <div className="screenshot-checkerboard aspect-video overflow-hidden">
                      <img
                        src={`/api/evidence/${encodeURIComponent(s.evidenceId)}/content`}
                        alt={s.title}
                        loading="lazy"
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <div className="p-2 text-[11px] text-text-secondary">
                      <div className="truncate font-medium text-text-primary">{s.title}</div>
                      <RelativeTime iso={s.timestamp} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Tabs.Content>

          <Tabs.Content value="findings">
            <div className="mb-3 flex justify-end">
              <Link to={`/findings?sessionId=${encodeURIComponent(sessionId)}`} className="text-xs font-medium text-accent hover:underline">Open all findings for this crawl →</Link>
            </div>
            {findings.length === 0 ? (
              <EmptyState title="No findings detected" description="Findings discovered by Level 1 rules appear here." />
            ) : (
              <div className="space-y-2">
                {findings.map((f) => (
                  <div
                    key={f.id}
                    onClick={() => openDetails({ kind: "finding", id: f.id, payload: f })}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded-card border border-border-subtle bg-surface p-3 text-xs hover:bg-surface-raised"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <SeverityBadge severity={f.severity} />
                      <span className="truncate font-medium text-text-primary">{f.title}</span>
                    </div>
                    <span className="text-[11px] text-text-muted">{f.triageStatus}</span>
                  </div>
                ))}
              </div>
            )}
          </Tabs.Content>

          <Tabs.Content value="reports" className="space-y-3">
            <div className="flex justify-end">
              <Link to={`/reports?sessionId=${encodeURIComponent(sessionId)}`} className="text-xs font-medium text-accent hover:underline">View or generate reports for this crawl →</Link>
            </div>
            {reportsQ.isError ? (
              <ErrorState message={reportsQ.error.message} onRetry={() => reportsQ.refetch()} />
            ) : reportsQ.isLoading ? (
              <SkeletonCard lines={3} />
            ) : reports.length === 0 ? (
              <EmptyState title="No reports for this crawl" description="Generate a report after the crawl finishes." />
            ) : reports.map((report) => (
              <div key={report.id} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border-subtle bg-surface p-3 text-xs">
                <div>
                  <div className="font-medium text-text-primary">{report.title}</div>
                  <div className="mt-1 font-mono text-text-muted">{report.format.toUpperCase()} · {report.reportType} · {report.status}</div>
                </div>
                {report.status === "ready" ? <a href={`/api/reports/${encodeURIComponent(report.id)}/download`} className="rounded-control border border-border px-2.5 py-1.5 text-text-secondary hover:bg-surface-raised">Download</a> : null}
              </div>
            ))}
          </Tabs.Content>

          <Tabs.Content value="network">
            {networkReqs.length === 0 ? (
              <EmptyState title="No network requests recorded" description="Network requests appear here for supported adapters." />
            ) : (
              <div className="space-y-1.5 text-xs">
                {networkReqs.map((r) => (
                  <div
                    key={r.requestId}
                    onClick={() => openDetails({ kind: "network", id: r.requestId, payload: r })}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-control border border-border-subtle bg-surface px-3 py-2 hover:bg-surface-raised"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-text-primary">{r.method}</span>
                      <span className="truncate font-mono text-text-secondary">{r.url}</span>
                    </div>
                    <span className={r.failed ? "text-status-danger-fg tabular-nums" : "text-status-success-fg tabular-nums"}>
                      {r.status ?? (r.failed ? "FAILED" : "—")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Tabs.Content>

          <Tabs.Content value="map">
            <BehaviorGraphMap
              graph={graphQ.data}
              onSelectNode={(node) => openDetails({ kind: "event", id: node.id, payload: node })}
            />
          </Tabs.Content>

          <Tabs.Content value="input-requests">
            {sessionInputRequests.length === 0 ? (
              <EmptyState
                title="No input requests"
                description="Gated element input requests will appear here when the crawler encounters login forms, OTP challenges, CAPTCHAs, consent dialogs, or payment gates."
              />
            ) : (
              <div className="space-y-2">
                {sessionInputRequests.map((request) => {
                  const timeRemaining =
                    request.timeoutMs - (Date.now() - new Date(request.createdAt).getTime());
                  const isUrgent = timeRemaining > 0 && timeRemaining < 60000;
                  const isExpired = timeRemaining <= 0 && request.status === "pending";

                  return (
                    <div
                      key={request.requestId}
                      className="rounded-card border border-border-subtle bg-surface p-3 text-xs"
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor:
                              request.gateType === "login"
                                ? "var(--status-info-bg)"
                                : request.gateType === "otp"
                                ? "var(--status-info-bg)"
                                : request.gateType === "captcha"
                                ? "var(--status-warning-bg)"
                                : request.gateType === "consent"
                                ? "var(--status-success-bg)"
                                : request.gateType === "payment"
                                ? "var(--status-warning-bg)"
                                : "var(--text-muted)",
                          }}
                        >
                          <AlertTriangle className="w-4 h-4 text-text-primary" aria-hidden="true" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
                                style={{
                                  backgroundColor:
                                    request.gateType === "login"
                                      ? "var(--status-info-bg)"
                                      : request.gateType === "otp"
                                      ? "var(--status-info-bg)"
                                      : request.gateType === "captcha"
                                      ? "var(--status-warning-bg)"
                                      : request.gateType === "consent"
                                      ? "var(--status-success-bg)"
                                      : request.gateType === "payment"
                                      ? "var(--status-warning-bg)"
                                      : "var(--status-neutral-bg)",
                                  color:
                                    request.gateType === "login"
                                      ? "var(--status-info-fg)"
                                      : request.gateType === "otp"
                                      ? "var(--status-info-fg)"
                                      : request.gateType === "captcha"
                                      ? "var(--status-warning-fg)"
                                      : request.gateType === "consent"
                                      ? "var(--status-success-fg)"
                                      : request.gateType === "payment"
                                      ? "var(--status-warning-fg)"
                                      : "var(--status-neutral-fg)",
                                }}
                              >
                                {request.gateType.charAt(0).toUpperCase() + request.gateType.slice(1)}
                              </span>
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
                                style={{
                                  backgroundColor:
                                    request.status === "pending"
                                      ? "var(--status-warning-bg)"
                                      : request.status === "submitted"
                                      ? "var(--status-success-bg)"
                                      : request.status === "skipped"
                                      ? "var(--status-neutral-bg)"
                                      : request.status === "timeout"
                                      ? "var(--status-danger-bg)"
                                      : "var(--status-neutral-bg)",
                                  color:
                                    request.status === "pending"
                                      ? "var(--status-warning-fg)"
                                      : request.status === "submitted"
                                      ? "var(--status-success-fg)"
                                      : request.status === "skipped"
                                      ? "var(--status-neutral-fg)"
                                      : request.status === "timeout"
                                      ? "var(--status-danger-fg)"
                                      : "var(--status-neutral-fg)",
                                }}
                              >
                                {request.status.charAt(0).toUpperCase() + request.status.slice(1)}
                              </span>
                            </div>
                            {request.status === "pending" && (
                              <span
                                className="text-xs font-mono font-medium px-1.5 py-0.5 rounded shrink-0"
                                style={{
                                  backgroundColor: isUrgent
                                    ? "var(--status-danger-bg)"
                                    : isExpired
                                    ? "var(--status-danger-bg)"
                                    : "var(--status-neutral-bg)",
                                  color: isUrgent
                                    ? "var(--status-danger-fg)"
                                    : isExpired
                                    ? "var(--status-danger-fg)"
                                    : "var(--text-muted)",
                                }}
                              >
                                {isExpired ? "Expired" : timeRemaining > 0 ? `${Math.floor(timeRemaining / 60000)}m ${Math.floor((timeRemaining % 60000) / 1000)}s` : "Expired"}
                              </span>
                            )}
                          </div>

                          <p className="text-sm font-medium text-text-primary mb-1 truncate">{request.prompt}</p>
                          <p className="text-xs text-text-muted font-mono truncate mb-2">
                            Element: {request.elementKey}
                          </p>

                          {request.fields.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mb-2">
                              {request.fields.slice(0, 3).map((field) => (
                                <span
                                  key={field.name}
                                  className="text-xs px-1.5 py-0.5 bg-surface-raised rounded text-text-muted"
                                >
                                  {field.label}
                                </span>
                              ))}
                              {request.fields.length > 3 && (
                                <span className="text-xs px-1.5 py-0.5 bg-surface-raised rounded text-text-muted">
                                  +{request.fields.length - 3} more
                                </span>
                              )}
                            </div>
                          )}

                          {request.status === "pending" && (
                            <div className="mt-2 flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setActiveInputRequestId(request.requestId)}
                                className="rounded-control bg-accent px-2.5 py-1 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
                              >
                                Provide Input
                              </button>
                              {request.allowSkip && (
                                <button
                                  type="button"
                                  onClick={() => skipInputMut.mutate(request.requestId)}
                                  disabled={skipInputMut.isPending}
                                  className="rounded-control border border-border bg-surface-raised px-2.5 py-1 text-xs text-text-secondary hover:text-text-primary"
                                >
                                  Skip
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Tabs.Content>
        </Tabs.Root>

        {/* Persistent "Now" Card */}
        <aside className="space-y-3 rounded-card border border-border-subtle bg-surface p-4 text-xs h-fit">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-text-primary">Now</h2>
            {isActive ? <Play className="h-3.5 w-3.5 text-status-info-fg" /> : null}
          </div>
          <div>
            <div className="text-text-muted">Current Target / URL</div>
            <div className="mt-0.5 break-all font-mono text-text-primary">
              {liveFrame?.url || session.currentUrl || session.targetEntryPoint}
            </div>
          </div>
          <div>
            <div className="text-text-muted">Current Step</div>
            <div className="mt-0.5 text-text-secondary">{session.currentStep ?? session.state}</div>
          </div>
          {liveFrame ? (
            <div className="screenshot-checkerboard overflow-hidden rounded-control border border-border-subtle">
              <img
                src={`data:${liveFrame.mimeType};base64,${liveFrame.data}`}
                alt="Live browser viewport"
                className="aspect-video w-full object-contain"
              />
            </div>
          ) : latestShotId ? (
            <div className="screenshot-checkerboard overflow-hidden rounded-control border border-border-subtle">
              <img
                src={`/api/evidence/${encodeURIComponent(latestShotId)}/content`}
                alt="Latest captured screenshot"
                className="aspect-video w-full object-contain"
              />
            </div>
          ) : (
            <div className="rounded-control border border-border-subtle bg-sunken p-6 text-center text-text-muted">
              No screenshot yet
            </div>
          )}
        </aside>
      </div>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel Running Crawl"
        description="Abort the active crawl loop? Captured evidence and partial findings up to this point will be saved."
        confirmLabel="Cancel Crawl"
        destructive
        loading={cancelMut.isPending}
        onConfirm={async () => {
          await cancelMut.mutateAsync();
        }}
      />
    </div>
  );
}
