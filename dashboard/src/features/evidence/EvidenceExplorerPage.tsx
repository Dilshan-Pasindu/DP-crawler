import { useSearchParams } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import { ChevronLeft, ChevronRight, Download, Image as ImageIcon, Maximize2, X, ZoomIn, ZoomOut, GitCompare, Minimize2 } from "lucide-react";
import { RedactedValue, HumanInputBadge } from "@/components/common/Badges";
import { CopyButton, EmptyState, ErrorState, RelativeTime, SkeletonCard } from "@/components/common/States";
import { dashboardApi } from "@/services/api/client";
import { useUiStore } from "@/stores/ui-store";
import type { EvidenceItemMetadata } from "@shared/types";
import { CompareViewer } from "@/components/data-display";

export function EvidenceExplorerPage() {
  const openDetails = useUiStore((s) => s.openDetails);
  const crawlsQ = useQuery({ queryKey: ["crawls"], queryFn: () => dashboardApi.listCrawls() });
  const sessions = crawlsQ.data?.items ?? [];

  const [searchParams] = useSearchParams();
  const [selectedSessionId, setSelectedSessionId] = useState(searchParams.get("sessionId") ?? "");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [backdrop, setBackdrop] = useState<"checkerboard" | "dark" | "mid">("checkerboard");
  const [compareMode, setCompareMode] = useState(false);
  const [compareLeft, setCompareLeft] = useState<EvidenceItemMetadata | null>(null);
  const [compareRight, setCompareRight] = useState<EvidenceItemMetadata | null>(null);

  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0]!.id);
    }
  }, [selectedSessionId, sessions]);

  const evidenceQ = useQuery({
    queryKey: ["evidence", selectedSessionId, typeFilter],
    queryFn: () => dashboardApi.listSessionEvidence(selectedSessionId, typeFilter === "all" ? undefined : typeFilter),
    enabled: Boolean(selectedSessionId),
  });

  const items = evidenceQ.data?.items ?? [];
  const screenshots = useMemo(() => items.filter((i) => i.type === "screenshot"), [items]);

  useEffect(() => {
    if (viewerIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setViewerIndex(null);
      if (e.key === "[" || e.key === "ArrowLeft") {
        setViewerIndex((idx) => (idx !== null && idx > 0 ? idx - 1 : idx));
      }
      if (e.key === "]" || e.key === "ArrowRight") {
        setViewerIndex((idx) => (idx !== null && idx < screenshots.length - 1 ? idx + 1 : idx));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewerIndex, screenshots.length]);

  if (crawlsQ.isLoading) return <SkeletonCard lines={4} />;
  if (crawlsQ.isError) return <ErrorState message={crawlsQ.error.message} />;

  const activeShot: EvidenceItemMetadata | null =
    viewerIndex !== null ? screenshots[viewerIndex] ?? null : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title={<> Evidence Explorer </>} description={<> Browse redacted screenshots, console logs, and exception artifacts captured by the engine. </>} />
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Select crawl session"
            value={selectedSessionId}
            onChange={(e) => setSelectedSessionId(e.target.value)}
            className="rounded-control border border-border bg-surface px-2.5 py-1.5 text-text-primary"
          >
            {sessions.length === 0 ? <option value="">No sessions</option> : null}
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.projectName} ({s.id})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by evidence type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-control border border-border bg-surface px-2.5 py-1.5 text-text-primary"
          >
            <option value="all">All types</option>
            <option value="screenshot">Screenshots</option>
            <option value="console">Console</option>
            <option value="exception">Exceptions</option>
          </select>
          {screenshots.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setCompareMode(true);
                if (!compareLeft && screenshots[0]) setCompareLeft(screenshots[0]);
                if (!compareRight && screenshots[1]) setCompareRight(screenshots[1]);
              }}
              className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface-raised px-2.5 py-1.5 hover:bg-surface"
            >
              <GitCompare className="h-3.5 w-3.5" />
              Compare
            </button>
          )}
        </div>
      </div>

      {!selectedSessionId ? (
        <EmptyState
          icon={<ImageIcon className="h-5 w-5" />}
          title="No crawl sessions available"
          description="Run a crawl first to inspect captured screenshots and diagnostic artifacts."
        />
      ) : evidenceQ.isLoading ? (
        <SkeletonCard lines={4} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-5 w-5" />}
          title="No evidence found"
          description="No matching evidence items were recorded for this session."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((item) => {
            const shotIdx = screenshots.findIndex((s) => s.evidenceId === item.evidenceId);
            return (
              <div
                key={item.evidenceId}
                onClick={() => {
                  if (item.type === "screenshot" && shotIdx >= 0) {
                    setViewerIndex(shotIdx);
                  } else {
                    openDetails({ kind: "evidence", id: item.evidenceId, payload: item });
                  }
                }}
                className="cursor-pointer overflow-hidden rounded-card border border-border-subtle bg-surface transition-colors hover:border-border"
              >
                {item.type === "screenshot" ? (
                  <div className="screenshot-checkerboard relative aspect-video overflow-hidden">
                    <img
                      src={`/api/evidence/${encodeURIComponent(item.evidenceId)}/content`}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full object-contain"
                    />
                    <span className="absolute right-2 top-2 rounded bg-[var(--overlay)] p-1 text-[var(--on-accent)]">
                      <Maximize2 className="h-3 w-3" />
                    </span>
                  </div>
                ) : (
                  <div className="flex aspect-video items-center justify-center bg-sunken p-4 font-mono text-[11px] text-text-secondary">
                    <span className="line-clamp-4">{item.title}</span>
                  </div>
                )}
                <div className="space-y-1 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-text-primary">{item.title}</span>
                    <div className="flex items-center gap-1.5">
                      {item.redactionApplied ? <RedactedValue label="Redacted" /> : null}
                      {item.detail?.humanInput === true && <HumanInputBadge />}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-text-muted">
                    <span className="uppercase">{item.type}</span>
                    <RelativeTime iso={item.timestamp} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-screen Screenshot Viewer Overlay */}
      {activeShot ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Screenshot viewer"
          className="fixed inset-0 z-50 flex flex-col bg-[var(--overlay-strong)] text-[var(--on-accent)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--viewer-border)] px-4 py-2.5 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-semibold">{activeShot.title}</span>
              <span className="font-mono text-[var(--viewer-muted)]">
                {(viewerIndex ?? 0) + 1} / {screenshots.length}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[var(--viewer-secondary)]">
                {activeShot.evidenceId}
                <CopyButton value={activeShot.evidenceId} />
              </span>
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Viewer backdrop"
                value={backdrop}
                onChange={(e) => setBackdrop(e.target.value as any)}
                className="rounded border border-[var(--viewer-border)] bg-[var(--overlay-soft)] px-2 py-1 text-xs"
              >
                <option value="checkerboard">Checkerboard</option>
                <option value="dark">Dark</option>
                <option value="mid">Mid-gray</option>
              </select>
              <a
                href={`/api/evidence/${encodeURIComponent(activeShot.evidenceId)}/content`}
                download={`${activeShot.evidenceId}.${activeShot.format ?? "png"}`}
                className="inline-flex items-center gap-1 rounded border border-[var(--viewer-border)] px-2.5 py-1 hover:bg-[var(--viewer-hover)]"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
              <button
                type="button"
                onClick={() => setViewerIndex(null)}
                aria-label="Close viewer"
                className="rounded p-1 hover:bg-[var(--viewer-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 overflow-hidden">
            <div
              className={`flex-1 overflow-hidden ${
                backdrop === "checkerboard"
                  ? "screenshot-checkerboard"
                  : backdrop === "mid"
                    ? "bg-[var(--viewer-mid)]"
                    : "bg-[var(--viewer-canvas)]"
              }`}
            >
              <TransformWrapper>
                {({ zoomIn, zoomOut, resetTransform }) => (
                  <>
                    <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--viewer-border)] bg-[var(--overlay)] px-3 py-1.5 text-xs">
                      <button
                        type="button"
                        disabled={viewerIndex === 0}
                        onClick={() => setViewerIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
                        aria-label="Previous screenshot"
                        className="p-1 disabled:opacity-30"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => zoomOut()} aria-label="Zoom out" className="p-1">
                        <ZoomOut className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => resetTransform()} className="px-2 text-[11px]">
                        Reset
                      </button>
                      <button type="button" onClick={() => zoomIn()} aria-label="Zoom in" className="p-1">
                        <ZoomIn className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={viewerIndex === screenshots.length - 1}
                        onClick={() => setViewerIndex((i) => (i !== null && i < screenshots.length - 1 ? i + 1 : i))}
                        aria-label="Next screenshot"
                        className="p-1 disabled:opacity-30"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                    <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }}>
                      <img
                        src={`/api/evidence/${encodeURIComponent(activeShot.evidenceId)}/content`}
                        alt={activeShot.title}
                        className="max-h-[85vh] max-w-[90vw] object-contain"
                      />
                    </TransformComponent>
                  </>
                )}
              </TransformWrapper>
            </div>

            <aside className="hidden w-72 shrink-0 border-l border-[var(--viewer-border)] bg-[var(--viewer-surface)] p-4 text-xs md:block">
              <h3 className="font-semibold text-[var(--on-accent)]">Capture Metadata</h3>
              <dl className="mt-3 space-y-2 text-[var(--viewer-secondary)]">
                <div>
                  <dt className="text-[var(--viewer-muted)]">Page URL</dt>
                  <dd className="break-all font-mono">{activeShot.pageUrl ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-[var(--viewer-muted)]">Timestamp</dt>
                  <dd>{activeShot.timestamp}</dd>
                </div>
                <div>
                  <dt className="text-[var(--viewer-muted)]">SHA-256</dt>
                  <dd className="break-all font-mono text-[11px]">{activeShot.sha256 ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-[var(--viewer-muted)]">Redaction</dt>
                  <dd>{activeShot.redactionApplied ? "Sensitive regions masked" : "Standard"}</dd>
                </div>
              </dl>
            </aside>
          </div>
        </div>
      ) : null}

      {/* Compare Viewer Overlay */}
      {compareMode && (
        <CompareViewer
          leftShot={compareLeft}
          rightShot={compareRight}
          onClose={() => setCompareMode(false)}
          onLeftChange={setCompareLeft}
          onRightChange={setCompareRight}
          availableShots={screenshots}
        />
      )}
    </div>
  );
}
