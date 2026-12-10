import { PageHeader } from "@/components/common/PageHeader";
import { Link } from "react-router-dom";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cpu, Play, Server, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, MetricTile, RelativeTime, SkeletonCard } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { ConfirmDialog } from "@/components/dialogs/ConfirmDialog";
import { dashboardApi } from "@/services/api/client";
import type { WorkerRecord } from "@shared/types";

export function WorkersPage() {
  const qc = useQueryClient();
  const [revokeTarget, setRevokeTarget] = useState<WorkerRecord | null>(null);
  const [requiredOs, setRequiredOs] = useState<"" | "darwin" | "win32" | "linux">("");
  const [projectId, setProjectId] = useState("");
  const [presetId, setPresetId] = useState("");
  const [confirmedElevated, setConfirmedElevated] = useState(false);

  const projectsQ = useQuery({ queryKey: ["projects", "workers"], queryFn: () => dashboardApi.listProjects() });
  const selectedProject = projectsQ.data?.items.find((item) => item.id === projectId);
  const selectedPreset = selectedProject?.presets.find((item) => item.id === presetId);

  const workersQ = useQuery({
    queryKey: ["workers"],
    queryFn: dashboardApi.listWorkers,
    refetchInterval: 4000,
  });

  const jobsQ = useQuery({
    queryKey: ["worker-jobs"],
    queryFn: dashboardApi.listWorkerJobs,
    refetchInterval: 4000,
  });

  const revokeMut = useMutation({
    mutationFn: (id: string) => dashboardApi.revokeWorker(id),
    onSuccess: () => {
      toast.success("Worker credentials revoked");
      void qc.invalidateQueries({ queryKey: ["workers"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to revoke worker"),
  });

  const enqueueMut = useMutation({
    mutationFn: () =>
      dashboardApi.enqueueWorkerJob({
        projectId,
        presetId,
        confirmedElevated,
        ...(requiredOs ? { requiredOs } : {}),
        requiredAdapter: selectedPreset!.target.adapter,
        requiredCapabilities: [],
      }),
    onSuccess: (job) => {
      toast.info(
        job.assignedWorkerId
          ? `Job ${job.id} assigned to ${job.assignedWorkerId}`
          : `Job ${job.id} queued: ${job.reason ?? "no compatible worker"}`
      );
      void qc.invalidateQueries({ queryKey: ["worker-jobs"] });
      void qc.invalidateQueries({ queryKey: ["workers"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to schedule job"),
  });
  const cancelMut = useMutation({
    mutationFn: (sessionId: string) => dashboardApi.cancelCrawl(sessionId),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["worker-jobs"] }); },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not cancel worker crawl"),
  });

  if (workersQ.isLoading || jobsQ.isLoading || projectsQ.isLoading) return <SkeletonCard lines={4} />;
  if (workersQ.isError || jobsQ.isError || projectsQ.isError) {
    return <ErrorState message={(workersQ.error ?? jobsQ.error ?? projectsQ.error)?.message ?? "Failed to load workers"} />;
  }

  const workers = workersQ.data?.items ?? [];
  const jobs = jobsQ.data?.items ?? [];
  const onlineCount = workers.filter((w) => ["online", "idle", "busy"].includes(w.state)).length;
  const busyCount = workers.filter((w) => w.state === "busy").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> Cross-Platform Workers </>} description={<> Register macOS, Windows, and browser workers, monitor heartbeats, and schedule compatible jobs. </>} />
        <div className="rounded-control border border-border bg-surface-raised px-3 py-1.5 font-mono text-[11px] text-text-secondary">
          Start local worker: <span className="text-text-primary">npm run worker:start</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MetricTile label="Registered Workers" value={workers.length} />
        <MetricTile label="Online" value={onlineCount} tone={onlineCount > 0 ? "success" : "neutral"} />
        <MetricTile label="Busy" value={busyCount} tone={busyCount > 0 ? "info" : "neutral"} />
        <MetricTile label="Total Jobs" value={jobs.length} />
      </div>

      {/* Dispatch / Compatibility Scheduler */}
      <div className="rounded-card border border-border-subtle bg-surface p-4 text-xs space-y-3">
        <div className="font-semibold text-text-primary">Schedule crawl on a worker</div>
        <div className="grid gap-3 sm:grid-cols-4">
          <select
            aria-label="Project"
            value={projectId}
            onChange={(e) => { setProjectId(e.target.value); setPresetId(""); setConfirmedElevated(false); }}
            className="rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary"
          >
            <option value="">Select project</option>
            {projectsQ.data?.items.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <select
            aria-label="Crawl preset"
            value={presetId}
            onChange={(e) => { setPresetId(e.target.value); setConfirmedElevated(false); }}
            className="rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary"
          >
            <option value="">Select saved preset</option>
            {selectedProject?.presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select>
          <select
            aria-label="Required OS"
            value={requiredOs}
            onChange={(e) => setRequiredOs(e.target.value as any)}
            className="rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary"
          >
            <option value="">Any OS</option>
            <option value="darwin">macOS (darwin)</option>
            <option value="win32">Windows (win32)</option>
            <option value="linux">Linux (linux)</option>
          </select>
          <button
            type="button"
            disabled={enqueueMut.isPending || !selectedPreset}
            onClick={() => enqueueMut.mutate()}
            className="inline-flex items-center justify-center gap-1.5 rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5" />
            {enqueueMut.isPending ? "Scheduling..." : "Dispatch Job"}
          </button>
        </div>
        {selectedPreset && <div className="text-text-secondary">Adapter: {selectedPreset.target.adapter} · Target: {selectedPreset.target.entryPoint}</div>}
        {selectedPreset && <label className="flex items-center gap-2 text-text-secondary"><input type="checkbox" checked={confirmedElevated} onChange={(e) => setConfirmedElevated(e.target.checked)} />Confirm elevated safety permissions if this preset requests them</label>}
      </div>

      {/* Workers Table */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-text-primary">Registered Workers ({workers.length})</h2>
        {workers.length === 0 ? (
          <EmptyState
            icon={<Server className="h-5 w-5" />}
            title="No workers registered"
            description="Run `npm run worker:start` to register this machine as a live worker."
          />
        ) : (
          <DataTable
            data={workers}
            columns={[
              {
                accessorKey: "name",
                header: "Worker",
                cell: ({ row }) => (
                  <div>
                    <div className="font-medium text-text-primary">{row.original.name}</div>
                    <div className="font-mono text-[11px] text-text-muted">{row.original.id}</div>
                  </div>
                ),
              },
              {
                accessorKey: "os",
                header: "OS / Arch",
                cell: ({ row }) => (
                  <span className="inline-flex items-center gap-1 font-mono text-text-secondary">
                    <Cpu className="h-3.5 w-3.5" />
                    {row.original.os}/{row.original.arch}
                  </span>
                ),
              },
              {
                accessorKey: "state",
                header: "State",
                cell: ({ row }) => (
                  <span
                    className={`capitalize font-medium ${
                      row.original.state === "idle" || row.original.state === "online"
                        ? "text-status-success-fg"
                        : row.original.state === "busy"
                          ? "text-status-info-fg"
                          : row.original.state === "offline" || row.original.state === "disabled"
                            ? "text-status-danger-fg"
                            : "text-status-warning-fg"
                    }`}
                  >
                    {row.original.state}
                  </span>
                ),
              },
              {
                id: "adapters",
                header: "Adapters",
                cell: ({ row }) => (
                  <span className="font-mono text-[11px] text-text-secondary">
                    {row.original.adapters.join(", ")}
                  </span>
                ),
              },
              {
                accessorKey: "lastSeenAt",
                header: "Last Heartbeat",
                cell: ({ row }) => <RelativeTime iso={row.original.lastSeenAt} />,
              },
              {
                id: "actions",
                header: "",
                cell: ({ row }) =>
                  !row.original.revoked ? (
                    <button
                      type="button"
                      onClick={() => setRevokeTarget(row.original)}
                      className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-2 py-1 text-[11px] text-status-danger-fg hover:bg-surface"
                    >
                      <ShieldOff className="h-3 w-3" />
                      Revoke
                    </button>
                  ) : (
                    <span className="text-[11px] text-text-muted">Revoked</span>
                  ),
              },
            ]}
          />
        )}
      </div>

      {/* Worker Jobs Table */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-text-primary">Worker Job Queue ({jobs.length})</h2>
        {jobs.length === 0 ? (
          <EmptyState
            title="No worker jobs yet"
            description="Choose a project and saved preset above to run a crawl on a compatible worker."
          />
        ) : (
          <DataTable
            data={jobs}
            columns={[
              { accessorKey: "id", header: "Job ID", cell: ({ row }) => <span className="font-mono">{row.original.id}</span> },
              { accessorKey: "sessionId", header: "Crawl", cell: ({ row }) => row.original.sessionId ? <Link className="font-mono text-accent hover:underline" to={`/crawls/${row.original.sessionId}`}>{row.original.sessionId}</Link> : <span className="text-text-muted">—</span> },
              { accessorKey: "state", header: "State", cell: ({ row }) => <span className="capitalize font-medium">{row.original.state}</span> },
              {
                id: "req",
                header: "Requirements",
                cell: ({ row }) => (
                  <span className="font-mono text-[11px]">
                    {row.original.requiredOs ?? "any"} / {row.original.requiredAdapter}
                  </span>
                ),
              },
              {
                accessorKey: "assignedWorkerId",
                header: "Assigned Worker",
                cell: ({ row }) => <span className="font-mono text-[11px]">{row.original.assignedWorkerId ?? "—"}</span>,
              },
              { accessorKey: "reason", header: "Reason / Notes", cell: ({ row }) => <span className="text-text-secondary">{row.original.reason ?? "—"}</span> },
              { accessorKey: "createdAt", header: "Created", cell: ({ row }) => <RelativeTime iso={row.original.createdAt} /> },
              { id: "cancel", header: "", cell: ({ row }) => row.original.sessionId && ["queued", "assigned", "running", "cancelling"].includes(row.original.state) ? <button type="button" disabled={cancelMut.isPending || row.original.state === "cancelling"} onClick={() => cancelMut.mutate(row.original.sessionId!)} className="rounded-control border border-border px-2 py-1 text-xs text-text-secondary hover:bg-surface-raised disabled:opacity-50">Cancel</button> : null },
            ]}
          />
        )}
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title="Revoke Worker Credentials"
        description={`Revoke token for "${revokeTarget?.name ?? ""}" and mark it disabled? It will no longer receive jobs or submit heartbeats.`}
        confirmLabel="Revoke Worker"
        destructive
        loading={revokeMut.isPending}
        onConfirm={async () => {
          if (revokeTarget) await revokeMut.mutateAsync(revokeTarget.id);
        }}
      />
    </div>
  );
}
