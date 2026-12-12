import { useEffect } from "react";
import { X, GripVertical } from "lucide-react";
import { useUiStore } from "@/stores/ui-store";
import { CopyButton } from "@/components/common/States";
import { Panel, PanelResizeHandle, PanelGroup } from "react-resizable-panels";

export function DetailsPanel() {
  const open = useUiStore((s) => s.detailsOpen);
  const selection = useUiStore((s) => s.detailsSelection);
  const close = useUiStore((s) => s.closeDetails);

  const size = useUiStore((s) => s.detailsPanelSize);
  const setDetailsPanelSize = useUiStore((s) => s.setDetailsPanelSize);

  // Initialize size from localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem("dp-crawler-details-panel-size");
      if (stored) {
        const parsed = parseInt(stored, 10);
        if (!isNaN(parsed) && parsed >= 240 && parsed <= 600) {
          setDetailsPanelSize(parsed);
        }
      }
    } catch {
      // Ignore
    }
  }, [setDetailsPanelSize]);

  const handleResize = (sizes: number[]) => {
    const newSize = sizes[0];
    setDetailsPanelSize(newSize);
    try {
      localStorage.setItem("dp-crawler-details-panel-size", String(newSize));
    } catch {
      // Ignore
    }
  };

  if (!open || !selection) return null;

  return (
    <PanelGroup
      direction="horizontal"
      className="min-w-0"
      onLayout={handleResize}
    >
      <Panel minSize={240} maxSize={600} defaultSize={size ?? 384}>
        <aside
          aria-label="Details inspector"
          className="flex h-full flex-col border-l border-border-subtle bg-surface"
        >
          <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                {selection.kind} details
              </div>
              <GripVertical className="h-4 w-4 text-text-muted hover:text-text-primary cursor-col-resize" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-1 font-mono text-xs text-text-primary">
              <span className="truncate max-w-[210px]">{selection.id}</span>
              <CopyButton value={selection.id} />
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Close details panel"
              className="rounded-control p-1 text-text-muted hover:bg-surface-raised hover:text-text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 text-xs">
            <pre className="whitespace-pre-wrap break-words rounded-card border border-border-subtle bg-sunken p-3 font-mono text-[11px] text-text-secondary">
              {JSON.stringify(selection.payload ?? { id: selection.id }, null, 2)}
            </pre>
          </div>
        </aside>
      </Panel>
      <PanelResizeHandle className="relative w-px bg-border hover:bg-border-default cursor-col-resize">
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-8 w-1 items-center justify-center">
          <div className="h-full w-px bg-border-default" />
        </div>
      </PanelResizeHandle>
    </PanelGroup>
  );
}
