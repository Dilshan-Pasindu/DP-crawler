import { PageHeader } from "@/components/common/PageHeader";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { FolderKanban, LayoutGrid, List, Play, Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { PlatformChip, StatusBadge } from "@/components/common/Badges";
import { EmptyState, ErrorState, RelativeTime, SkeletonCard } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { ConfirmDialog } from "@/components/dialogs/ConfirmDialog";
import { dashboardApi } from "@/services/api/client";
import type { AdapterKind, PlatformKind, ProjectRecord } from "@shared/types";
import type { ColumnDef } from "@tanstack/react-table";

const PLATFORM_TO_ADAPTER: Record<PlatformKind, AdapterKind> = {
  web: "cdp",
  electron: "electron-cdp",
  tauri: "tauri-webview",
  windows: "windows-uia",
  macos: "macos-ax",
  java: "java-access-bridge",
};

export function ProjectsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [view, setView] = useState<"grid" | "table">("grid");
  const [search, setSearch] = useState("");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectRecord | null>(null);

  const [form, setForm] = useState({
    name: "",
    description: "",
    platform: "web" as PlatformKind,
    entryPoint: "http://localhost:5173",
    environment: "local" as "local" | "staging" | "test" | "other",
  });

  const projectsQ = useQuery({ queryKey: ["projects"], queryFn: () => dashboardApi.listProjects() });

  const createMut = useMutation({
    mutationFn: () =>
      dashboardApi.createProject({
        name: form.name,
        description: form.description,
        platform: form.platform,
        adapter: PLATFORM_TO_ADAPTER[form.platform],
        entryPoint: form.entryPoint,
        environment: form.environment,
      }),
    onSuccess: (created) => {
      toast.success(`Project "${created.name}" created`);
      setCreateOpen(false);
      setForm({ name: "", description: "", platform: "web", entryPoint: "http://localhost:5173", environment: "local" });
      void qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to create project"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => dashboardApi.deleteProject(id),
    onSuccess: () => {
      toast.success("Project deleted");
      void qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to delete project"),
  });

  const projects = useMemo(() => {
    let list = projectsQ.data?.items ?? [];
    if (platformFilter !== "all") list = list.filter((p) => p.platform === platformFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((p) => p.name.toLowerCase().includes(q) || p.entryPoint.toLowerCase().includes(q));
    }
    return list;
  }, [projectsQ.data?.items, platformFilter, search]);

  const columns: ColumnDef<ProjectRecord>[] = [
    {
      accessorKey: "name",
      header: "Project",
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-text-primary">{row.original.name}</div>
          <div className="font-mono text-[11px] text-text-muted">{row.original.entryPoint}</div>
        </div>
      ),
    },
    {
      accessorKey: "platform",
      header: "Platform",
      cell: ({ row }) => <PlatformChip platform={row.original.platform} />,
    },
    {
      accessorKey: "environment",
      header: "Env",
      cell: ({ row }) => <span className="capitalize text-text-secondary">{row.original.environment}</span>,
    },
    {
      accessorKey: "lastRunStatus",
      header: "Last Run",
      cell: ({ row }) =>
        row.original.lastRunStatus ? <StatusBadge state={row.original.lastRunStatus} /> : <span className="text-text-muted">—</span>,
    },
    {
      accessorKey: "lastRunAt",
      header: "Updated",
      cell: ({ row }) => <RelativeTime iso={row.original.lastRunAt ?? row.original.updatedAt} />,
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Link
            to={`/crawls/new?projectId=${encodeURIComponent(row.original.id)}`}
            className="rounded-control border border-border bg-surface-raised px-2 py-1 text-[11px] font-medium hover:bg-surface"
          >
            Launch
          </Link>
          <button
            type="button"
            onClick={() => setDeleteTarget(row.original)}
            aria-label={`Delete ${row.original.name}`}
            className="rounded-control p-1 text-text-muted hover:text-status-danger-fg"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  if (projectsQ.isLoading) return <SkeletonCard lines={4} />;
  if (projectsQ.isError) return <ErrorState message={projectsQ.error.message} onRetry={() => projectsQ.refetch()} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> Projects </>} description={<> Manage target applications, reusable crawl configurations, and run history. </>} />
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
        >
          <Plus className="h-3.5 w-3.5" />
          Create Project
        </button>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-text-muted" />
            <input
              data-page-search
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects..."
              className="rounded-control border border-border bg-surface py-1.5 pl-8 pr-3 text-xs text-text-primary"
            />
          </div>
          <select
            aria-label="Filter by platform"
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
            className="rounded-control border border-border bg-surface px-2.5 py-1.5 text-xs text-text-primary"
          >
            <option value="all">All platforms</option>
            <option value="web">Web</option>
            <option value="electron">Electron</option>
            <option value="tauri">Tauri</option>
            <option value="macos">macOS</option>
            <option value="windows">Windows</option>
            <option value="java">Java</option>
          </select>
        </div>
        <div className="flex rounded-control border border-border bg-surface p-0.5">
          <button
            type="button"
            onClick={() => setView("grid")}
            style={{ minWidth: 28, minHeight: 28 }} aria-label="Grid view"
            className={`rounded p-1 ${view === "grid" ? "bg-surface-raised text-text-primary" : "text-text-muted"}`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setView("table")}
            style={{ minWidth: 28, minHeight: 28 }} aria-label="Table view"
            className={`rounded p-1 ${view === "table" ? "bg-surface-raised text-text-primary" : "text-text-muted"}`}
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {projects.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-5 w-5" />}
          title="No projects match"
          description="Create a project to store target metadata and launch crawls."
          action={
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="rounded-control bg-accent px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
            >
              Create Project
            </button>
          }
        />
      ) : view === "table" ? (
        <DataTable data={projects} columns={columns} onRowClick={(row) => navigate(`/projects/${row.id}`)} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => (
            <div
              key={p.id}
              onClick={() => navigate(`/projects/${p.id}`)}
              className="cursor-pointer rounded-card border border-border-subtle bg-surface p-4 transition-colors hover:border-border"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-text-primary">{p.name}</h2>
                  <p className="mt-0.5 font-mono text-[11px] text-text-muted truncate max-w-[240px]">{p.entryPoint}</p>
                </div>
                <PlatformChip platform={p.platform} />
              </div>
              <p className="mt-2 line-clamp-2 text-xs text-text-secondary">{p.description || "No description"}</p>
              <div className="mt-4 flex items-center justify-between border-t border-border-subtle pt-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] capitalize text-text-secondary">
                    {p.environment}
                  </span>
                  {p.lastRunStatus ? <StatusBadge state={p.lastRunStatus} /> : null}
                </div>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <Link
                    to={`/crawls/new?projectId=${encodeURIComponent(p.id)}`}
                    className="inline-flex items-center gap-1 rounded-control bg-surface-raised px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-accent hover:text-[var(--on-accent)]"
                  >
                    <Play className="h-3 w-3" />
                    Crawl
                  </Link>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(p)}
                    aria-label={`Delete ${p.name}`}
                    className="rounded-control p-1 text-text-muted hover:text-status-danger-fg"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Project Dialog */}
      <Dialog.Root open={createOpen} onOpenChange={setCreateOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold text-text-primary">Create Project</Dialog.Title>
              <Dialog.Close className="rounded-control p-1 text-text-muted hover:text-text-primary">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <form
              className="mt-4 space-y-3 text-xs"
              onSubmit={(e) => {
                e.preventDefault();
                createMut.mutate();
              }}
            >
              <div>
                <label className="block font-medium text-text-secondary">Project Name</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="My Web App"
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-text-secondary">Application Type</label>
                  <select
                    value={form.platform}
                    onChange={(e) => setForm({ ...form, platform: e.target.value as PlatformKind })}
                    className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  >
                    <option value="web">Web (CDP)</option>
                    <option value="electron">Electron</option>
                    <option value="tauri">Tauri</option>
                    <option value="macos">macOS Native</option>
                    <option value="windows">Windows Native</option>
                    <option value="java">Java Desktop</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-text-secondary">Environment</label>
                  <select
                    value={form.environment}
                    onChange={(e) => setForm({ ...form, environment: e.target.value as any })}
                    className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  >
                    <option value="local">Local</option>
                    <option value="test">Test</option>
                    <option value="staging">Staging</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-text-secondary">
                  {form.platform === "web" ? "Target URL" : "Executable Path / App Identifier / Debug Endpoint"}
                </label>
                <input
                  required
                  value={form.entryPoint}
                  onChange={(e) => setForm({ ...form, entryPoint: e.target.value })}
                  placeholder={form.platform === "web" ? "http://localhost:5173" : "/Applications/MyApp.app"}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-text-primary"
                />
              </div>
              <div>
                <label className="block font-medium text-text-secondary">Description</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Dialog.Close className="rounded-control border border-border px-3 py-1.5 text-text-secondary">
                  Cancel
                </Dialog.Close>
                <button
                  type="submit"
                  disabled={createMut.isPending}
                  className="rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover disabled:opacity-50"
                >
                  {createMut.isPending ? "Creating..." : "Create Project"}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete Project"
        description={`This removes "${deleteTarget?.name ?? ""}" from the dashboard index. Existing evidence files on disk are preserved.`}
        confirmLabel="Delete Project"
        destructive
        requiredTypedText={deleteTarget?.name}
        loading={deleteMut.isPending}
        onConfirm={async () => {
          if (deleteTarget) await deleteMut.mutateAsync(deleteTarget.id);
        }}
      />
    </div>
  );
}
