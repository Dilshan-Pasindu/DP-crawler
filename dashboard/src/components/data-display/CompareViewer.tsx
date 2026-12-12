import { useState, useEffect } from "react";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize2,
  Minimize2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/utils/cn";
import type { EvidenceItemMetadata } from "@shared/types";

interface CompareViewerProps {
  leftShot: EvidenceItemMetadata | null;
  rightShot: EvidenceItemMetadata | null;
  onClose: () => void;
  onLeftChange: (shot: EvidenceItemMetadata | null) => void;
  onRightChange: (shot: EvidenceItemMetadata | null) => void;
  availableShots: EvidenceItemMetadata[];
}

export function CompareViewer({
  leftShot,
  rightShot,
  onClose,
  onLeftChange,
  onRightChange,
  availableShots,
}: CompareViewerProps) {
  const [leftBackdrop, setLeftBackdrop] = useState<"checkerboard" | "dark" | "mid">("checkerboard");
  const [rightBackdrop, setRightBackdrop] = useState<"checkerboard" | "dark" | "mid">("checkerboard");
  const [linked, setLinked] = useState(true);
  const [diffMode, setDiffMode] = useState<"side" | "overlay" | "diff">("side");

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") onClose();
  };

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const backdropStyles = {
    checkerboard: "screenshot-checkerboard",
    dark: "bg-[var(--viewer-canvas)]",
    mid: "bg-[var(--viewer-mid)]",
  };

  const renderImage = (
    shot: EvidenceItemMetadata | null,
    backdrop: string,
    onZoomIn: () => void,
    onZoomOut: () => void,
    onReset: () => void,
    side: "left" | "right"
  ) => {
    if (!shot) {
      return (
        <div className={cn("flex-1 flex items-center justify-center", backdrop)}>
          <div className="text-center text-[var(--viewer-muted)] p-8">
            <Maximize2 className="h-12 w-12 mx-auto mb-2" />
            <p>Select a screenshot to compare</p>
            <p className="text-xs mt-1">Click to choose from {availableShots.length} available</p>
          </div>
        </div>
      );
    }

    return (
      <TransformWrapper>
        {({ zoomIn, zoomOut, resetTransform }) => (
          <>
            <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--viewer-border)] bg-[var(--overlay)] px-3 py-1.5 text-xs">
              <button type="button" onClick={() => zoomOut()} aria-label="Zoom out" className="p-1">
                <ZoomOut className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => resetTransform()} className="px-2 text-[11px]">
                Reset
              </button>
              <button type="button" onClick={() => zoomIn()} aria-label="Zoom in" className="p-1">
                <ZoomIn className="h-4 w-4" />
              </button>
            </div>
            <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }}>
              <img
                src={`/api/evidence/${encodeURIComponent(shot.evidenceId)}/content`}
                alt={shot.title}
                className="max-h-[70vh] max-w-[90vw] object-contain"
              />
            </TransformComponent>
          </>
        )}
      </TransformWrapper>
    );
  };

  if (!leftShot && !rightShot) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Screenshot comparison"
      className="fixed inset-0 z-50 flex flex-col bg-[var(--overlay-strong)] text-[var(--on-accent)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[var(--viewer-border)] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-3">
          <button type="button" onClick={onClose} aria-label="Close compare" className="rounded p-1 hover:bg-[var(--viewer-hover)]">
            <X className="h-4 w-4" />
          </button>
          <h2 className="font-semibold">Compare Screenshots</h2>
          <span className="inline-flex items-center gap-1 font-mono text-[var(--viewer-muted)]">
            {availableShots.length} available
          </span>
        </div>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[var(--viewer-secondary)]">
            <input
              type="checkbox"
              checked={linked}
              onChange={(e) => setLinked(e.target.checked)}
              className="rounded border border-[var(--viewer-border)]"
            />
            Linked zoom/pan
          </label>
          <select
            aria-label="Diff mode"
            value={diffMode}
            onChange={(e) => setDiffMode(e.target.value as any)}
            className="rounded border border-[var(--viewer-border)] bg-[var(--overlay-soft)] px-2 py-1 text-xs"
          >
            <option value="side">Side by Side</option>
            <option value="overlay">Overlay (opacity)</option>
            <option value="diff">Difference</option>
          </select>
          <button type="button" onClick={onClose} aria-label="Close compare" className="rounded p-1 hover:bg-[var(--viewer-hover)]">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Compare View */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Panel */}
        <div className="flex-1 relative border-r border-[var(--viewer-border)]">
          <div className="flex items-center justify-between border-b border-[var(--viewer-border)] px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium">{leftShot?.title ?? "Left — Select screenshot"}</span>
              {leftShot && (
                <span className="inline-flex items-center gap-1 font-mono text-[var(--viewer-muted)]">
                  {leftShot.evidenceId}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <select
                aria-label="Left backdrop"
                value={leftBackdrop}
                onChange={(e) => setLeftBackdrop(e.target.value as any)}
                className="rounded border border-[var(--viewer-border)] bg-[var(--overlay-soft)] px-2 py-1 text-xs"
              >
                <option value="checkerboard">Checkerboard</option>
                <option value="dark">Dark</option>
                <option value="mid">Mid-gray</option>
              </select>
              <a
                href={leftShot ? `/api/evidence/${encodeURIComponent(leftShot.evidenceId)}/content` : "#"}
                download={leftShot ? `${leftShot.evidenceId}.${leftShot.format ?? "png"}` : ""}
                className={cn("inline-flex items-center gap-1 rounded border border-[var(--viewer-border)] px-2.5 py-1 hover:bg-[var(--viewer-hover)]", !leftShot && "opacity-30 pointer-events-none")}
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            </div>
          </div>
          <div className={cn("flex-1 overflow-hidden relative", backdropStyles[leftBackdrop])}>
            {renderImage(leftShot, backdropStyles[leftBackdrop], () => {}, () => {}, () => {}, "left")}
            {!leftShot && (
              <div
                className="absolute inset-0 flex items-center justify-center"
                onClick={() => {
                  const idx = availableShots.findIndex((s) => s.type === "screenshot");
                  if (idx >= 0) onLeftChange(availableShots[idx]);
                }}
              >
                <div className="text-center text-[var(--viewer-muted)] p-8">
                  <Maximize2 className="h-12 w-12 mx-auto mb-2" />
                  <p>Click to select left screenshot</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Panel */}
        <div className="flex-1 relative">
          <div className="flex items-center justify-between border-b border-[var(--viewer-border)] px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium">{rightShot?.title ?? "Right — Select screenshot"}</span>
              {rightShot && (
                <span className="inline-flex items-center gap-1 font-mono text-[var(--viewer-muted)]">
                  {rightShot.evidenceId}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <select
                aria-label="Right backdrop"
                value={rightBackdrop}
                onChange={(e) => setRightBackdrop(e.target.value as any)}
                className="rounded border border-[var(--viewer-border)] bg-[var(--overlay-soft)] px-2 py-1 text-xs"
              >
                <option value="checkerboard">Checkerboard</option>
                <option value="dark">Dark</option>
                <option value="mid">Mid-gray</option>
              </select>
              <a
                href={rightShot ? `/api/evidence/${encodeURIComponent(rightShot.evidenceId)}/content` : "#"}
                download={rightShot ? `${rightShot.evidenceId}.${rightShot.format ?? "png"}` : ""}
                className={cn("inline-flex items-center gap-1 rounded border border-[var(--viewer-border)] px-2.5 py-1 hover:bg-[var(--viewer-hover)]", !rightShot && "opacity-30 pointer-events-none")}
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            </div>
          </div>
          <div className={cn("flex-1 overflow-hidden relative", backdropStyles[rightBackdrop])}>
            {renderImage(rightShot, backdropStyles[rightBackdrop], () => {}, () => {}, () => {}, "right")}
            {!rightShot && (
              <div
                className="absolute inset-0 flex items-center justify-center"
                onClick={() => {
                  const idx = availableShots.findIndex((s) => s.type === "screenshot");
                  if (idx >= 0) onRightChange(availableShots[idx]);
                }}
              >
                <div className="text-center text-[var(--viewer-muted)] p-8">
                  <Maximize2 className="h-12 w-12 mx-auto mb-2" />
                  <p>Click to select right screenshot</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Thumbnail Selector Bar */}
      <div className="border-t border-[var(--viewer-border)] p-3">
        <div className="flex flex-wrap items-center gap-2 mb-2 text-xs text-[var(--viewer-secondary)]">
          <span>Click thumbnails to assign to left/right panel. Active: {leftShot ? "L" : "—"} / {rightShot ? "R" : "—"}</span>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
          {availableShots.filter((s) => s.type === "screenshot").map((shot) => {
            const isLeft = leftShot?.evidenceId === shot.evidenceId;
            const isRight = rightShot?.evidenceId === shot.evidenceId;
            return (
              <button
                key={shot.evidenceId}
                type="button"
                onClick={() => {
                  if (isLeft) {
                    onLeftChange(null);
                  } else if (isRight) {
                    onRightChange(null);
                  } else if (!leftShot) {
                    onLeftChange(shot);
                  } else if (!rightShot) {
                    onRightChange(shot);
                  }
                }}
                className={cn(
                  "relative flex-shrink-0 w-32 rounded-control border-2 overflow-hidden transition-all",
                  "focus:outline-none focus:ring-2 focus:ring-accent focus:border-transparent",
                  isLeft && "border-blue-400 ring-2 ring-blue-400",
                  isRight && "border-green-400 ring-2 ring-green-400",
                  (!isLeft && !isRight) && "border-[var(--viewer-border)] hover:border-white/30",
                )}
              >
                <div className="screenshot-checkerboard aspect-video relative overflow-hidden">
                  <img
                    src={`/api/evidence/${encodeURIComponent(shot.evidenceId)}/content`}
                    alt={shot.title}
                    loading="lazy"
                    className="h-full w-full object-contain"
                  />
                  {(isLeft || isRight) && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[var(--overlay-soft)]">
                      <span className="text-lg font-bold text-[var(--viewer-secondary)]">{isLeft ? "L" : "R"}</span>
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}