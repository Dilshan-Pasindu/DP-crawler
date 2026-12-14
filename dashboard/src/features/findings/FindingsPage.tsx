import { PageHeader } from "@/components/common/PageHeader";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, ShieldAlert, LayoutDashboard, Table } from "lucide-react";
import { toast } from "sonner";
import { ConfidenceMeter, HumanInputBadge, ObservedBadge, PlatformChip, SeverityBadge } from "@/components/common/Badges";
import { EmptyState, ErrorState, NotVerifiedState, RelativeTime, SkeletonCard } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { FindingsKanban } from "@/components/data-display/FindingsKanban";
import { dashboardApi } from "@/services/api/client";
import type { DashboardFindingRecord, FindingSeverity, FindingTriageStatus } from "@shared/types";

const SEVERITIES: FindingSeverity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"];

export function FindingsPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [severityFilter, setSeverityFilter] = useState(searchParams.get("severity") ?? "all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"table" | "kanban">("table");
  const projectId = searchParams.get("projectId") ?? "";
  const sessionId = searchParams.get("sessionId");
  const selectedId = searchParams.get("detailId") ?? "";
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls() });
  const sessions = crawlsQ.data?.items ?? [];
  const projects = [...new Map(sessions.map((session) => [session.projectId, session.projectName])).entries()];
  const scopedSessions = projectId ? sessions.filter((session) => session.projectId === projectId) : sessions;
  const selectedSession = sessions.find((session) => session.id === sessionId);

  const updateScope = (nextProjectId: string, nextSessionId: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (nextProjectId) next.set("projectId", nextProjectId);
      else next.delete("projectId");
      if (nextSessionId) next.set("sessionId", nextSessionId);
      else next.delete("sessionId");
      next.delete("detailId");
      next.delete("detailKind");
      return next;
    });
  };

  const selectFinding = (id: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("detailKind", "finding");
      next.set("detailId", id);
      return next;
    });
  };

  const findingsQ = useQuery({
    queryKey: ["findings", projectId, sessionId],
    queryFn: () => dashboardApi.listFindings(sessionId ? { sessionId } : projectId ? { projectId } : undefined),
  });

  const triageMut = useMutation({
    mutationFn: ({ id, triageStatus }: { id: string; triageStatus: FindingTriageStatus }) =>
      dashboardApi.patchFindingStatus(id, triageStatus),
    onSuccess: () => {
      toast.success("Finding status updated");
      void qc.invalidateQueries({ queryKey: ["findings"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update status"),
  });

  const allFindings = findingsQ.data?.items ?? [];

  const counts = useMemo(() => {
    const map: Record<FindingSeverity, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 };
    for (const f of allFindings) map[f.severity] = (map[f.severity] ?? 0) + 1;
    return map;
  }, [allFindings]);

  const filtered = useMemo(() => {
    return allFindings.filter((f) => {
      if (severityFilter !== "all" && f.severity !== severityFilter) return false;
      if (statusFilter !== "all" && f.triageStatus !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (!f.title.toLowerCase().includes(q) && !f.summary.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [allFindings, severityFilter, statusFilter, search]);

  const selectedFinding: DashboardFindingRecord | undefined =
    filtered.find((f) => f.id === selectedId) ?? filtered[0];

  if (findingsQ.isLoading) return <SkeletonCard lines={5} />;
  if (findingsQ.isError) return <ErrorState message={findingsQ.error.message} onRetry={() => findingsQ.refetch()} />;

  return (
    <div className="space-y-5">
      <PageHeader title={<> Findings </>} description={<> Triage evidence-backed diagnostic findings with explicit Observed vs. Inferred attribution. </>} />

      <div className="flex flex-wrap items-center gap-2 rounded-card border border-border-subtle bg-surface p-3 text-xs">
        <label htmlFor="findings-project" className="font-medium text-text-secondary">Project</label>
        <select id="findings-project" value={projectId} onChange={(event) => updateScope(event.target.value, "")}
          className="min-w-36 rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary">
          <option value="">All projects</option>
          {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <label htmlFor="findings-crawl" className="font-medium text-text-secondary">Crawl</label>
        <select id="findings-crawl" value={sessionId ?? ""}
          onChange={(event) => updateScope(event.target.value ? sessions.find((session) => session.id === event.target.value)?.projectId ?? projectId : projectId, event.target.value)}
          className="min-w-48 max-w-full rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary">
          <option value="">All crawls</option>
          {scopedSessions.map((session) => <option key={session.id} value={session.id}>{session.projectName} · {new Date(session.createdAt).toLocaleString()} · {session.id.slice(0, 12)}</option>)}
        </select>
        {selectedSession ? <Link to={`/crawls/${encodeURIComponent(selectedSession.id)}`} className="text-accent hover:underline">View crawl →</Link> : null}
        {crawlsQ.isError ? <span className="text-status-warning-fg">Crawl filters unavailable.</span> : null}
      </div>

      {/* Clickable Severity Summary Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSeverityFilter("all")}
          className={`rounded-control border px-2.5 py-1 text-xs font-medium ${
            severityFilter === "all" ? "border-accent bg-surface-raised text-text-primary" : "border-border-subtle bg-surface text-text-secondary"
          }`}
        >
          All ({allFindings.length})
        </button>
        {SEVERITIES.map((sev) => (
          <button
            key={sev}
            type="button"
            onClick={() => setSeverityFilter(sev === severityFilter ? "all" : sev)}
            className={`inline-flex items-center gap-1.5 rounded-control border px-2 py-1 text-xs ${
              severityFilter === sev ? "border-accent bg-surface-raised" : "border-border-subtle bg-surface"
            }`}
          >
            <SeverityBadge severity={sev} />
            <span className="tabular-nums text-text-secondary">{counts[sev]}</span>
          </button>
        ))}
      </div>

      {/* View Mode Toggle */}
      <div className="flex items-center gap-2 text-xs">
        <span className="text-text-muted">View:</span>
        <div className="inline-flex rounded-control border border-border bg-surface p-0.5">
          <button
            type="button"
            aria-label="Table view" onClick={() => setViewMode("table")}
            className={`rounded-control px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "table" ? "bg-surface-raised text-text-primary" : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <Table className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Kanban view" onClick={() => setViewMode("kanban")}
            className={`rounded-control px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "kanban" ? "bg-surface-raised text-text-primary" : "text-text-secondary hover:text-text-primary"
            }`}
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-text-muted" />
          <input
            data-page-search
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search findings..."
            className="rounded-control border border-border bg-surface py-1.5 pl-8 pr-3 text-text-primary"
          />
        </div>
        <select
          aria-label="Filter by triage status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-control border border-border bg-surface px-2.5 py-1.5 text-text-primary"
        >
          <option value="all">All statuses</option>
          <option value="open">Open</option>
          <option value="acknowledged">Acknowledged</option>
          <option value="resolved">Resolved</option>
          <option value="false_positive">False positive</option>
          <option value="wont_fix">Won't fix</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert className="h-5 w-5" />}
          title="No findings match"
          description="Either no issues were detected or your current filters exclude all findings."
          action={
            severityFilter !== "all" || statusFilter !== "all" || search ? (
              <button
                type="button"
                onClick={() => {
                  setSeverityFilter("all");
                  setStatusFilter("all");
                  setSearch("");
                }}
                className="rounded-control border border-border bg-surface-raised px-3 py-1.5 text-xs font-medium"
              >
                Clear filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          {viewMode === "table" ? (
            <DataTable
              data={filtered}
              onRowClick={(r) => selectFinding(r.id)}
              columns={[
                { accessorKey: "severity", header: "Severity", cell: ({ row }) => <SeverityBadge severity={row.original.severity} /> },
                { accessorKey: "title", header: "Finding", cell: ({ row }) => <span className="font-medium text-text-primary">{row.original.title}</span> },
                { id: "crawl", header: "Crawl", cell: ({ row }) => {
                  const session = sessions.find((item) => item.id === row.original.sessionId);
                  return <span className="text-text-secondary">{session ? `${session.projectName} · ${session.id.slice(0, 12)}` : row.original.sessionId.slice(0, 12)}</span>;
                } },
                { accessorKey: "platform", header: "Platform", cell: ({ row }) => <PlatformChip platform={row.original.platform} /> },
                { accessorKey: "triageStatus", header: "Status", cell: ({ row }) => <span className="capitalize">{row.original.triageStatus.replace("_", " ")}</span> },
                { accessorKey: "detectedAt", header: "Detected", cell: ({ row }) => <RelativeTime iso={row.original.detectedAt} /> },
              ]}
            />
          ) : (
            <FindingsKanban
              findings={filtered}
              onFindingSelect={(f) => selectFinding(f.id)}
              onTriageChange={(id, status) => triageMut.mutate({ id, triageStatus: status })}
              selectedFinding={selectedFinding}
            />
          )}

          {selectedFinding ? (
            <div className="space-y-4 rounded-card border border-border-subtle bg-surface p-5 text-xs">
              <div className="space-y-2 border-b border-border-subtle pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={selectedFinding.severity} />
                  <span className="inline-flex items-center gap-1 text-xs text-text-muted">Attribution <ConfidenceMeter level={selectedFinding.confidence} /></span>
                  <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] text-text-secondary">{selectedFinding.failureClass} · {selectedFinding.certainty}</span>
                  <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] text-text-secondary">{selectedFinding.findingStatus}</span>
                  <span className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[11px]">
                    {selectedFinding.analysisLevel}
                  </span>
                  {selectedFinding.detectionMethod?.includes("human") && <HumanInputBadge />}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="min-w-0 text-sm font-semibold text-text-primary">{selectedFinding.title}</h2>
                  <select
                    aria-label="Update finding triage status"
                    value={selectedFinding.triageStatus}
                    onChange={(e) =>
                      triageMut.mutate({
                        id: selectedFinding.id,
                        triageStatus: e.target.value as FindingTriageStatus,
                      })
                    }
                    className="rounded-control border border-border bg-sunken px-2 py-1 text-xs text-text-primary"
                  >
                    <option value="open">Open</option>
                    <option value="acknowledged">Acknowledged</option>
                    <option value="resolved">Resolved</option>
                    <option value="false_positive">False positive</option>
                    <option value="wont_fix">Won't fix</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="font-semibold text-text-primary">Summary</div>
                <p className="mt-1 whitespace-pre-wrap text-text-secondary">{selectedFinding.summary}</p>
                <p className="mt-1 text-xs text-text-muted">{selectedFinding.confirmed ? "Reproduced in a confirmation attempt" : "No independent confirmation recorded"} · {selectedFinding.impact}</p>
              </div>

              <div>
                <div className="font-semibold text-text-primary">Detection Method</div>
                <p className="mt-1 text-text-secondary">{selectedFinding.detectionMethod}</p>
              </div>

              <div>
                <div className="font-semibold text-text-primary">Observed Facts</div>
                <ul className="mt-1.5 space-y-1.5">
                  {selectedFinding.observedFacts.map((fact, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <ObservedBadge kind="observed" />
                      <span className="text-text-secondary">{fact}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <div className="font-semibold text-text-primary">Inferred Attribution</div>
                <div className="mt-1.5 space-y-2">
                  {selectedFinding.inferredNotes.map((note, idx) => (
                    <div
                      key={idx}
                      className="rounded-control border border-dashed border-status-info-border bg-status-info-bg p-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <ObservedBadge kind="inferred" />
                        <span className="font-medium text-text-primary">{note.certainty}: {note.statement}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-text-secondary">Basis: {note.basis}</p>
                    </div>
                  ))}
                  {selectedFinding.inferredNotes.length === 0 ? <p className="text-text-muted">No root cause explanation recorded.</p> : null}
                </div>
              </div>

              <div>
                <div className="font-semibold text-text-primary">Evidence references</div>
                {selectedFinding.evidenceRefs.length > 0 ? (
                  <ul className="mt-1.5 space-y-1 text-xs font-mono text-text-secondary">
                    {selectedFinding.evidenceRefs.map((ref) => <li key={ref} className="break-all">{ref}</li>)}
                  </ul>
                ) : <p className="mt-1 text-text-muted">No direct evidence reference recorded for this finding.</p>}
              </div>

              {selectedFinding.level2?.advisory ? (
                <section className="space-y-2 rounded-card border border-border-default bg-surface-raised p-3" aria-label="Level 2 advisory analysis">
                  <h3 className="font-semibold text-text-primary">Level 2 advisory analysis</h3>
                  <p className="text-xs text-text-muted">Provider suggestions are hypotheses. Review the Level 1 evidence before acting.</p>
                  <p><strong>Possible cause:</strong> {selectedFinding.level2.advisory.rootCauseTheme}</p>
                  <p><strong>Suggested fix:</strong> {selectedFinding.level2.advisory.remediationHint}</p>
                  <p><strong>Reproduction guidance:</strong> {selectedFinding.level2.advisory.reproSummary}</p>
                  {selectedFinding.level2.advisory.supportingEvidenceRefs.length > 0 && (
                    <p className="break-all text-xs text-text-secondary">Linked evidence: {selectedFinding.level2.advisory.supportingEvidenceRefs.join(", ")}</p>
                  )}
                </section>
              ) : (
                <NotVerifiedState
                  title="Level 2 advisory analysis"
                  reason={selectedFinding.level2?.message ?? "Level 2 was not enabled for this run."}
                />
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
