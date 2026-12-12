import { PageHeader } from "@/components/common/PageHeader";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { PlatformChip, StatusBadge } from "@/components/common/Badges";
import { EmptyState, ErrorState, RelativeTime, SkeletonCard } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { dashboardApi } from "@/services/api/client";
import { formatDurationMs } from "@/utils/format";

export function CrawlHistoryPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [stateFilter, setStateFilter] = useState(params.get("state") ?? "all");
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls(), refetchInterval: 5000 });

  const items = useMemo(() => {
    const all = crawlsQ.data?.items ?? [];
    return stateFilter === "all" ? all : all.filter((s) => s.state === stateFilter);
  }, [crawlsQ.data?.items, stateFilter]);

  if (crawlsQ.isLoading) return <SkeletonCard lines={5} />;
  if (crawlsQ.isError) return <ErrorState message={crawlsQ.error.message} onRetry={() => crawlsQ.refetch()} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> Crawl History </>} description={<> Inspect active and completed crawl sessions in live or review mode. </>} />
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter by session status"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="rounded-control border border-border bg-surface px-2.5 py-1.5 text-xs text-text-primary"
          >
            <option value="all">All states</option>
            <option value="running">Running</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="interrupted">Interrupted</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <Link
            to="/crawls/new"
            className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
          >
            <Play className="h-3.5 w-3.5" />
            New Crawl
          </Link>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="No crawl sessions found"
          description="Launch a crawl to start collecting real evidence and findings."
          action={
            <Link to="/crawls/new" className="rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]">
              New Crawl
            </Link>
          }
        />
      ) : (
        <DataTable
          data={items}
          onRowClick={(r) => navigate(`/crawls/${r.id}`)}
          columns={[
            { accessorKey: "state", header: "State", cell: ({ row }) => <StatusBadge state={row.original.state} /> },
            { accessorKey: "projectName", header: "Project" },
            { accessorKey: "platform", header: "Platform", cell: ({ row }) => <PlatformChip platform={row.original.platform} /> },
            { accessorKey: "targetEntryPoint", header: "Target", cell: ({ row }) => <span className="font-mono">{row.original.targetEntryPoint}</span> },
            { accessorKey: "durationMs", header: "Duration", cell: ({ row }) => formatDurationMs(row.original.durationMs) },
            { id: "findings", header: "Findings", cell: ({ row }) => row.original.kpis.findingsCount },
            { accessorKey: "createdAt", header: "Started", cell: ({ row }) => <RelativeTime iso={row.original.createdAt} /> },
          ]}
        />
      )}
    </div>
  );
}
