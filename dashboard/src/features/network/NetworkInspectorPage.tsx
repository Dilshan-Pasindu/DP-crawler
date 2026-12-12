import { PageHeader } from "@/components/common/PageHeader";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Network, Search, BarChart2, List, CheckCircle2, AlertCircle } from "lucide-react";
import { RedactedValue } from "@/components/common/Badges";
import { EmptyState, ErrorState, MetricTile, SkeletonCard, UnsupportedState } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { NetworkWaterfall } from "@/components/data-display";
import { dashboardApi } from "@/services/api/client";
import { useUiStore } from "@/stores/ui-store";
import { formatBytes, formatDurationMs, middleTruncate } from "@/utils/format";
import type { NetworkRequestRecord } from "@shared/types";

export function NetworkInspectorPage() {
  const openDetails = useUiStore((s) => s.openDetails);
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls() });
  const sessions = crawlsQ.data?.items ?? [];
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [failedOnly, setFailedOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"table" | "waterfall">("table");
  const [selectedRequest, setSelectedRequest] = useState<NetworkRequestRecord | null>(null);

  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0]!.id);
    }
  }, [selectedSessionId, sessions]);

  const selectedSession = sessions.find((s) => s.id === selectedSessionId);
  const networkUnsupported =
    selectedSession && !["web", "electron"].includes(selectedSession.platform);

  const netQ = useQuery({
    queryKey: ["network", selectedSessionId],
    queryFn: () => dashboardApi.listSessionNetwork(selectedSessionId),
    enabled: Boolean(selectedSessionId) && !networkUnsupported,
  });

  const allReqs = netQ.data?.items ?? [];

  const filtered = useMemo(() => {
    return allReqs.filter((r) => {
      if (failedOnly && !r.failed) return false;
      if (search.trim() && !r.url.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [allReqs, failedOnly, search]);

  const stats = useMemo(() => {
    const failed = allReqs.filter((r) => r.failed).length;
    const sized = allReqs.filter(r => r.encodedDataLength !== undefined);
    const timed = allReqs.filter(r => r.durationMs !== undefined);
    const totalBytes = sized.reduce((acc, r) => acc + (r.encodedDataLength ?? 0), 0);
    const slowest = timed.reduce((max, r) => Math.max(max, r.durationMs ?? 0), 0);
    return { total: allReqs.length, failed, totalBytes, slowest, sized: sized.length, timed: timed.length };
  }, [allReqs]);

  const exportRedacted = () => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `network-${selectedSessionId}-redacted.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (crawlsQ.isLoading) return <SkeletonCard lines={4} />;
  if (crawlsQ.isError) return <ErrorState message={crawlsQ.error.message} onRetry={() => crawlsQ.refetch()} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> Network Inspector </>} description={<> Inspect HTTP requests, failures, timings, and server-side redacted headers. </>} />
        <div className="flex items-center gap-2 text-xs">
          <select
            aria-label="Select crawl session"
            value={selectedSessionId}
            onChange={(e) => setSelectedSessionId(e.target.value)}
            className="rounded-control border border-border bg-surface px-2.5 py-1.5 text-text-primary"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.projectName} ({s.platform})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={exportRedacted}
            className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-2.5 py-1.5 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
        </div>
      </div>

      {networkUnsupported ? (
        <UnsupportedState
          title={`Network Monitoring on ${selectedSession.platform}`}
          reason={`The ${selectedSession.adapter} adapter does not intercept HTTP traffic.`}
        />
      ) : netQ.isLoading ? <SkeletonCard lines={6} /> : netQ.isError ? <ErrorState message={netQ.error.message} onRetry={() => netQ.refetch()} /> : !selectedSessionId ? (
        <EmptyState
          icon={<Network className="h-5 w-5" />}
          title="No crawl sessions"
          description="Run a web or Electron crawl to inspect network requests."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MetricTile label="Total Requests" value={stats.total} />
            <MetricTile label="Failed / 4xx+" value={stats.failed} tone={stats.failed > 0 ? "danger" : "neutral"} />
            <MetricTile label="Transferred" value={stats.sized ? formatBytes(stats.totalBytes) : "Not recorded"} delta={stats.sized && stats.sized < stats.total ? `${stats.sized} of ${stats.total} requests measured` : undefined} />
            <MetricTile label="Slowest Request" value={stats.timed ? formatDurationMs(stats.slowest) : "Not recorded"} delta={stats.timed && stats.timed < stats.total ? `${stats.timed} of ${stats.total} requests timed` : undefined} />
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-text-muted" />
              <input
                data-page-search
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by URL..."
                className="rounded-control border border-border bg-surface py-1.5 pl-8 pr-3 text-text-primary"
              />
            </div>
            <label className="inline-flex items-center gap-1.5 text-text-secondary">
              <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} />
              <span>Failures only</span>
            </label>
            <div className="inline-flex rounded-control border border-border bg-surface p-0.5 ml-auto">
              <button
                type="button"
                aria-label="Table view" onClick={() => setViewMode("table")}
                className={`rounded-control px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "table" ? "bg-surface-raised text-text-primary" : "text-text-secondary hover:text-text-primary"
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Waterfall view" onClick={() => setViewMode("waterfall")}
                className={`rounded-control px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "waterfall" ? "bg-surface-raised text-text-primary" : "text-text-secondary hover:text-text-primary"
                }`}
              >
                <BarChart2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<Network className="h-5 w-5" />}
              title="No matching network requests"
              description="Adjust filters or run a crawl with network monitoring enabled."
            />
          ) : viewMode === "table" ? (
            <DataTable
              data={filtered}
              onRowClick={(r) => openDetails({ kind: "network", id: r.requestId, payload: r })}
              columns={[
                {
                  accessorKey: "status",
                  header: "Status",
                  cell: ({ row }) => (
                    <span className={`inline-flex items-center gap-1 ${row.original.failed ? "font-semibold text-status-danger-fg" : "text-text-secondary"}`}>
                      {row.original.failed ? <AlertCircle aria-hidden="true" className="h-3 w-3" /> : <CheckCircle2 aria-hidden="true" className="h-3 w-3" />}
                      {row.original.status ?? (row.original.blockedByPolicy ? "BLOCKED" : "FAIL")}
                    </span>
                  ),
                },
                { accessorKey: "method", header: "Method", cell: ({ row }) => <span className="font-mono font-semibold">{row.original.method}</span> },
                {
                  accessorKey: "url",
                  header: "URL",
                  cell: ({ row }) => (
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono" title={row.original.url}>{middleTruncate(row.original.url, 56)}</span>
                      {row.original.redactedFields.length > 0 ? <RedactedValue label="Headers redacted" /> : null}
                    </div>
                  ),
                },
                { accessorKey: "resourceType", header: "Type" },
                { accessorKey: "durationMs", header: "Time", cell: ({ row }) => formatDurationMs(row.original.durationMs) },
              ]}
            />
          ) : (
            <NetworkWaterfall
              requests={filtered}
              selectedRequest={selectedRequest}
              onRequestClick={(req) => setSelectedRequest(req)}
            />
          )}
        </>
      )}
    </div>
  );
}
