import { PageHeader } from "@/components/common/PageHeader";
import { useState } from "react";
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
  const [genOpen, setGenOpen] = useState(false);
  const [previewReport, setPreviewReport] = useState<ReportRecord | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [format, setFormat] = useState<"html" | "json" | "markdown">("html");
  const [reportType, setReportType] = useState<"summary" | "technical" | "level1">("technical");

  const reportsQ = useQuery({ queryKey: ["reports"], queryFn: dashboardApi.listReports });
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls() });

  const completedSessions = (crawlsQ.data?.items ?? []).filter((s) =>
    ["completed", "cancelled", "failed"].includes(s.state)
  );

  const genMut = useMutation({
    mutationFn: () =>
      dashboardApi.createReport({
        sessionId: sessionId || completedSessions[0]?.id || "",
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

  const reports = reportsQ.data?.items ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> Reports </>} description={<> Generate, preview in a sandboxed iframe, and download HTML, JSON, and Markdown reports. </>} />
        <button
          type="button"
          onClick={() => setGenOpen(true)}
          disabled={completedSessions.length === 0}
          className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          Generate Report
        </button>
      </div>

      {reports.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title="No generated reports yet"
          description="Generate a report from a completed crawl session."
        />
      ) : (
        <DataTable
          data={reports}
          columns={[
            { accessorKey: "title", header: "Title", cell: ({ row }) => <span className="font-medium text-text-primary">{row.original.title}</span> },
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
                <label className="block font-medium text-text-secondary">Session</label>
                <select
                  value={sessionId || completedSessions[0]?.id || ""}
                  onChange={(e) => setSessionId(e.target.value)}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                >
                  {completedSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.projectName} ({s.id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-text-secondary">Format</label>
                <select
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
                <label className="block font-medium text-text-secondary">Report Type</label>
                <select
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
