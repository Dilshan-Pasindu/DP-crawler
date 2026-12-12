import { PageHeader } from "@/components/common/PageHeader";
import { useState, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitCompare, Plus, Image as ImageIcon } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, MetricTile, PartialDataBanner, RelativeTime, SkeletonCard } from "@/components/common/States";
import { DataTable } from "@/components/data-display/DataTable";
import { CompareViewer } from "@/components/data-display";
import { dashboardApi } from "@/services/api/client";
import type { ComparisonRecord, EvidenceItemMetadata } from "@shared/types";

export function BaselinesPage() {
  const qc = useQueryClient();
  const [baselineSessionId, setBaselineSessionId] = useState("");
  const [currentSessionId, setCurrentSessionId] = useState("");
  const [baselineName, setBaselineName] = useState("");
  const [activeComparison, setActiveComparison] = useState<ComparisonRecord | null>(null);
  const [showVisualDiff, setShowVisualDiff] = useState(false);
  const [compareLeft, setCompareLeft] = useState<EvidenceItemMetadata | null>(null);
  const [compareRight, setCompareRight] = useState<EvidenceItemMetadata | null>(null);

  const baselinesQ = useQuery({ queryKey: ["baselines"], queryFn: dashboardApi.listBaselines });
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls() });
  const comparisonsQ = useQuery({ queryKey: ["comparisons"], queryFn: dashboardApi.listComparisons });

  const sessions = crawlsQ.data?.items ?? [];
  const completed = sessions.filter((s) => s.state === "completed" || s.state === "cancelled");

  // Fetch screenshots for visual diff when comparison is active
  const baselineEvidenceQ = useQuery({
    queryKey: ["baseline-evidence", activeComparison?.baselineSessionId],
    queryFn: () => dashboardApi.listSessionEvidence(activeComparison!.baselineSessionId),
    enabled: Boolean(activeComparison?.baselineSessionId),
  });

  const currentEvidenceQ = useQuery({
    queryKey: ["current-evidence", activeComparison?.currentSessionId],
    queryFn: () => dashboardApi.listSessionEvidence(activeComparison!.currentSessionId),
    enabled: Boolean(activeComparison?.currentSessionId),
  });

  const baselineScreenshots = useMemo(
    () => (baselineEvidenceQ.data?.items ?? []).filter((e) => e.type === "screenshot"),
    [baselineEvidenceQ.data]
  );
  const currentScreenshots = useMemo(
    () => (currentEvidenceQ.data?.items ?? []).filter((e) => e.type === "screenshot"),
    [currentEvidenceQ.data]
  );

  const allScreenshots = useMemo(
    () => [...baselineScreenshots, ...currentScreenshots],
    [baselineScreenshots, currentScreenshots]
  );

  const createBaselineMut = useMutation({
    mutationFn: () => {
      const targetSession = completed.find((s) => s.id === (baselineSessionId || completed[0]?.id));
      if (!targetSession) throw new Error("Select a completed session");
      return dashboardApi.createBaseline({
        projectId: targetSession.projectId,
        sessionId: targetSession.id,
        name: baselineName || `Baseline (${targetSession.id})`,
      });
    },
    onSuccess: () => {
      toast.success("Baseline created");
      setBaselineName("");
      void qc.invalidateQueries({ queryKey: ["baselines"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to create baseline"),
  });

  const compareMut = useMutation({
    mutationFn: () => {
      const baseId = baselineSessionId || completed[0]?.id;
      const currId = currentSessionId || completed[1]?.id || completed[0]?.id;
      if (!baseId || !currId) throw new Error("Select two sessions to compare");
      return dashboardApi.createComparison({ baselineSessionId: baseId, currentSessionId: currId });
    },
    onSuccess: (cmp) => {
      setActiveComparison(cmp);
      toast.success("Comparison complete");
      void qc.invalidateQueries({ queryKey: ["comparisons"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Comparison failed"),
  });

  if (baselinesQ.isLoading || crawlsQ.isLoading) return <SkeletonCard lines={4} />;
  if (baselinesQ.isError) return <ErrorState message={baselinesQ.error.message} />;

  const baselines = baselinesQ.data?.items ?? [];
  const comparisons = comparisonsQ.data?.items ?? [];
  const shownComparison = activeComparison ?? comparisons[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader title={<> Baselines & Comparison </>} description={<> Save reviewed baselines and compare crawl runs for new, resolved, persistent, and visual screenshot diffs. </>} />

      {/* Compare Two Sessions */}
      <div className="rounded-card border border-border-subtle bg-surface p-4 text-xs space-y-3">
        <div className="font-semibold text-text-primary">Compare Sessions</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <select
            aria-label="Baseline session"
            value={baselineSessionId || completed[0]?.id || ""}
            onChange={(e) => setBaselineSessionId(e.target.value)}
            className="rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary"
          >
            {completed.map((s) => (
              <option key={s.id} value={s.id}>
                Baseline: {s.projectName} ({s.id})
              </option>
            ))}
          </select>
          <select
            aria-label="Current session"
            value={currentSessionId || completed[1]?.id || completed[0]?.id || ""}
            onChange={(e) => setCurrentSessionId(e.target.value)}
            className="rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary"
          >
            {completed.map((s) => (
              <option key={s.id} value={s.id}>
                Current: {s.projectName} ({s.id})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={completed.length === 0 || compareMut.isPending}
            onClick={() => compareMut.mutate()}
            className="inline-flex items-center justify-center gap-1.5 rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover disabled:opacity-40"
          >
            <GitCompare className="h-3.5 w-3.5" />
            {compareMut.isPending ? "Comparing..." : "Run Comparison"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
          <input
            value={baselineName}
            onChange={(e) => setBaselineName(e.target.value)}
            placeholder="New baseline name..."
            className="rounded-control border border-border bg-sunken px-2.5 py-1.5 text-text-primary"
          />
          <button
            type="button"
            disabled={completed.length === 0 || createBaselineMut.isPending}
            onClick={() => createBaselineMut.mutate()}
            className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-3 py-1.5 font-medium hover:bg-surface disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Baseline
          </button>
        </div>
      </div>

      {shownComparison ? (
        <div className="space-y-4">
          {shownComparison.warnings.length > 0 ? (
            <PartialDataBanner message={shownComparison.warnings.join(" | ")} />
          ) : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MetricTile label="New Findings" value={shownComparison.summary.newFindings} tone={shownComparison.summary.newFindings > 0 ? "danger" : "neutral"} />
            <MetricTile label="Resolved" value={shownComparison.summary.resolvedFindings} tone="success" />
            <MetricTile label="Persistent" value={shownComparison.summary.persistentFindings} />
            <MetricTile label="Regressed" value={shownComparison.summary.regressedFindings} tone={shownComparison.summary.regressedFindings > 0 ? "warning" : "neutral"} />
          </div>
          {shownComparison.findingsDiff.length > 0 ? (
            <DataTable
              data={[...shownComparison.findingsDiff]}
              columns={[
                { accessorKey: "status", header: "Diff", cell: ({ row }) => <span className="uppercase font-semibold">{row.original.status}</span> },
                { accessorKey: "severity", header: "Severity" },
                { accessorKey: "title", header: "Finding" },
                { accessorKey: "category", header: "Category" },
              ]}
            />
          ) : null}

          {/* Visual Diff Section */}
          {(baselineScreenshots.length > 0 || currentScreenshots.length > 0) && (
            <div className="rounded-card border border-border-subtle bg-surface p-4 text-xs space-y-3">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-text-primary">Visual Screenshot Diffs</div>
                <button
                  type="button"
                  onClick={() => {
                    setCompareLeft(baselineScreenshots[0] ?? null);
                    setCompareRight(currentScreenshots[0] ?? null);
                    setShowVisualDiff(true);
                  }}
                  disabled={compareMut.isPending}
                  className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface-raised px-2.5 py-1.5 hover:bg-surface disabled:opacity-40"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Open Visual Diff
                </button>
              </div>
              <p className="text-text-secondary">
                Baseline screenshots: {baselineScreenshots.length} | Current screenshots: {currentScreenshots.length}
              </p>
            </div>
          )}
        </div>
      ) : null}

      <div>
        <h2 className="mb-2 text-sm font-semibold text-text-primary">Saved Baselines ({baselines.length})</h2>
        {baselines.length === 0 ? (
          <EmptyState
            icon={<GitCompare className="h-5 w-5" />}
            title="No baselines saved"
            description="Save a baseline from any completed crawl session."
          />
        ) : (
          <DataTable
            data={baselines}
            columns={[
              { accessorKey: "name", header: "Name", cell: ({ row }) => <span className="font-medium text-text-primary">{row.original.name}</span> },
              { accessorKey: "sessionId", header: "Session", cell: ({ row }) => <span className="font-mono">{row.original.sessionId}</span> },
              { accessorKey: "findingCount", header: "Findings" },
              { accessorKey: "createdAt", header: "Created", cell: ({ row }) => <RelativeTime iso={row.original.createdAt} /> },
            ]}
          />
        )}
      </div>

      {/* Visual Diff Overlay */}
      {showVisualDiff && (
        <CompareViewer
          leftShot={compareLeft}
          rightShot={compareRight}
          onClose={() => setShowVisualDiff(false)}
          onLeftChange={setCompareLeft}
          onRightChange={setCompareRight}
          availableShots={allScreenshots}
        />
      )}
    </div>
  );
}
