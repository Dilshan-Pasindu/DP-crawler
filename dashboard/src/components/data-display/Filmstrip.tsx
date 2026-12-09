import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/utils/cn";
import { RelativeTime } from "@/components/common/States";
import type { EvidenceItemMetadata } from "@shared/types";

interface FilmstripProps {
  screenshots: EvidenceItemMetadata[];
  currentIndex: number | undefined;
  onIndexChange: (index: number | undefined) => void;
  onClose?: () => void;
  className?: string;
}

export function Filmstrip({
  screenshots,
  currentIndex,
  onIndexChange,
  onClose,
  className,
}: FilmstripProps) {
  const [containerRef, setContainerRef] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (currentIndex !== undefined && currentIndex !== null && containerRef) {
      const child = containerRef.children[currentIndex] as HTMLElement | undefined;
      if (child) {
        child.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
    }
  }, [currentIndex, containerRef]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement> | KeyboardEvent) => {
    const key = e.key;
    if (key === "Escape") {
      onClose?.();
      onIndexChange(undefined);
    }
    if (key === "ArrowLeft" || key === "[") {
      if (currentIndex !== undefined && currentIndex !== null && currentIndex > 0) {
        onIndexChange(currentIndex - 1);
      }
    }
    if (key === "ArrowRight" || key === "]") {
      if (currentIndex !== undefined && currentIndex !== null && currentIndex < screenshots.length - 1) {
        onIndexChange(currentIndex + 1);
      }
    }
  };

  const handleWindowKeyDown = (e: KeyboardEvent) => {
    handleKeyDown(e);
  };

  useEffect(() => {
    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [currentIndex, screenshots.length, onClose, onIndexChange]);

  if (screenshots.length === 0) return null;

  return (
    <div className={cn("relative", className)}>
      <div className="flex items-center gap-2 border-b border-border-subtle pb-2 mb-2">
        <h3 className="text-xs font-semibold text-text-primary">Filmstrip ({screenshots.length} screenshots)</h3>
        <div className="ml-auto flex items-center gap-1 text-[11px] text-text-muted">
          <kbd className="rounded border border-border px-1.5 py-0.5">←</kbd>
          <kbd className="rounded border border-border px-1.5 py-0.5">→</kbd>
          <span>navigate</span>
          {onClose && (
            <>
              <kbd className="rounded border border-border px-1.5 py-0.5 ml-2">Esc</kbd>
              <span>close</span>
            </>
          )}
        </div>
      </div>
      <div
        ref={setContainerRef}
        className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide"
        onKeyDown={handleKeyDown}
        role="listbox"
        aria-label="Screenshot filmstrip"
      >
        {screenshots.map((shot, idx) => (
          <button
            key={shot.evidenceId}
            type="button"
            onClick={() => onIndexChange(idx)}
            className={cn(
              "relative flex-shrink-0 w-40 rounded-control border-2 overflow-hidden transition-all",
              "focus:outline-none focus:ring-2 focus:ring-accent focus:border-transparent",
              idx === currentIndex
                ? "border-accent shadow-lg ring-2 ring-accent"
                : "border-border-subtle hover:border-border",
            )}
            role="option"
            aria-selected={idx === currentIndex}
            aria-label={`${shot.title} — ${idx + 1} of ${screenshots.length}`}
          >
            <div className="screenshot-checkerboard aspect-video relative overflow-hidden">
              <img
                src={`/api/evidence/${encodeURIComponent(shot.evidenceId)}/content`}
                alt={shot.title}
                loading="lazy"
                className="h-full w-full object-contain"
              />
              {idx === currentIndex && (
                <div className="absolute inset-0 bg-accent/10 pointer-events-none" />
              )}
            </div>
            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-[var(--overlay-strong)] to-transparent p-1.5 text-[10px] text-[var(--on-accent)]">
              <RelativeTime iso={shot.timestamp} />
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}