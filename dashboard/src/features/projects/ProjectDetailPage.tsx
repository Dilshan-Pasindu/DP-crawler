import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import * as Tabs from "@radix-ui/react-tabs";
import { Play } from "lucide-react";
import { PlatformChip, SeverityBadge, StatusBadge } from "@/components/common/Badges";
import { EmptyState, ErrorState, RelativeTime, SkeletonCard } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { dashboardApi } from "@/services/api/client";
import { formatDurationMs } from "@/utils/format";

export function ProjectDetailPage() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();

  const projectQ = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => dashboardApi.getProject(projectId),
  });
  const crawlsQ = useQuery({
    queryKey: ["crawls", projectId],
    queryFn: () => dashboardApi.listCrawls({ projectId }),
  });
  const findingsQ = useQuery({
    queryKey: ["findings", projectId],
    queryFn: () => dashboardApi.listFindings({ projectId }),
  });

  if (projectQ.isLoading) return <SkeletonCard lines={4} />;
  if (projectQ.isError || !projectQ.data) {
    return <ErrorState message={projectQ.error?.message ?? "Project not found"} />;
  }

  const project = projectQ.data;
  const crawls = crawlsQ.data?.items ?? [];
  const findings = findingsQ.data?.items ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold text-text-primary">{project.name}</h1>
            <PlatformChip platform={project.platform} />
            <span className="rounded bg-surface-raised px-2 py-0.5 text-[11px] capitalize text-text-secondary">
              {project.environment}
            </span>
          </div>
          <p className="mt-1 font-mono text-xs text-text-muted">{project.entryPoint}</p>
        </div>
        <Link
          to={`/crawls/new?projectId=${encodeURIComponent(project.id)}`}
          className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
        >
          <Play className="h-3.5 w-3.5" />
          Run Crawl
        </Link>
      </div>

      <Tabs.Root defaultValue="crawls" className="space-y-4">
        <Tabs.List className="flex gap-1 border-b border-border-subtle">
          {[
            ["crawls", `Crawls (${crawls.length})`],
            ["findings", `Findings (${findings.length})`],
            ["configs", `Saved Configurations (${project.presets.length})`],
          ].map(([val, label]) => (
            <Tabs.Trigger
              key={val}
              value={val}
              className="border-b-2 border-transparent px-3 py-2 text-xs font-medium text-text-secondary data-[state=active]:border-accent data-[state=active]:text-text-primary"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="crawls">
          {crawls.length === 0 ? (
            <EmptyState title="No crawls yet" description="Launch a crawl to inspect this project." />
          ) : (
            <DataTable
              data={crawls}
              onRowClick={(r) => navigate(`/crawls/${r.id}`)}
              columns={[
                { accessorKey: "state", header: "Status", cell: ({ row }) => <StatusBadge state={row.original.state} /> },
                { accessorKey: "id", header: "Session ID", cell: ({ row }) => <span className="font-mono">{row.original.id}</span> },
                { accessorKey: "durationMs", header: "Duration", cell: ({ row }) => formatDurationMs(row.original.durationMs) },
                { id: "findings", header: "Findings", cell: ({ row }) => row.original.kpis.findingsCount },
                { accessorKey: "createdAt", header: "Started", cell: ({ row }) => <RelativeTime iso={row.original.createdAt} /> },
              ]}
            />
          )}
        </Tabs.Content>

        <Tabs.Content value="findings">
          {findings.length === 0 ? (
            <EmptyState title="No findings" description="No diagnostic findings recorded for this project yet." />
          ) : (
            <DataTable
              data={findings}
              onRowClick={(r) => navigate(`/findings?detailKind=finding&detailId=${encodeURIComponent(r.id)}`)}
              columns={[
                { accessorKey: "severity", header: "Severity", cell: ({ row }) => <SeverityBadge severity={row.original.severity} /> },
                { accessorKey: "title", header: "Title" },
                { accessorKey: "triageStatus", header: "Status", cell: ({ row }) => <span className="capitalize">{row.original.triageStatus}</span> },
                { accessorKey: "detectedAt", header: "Detected", cell: ({ row }) => <RelativeTime iso={row.original.detectedAt} /> },
              ]}
            />
          )}
        </Tabs.Content>

        <Tabs.Content value="configs">
          {project.presets.length === 0 ? (
            <EmptyState title="No saved configurations" description="Save a preset from the New Crawl wizard." />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {project.presets.map((preset) => (
                <div key={preset.id} className="rounded-card border border-border-subtle bg-surface p-4 text-xs">
                  <div className="font-semibold text-text-primary">{preset.name}</div>
                  <div className="mt-1 text-text-secondary">
                    Depth {preset.scope.maxDepth} · Max interactions {preset.scope.maxInteractions}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
