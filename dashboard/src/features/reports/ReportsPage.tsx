import { PageHeader } from "@/components/common/PageHeader";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, Eye, FileText, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, RelativeTime, SkeletonCard } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { dashboardApi } from "@/services/api/client";
import { formatBytes } from "@/utils/format";
import type { ReportRecord } from "@shared/types";

export function ReportsPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [genOpen, setGenOpen] = useState(false);
  const [previewReport, setPreviewReport] = useState<ReportRecord | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [format, setFormat] = useState<"html" | "json" | "markdown">("html");
  const [reportType, setReportType] = useState<"summary" | "technical" | "level1">("technical");
  const projectId = searchParams.get("projectId") ?? "";
  const selectedSessionId = searchParams.get("sessionId") ?? "";

  const reportsQ = useQuery({ queryKey: ["reports"], queryFn: dashboardApi.listReports });
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls() });

  const sessions = crawlsQ.data?.items ?? [];
  const projects = [...new Map(sessions.map((session) => [session.projectId, session.projectName])).entries()];
  const scopedSessions = projectId ? sessions.filter((session) => session.projectId === projectId) : sessions;
  const selectedSession = sessions.find((session) => session.id === selectedSessionId);
  const completedSessions = sessions.filter((s) =>
    ["completed", "cancelled", "failed"].includes(s.state)
  );
  const availableSessions = completedSessions.filter((session) =>
    selectedSessionId ? session.id === selectedSessionId : !projectId || session.projectId === projectId
  );
  const updateScope = (nextProjectId: string, nextSessionId: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (nextProjectId) next.set("projectId", nextProjectId);
      else next.delete("projectId");
      if (nextSessionId) next.set("sessionId", nextSessionId);
      else next.delete("sessionId");
      return next;
    });
  };

  const genMut = useMutation({
    mutationFn: () =>
      dashboardApi.createReport({
        sessionId: sessionId || availableSessions[0]?.id || "",
        format,
        reportType,
      }),
    onSuccess: (rep) => {
      toast.success(`Report "${rep.title}" generated`);
      setGenOpen(false);
      void qc.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Report generation failed"),
  });

  if (reportsQ.isLoading) return <SkeletonCard lines={4} />;
  if (reportsQ.isError) return <ErrorState message={reportsQ.error.message} onRetry={() => reportsQ.refetch()} />;

  const reports = (reportsQ.data?.items ?? []).filter((report) =>
    selectedSessionId ? report.sessionId === selectedSessionId : !projectId || report.projectId === projectId
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> Reports </>} description={<> Generate, preview in a sandboxed iframe, and download HTML, JSON, and Markdown reports. </>} />
        <button
          type="button"
          onClick={() => { setSessionId(selectedSessionId); setGenOpen(true); }}
          disabled={availableSessions.length === 0}
          className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          Generate Report
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-card border border-border-subtle bg-surface p-3 text-xs">
        <label htmlFor="reports-project" className="font-medium text-text-secondary">Project</label>
        <select id="reports-project" value={projectId} onChange={(event) => updateScope(event.target.value, "")}
          className="min-w-36 rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary">
          <option value="">All projects</option>
          {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <label htmlFor="reports-crawl" className="font-medium text-text-secondary">Crawl</label>
        <select id="reports-crawl" value={selectedSessionId}
          onChange={(event) => updateScope(event.target.value ? sessions.find((session) => session.id === event.target.value)?.projectId ?? projectId : projectId, event.target.value)}
          className="min-w-48 max-w-full rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary">
          <option value="">All crawls</option>
          {scopedSessions.map((session) => <option key={session.id} value={session.id}>{session.projectName} · {new Date(session.createdAt).toLocaleString()} · {session.id.slice(0, 12)}</option>)}
        </select>
        {selectedSession ? <Link to={`/crawls/${encodeURIComponent(selectedSession.id)}`} className="text-accent hover:underline">View crawl →</Link> : null}
        {crawlsQ.isError ? <span className="text-status-warning-fg">Crawl filters unavailable.</span> : null}
      </div>

      {reports.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title="No generated reports yet"
          description={selectedSessionId || projectId ? "No reports match this crawl scope. Generate one from a completed crawl or change the filters." : "Generate a report from a completed crawl session."}
        />
      ) : (
        <DataTable
          data={reports}
          columns={[
            { accessorKey: "title", header: "Title", cell: ({ row }) => <span className="font-medium text-text-primary">{row.original.title}</span> },
            { id: "crawl", header: "Crawl", cell: ({ row }) => {
              const session = sessions.find((item) => item.id === row.original.sessionId);
              return <Link to={`/crawls/${encodeURIComponent(row.original.sessionId)}`} className="text-accent hover:underline"
                onClick={(event) => event.stopPropagation()}>{session ? `${session.projectName} · ${session.id.slice(0, 12)}` : row.original.sessionId.slice(0, 12)}</Link>;
            } },
            { accessorKey: "format", header: "Format", cell: ({ row }) => <span className="uppercase font-mono">{row.original.format}</span> },
            { accessorKey: "status", header: "Status", cell: ({ row }) => <span className="capitalize">{row.original.status}</span> },
            { accessorKey: "sizeBytes", header: "Size", cell: ({ row }) => formatBytes(row.original.sizeBytes) },
            { accessorKey: "createdAt", header: "Generated", cell: ({ row }) => <RelativeTime iso={row.original.createdAt} /> },
            {
              id: "actions",
              header: "",
              cell: ({ row }) => (
                <div className="flex justify-end gap-2">
                  {row.original.format === "html" && row.original.status === "ready" ? (
                    <button
                      type="button"
                      onClick={() => setPreviewReport(row.original)}
                      className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-2 py-1 text-[11px]"
                    >
                      <Eye className="h-3 w-3" />
                      Preview
                    </button>
                  ) : null}
                  {row.original.status === "ready" ? (
                    <a
                      href={`/api/reports/${encodeURIComponent(row.original.id)}/download`}
                      className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-2 py-1 text-[11px]"
                    >
                      <Download className="h-3 w-3" />
                      Download
                    </a>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      )}

      {/* Generate Report Dialog */}
      <Dialog.Root open={genOpen} onOpenChange={setGenOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold text-text-primary">Generate Report</Dialog.Title>
              <Dialog.Close className="rounded p-1 text-text-muted">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label htmlFor="report-session" className="block font-medium text-text-secondary">Session</label>
                <select
                  id="report-session"
                  value={sessionId || availableSessions[0]?.id || ""}
                  onChange={(e) => setSessionId(e.target.value)}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                >
                  {availableSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.projectName} ({s.id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="report-format" className="block font-medium text-text-secondary">Format</label>
                <select
                  id="report-format"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as any)}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                >
                  <option value="html">HTML Report</option>
                  <option value="json">JSON Report</option>
                  <option value="markdown">Markdown (bugs.md)</option>
                  <option value="pdf" disabled>
                    PDF (Unsupported in current engine)
                  </option>
                </select>
              </div>
              <div>
                <label htmlFor="report-type" className="block font-medium text-text-secondary">Report Type</label>
                <select
                  id="report-type"
                  value={reportType}
                  onChange={(e) => setReportType(e.target.value as any)}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                >
                  <option value="technical">Technical Evidence-Backed Report</option>
                  <option value="summary">Crawl Summary</option>
                  <option value="level1">Level 1 Deterministic Findings</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <Dialog.Close className="rounded-control border border-border px-3 py-1.5 text-text-secondary">
                  Cancel
                </Dialog.Close>
                <button
                  type="button"
                  disabled={genMut.isPending}
                  onClick={() => genMut.mutate()}
                  className="rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover disabled:opacity-50"
                >
                  {genMut.isPending ? "Generating..." : "Generate"}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Sandboxed HTML Preview Dialog */}
      <Dialog.Root open={Boolean(previewReport)} onOpenChange={(o) => !o && setPreviewReport(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)]" />
          <Dialog.Content className="fixed inset-6 z-50 flex flex-col rounded-dialog border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3 text-xs">
              <Dialog.Title className="font-semibold text-text-primary">
                {previewReport?.title} (Sandboxed Preview)
              </Dialog.Title>
              <Dialog.Close className="rounded p-1 text-text-muted hover:text-text-primary">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            {previewReport ? (
              <iframe
                title={previewReport.title}
                src={`/api/reports/${encodeURIComponent(previewReport.id)}/download?inline=1`}
                sandbox=""
                className="flex-1 bg-[var(--paper)]"
              />
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
