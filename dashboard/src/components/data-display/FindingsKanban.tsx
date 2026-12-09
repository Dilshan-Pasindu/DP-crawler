import { useState, useCallback } from "react";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/utils/cn";
import { SeverityBadge, ConfidenceMeter, PlatformChip } from "@/components/common/Badges";
import { RelativeTime } from "@/components/common/States";
import { dashboardApi } from "@/services/api/client";
import type { DashboardFindingRecord, FindingTriageStatus } from "@shared/types";

const STATUS_COLUMNS: Array<{ id: FindingTriageStatus; label: string; icon: string }> = [
  { id: "open", label: "Open", icon: "🔴" },
  { id: "acknowledged", label: "Acknowledged", icon: "🟡" },
  { id: "resolved", label: "Resolved", icon: "🟢" },
  { id: "false_positive", label: "False Positive", icon: "⚪" },
  { id: "wont_fix", label: "Won't Fix", icon: "🚫" },
];

interface KanbanCardProps {
  finding: DashboardFindingRecord;
  onClick: () => void;
  onTriageChange: (id: string, status: FindingTriageStatus) => void;
}

function KanbanCard({ finding, onClick, onTriageChange }: KanbanCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full rounded-control border border-border-subtle bg-surface p-3 text-xs transition-colors",
        "hover:bg-surface-raised hover:border-border",
        "focus:outline-none focus:ring-2 focus:ring-accent",
      )}
    >
      <div className="flex items-start gap-2 mb-2">
        <SeverityBadge severity={finding.severity} />
        <ConfidenceMeter level={finding.confidence} />
      </div>
      <h3 className="font-medium text-text-primary mb-1 line-clamp-2">{finding.title}</h3>
      <p className="text-[11px] text-text-secondary line-clamp-2 mb-2">{finding.summary}</p>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
        <PlatformChip platform={finding.platform} />
        <RelativeTime iso={finding.detectedAt} />
        <span className="font-mono text-text-muted">#{finding.id.slice(0, 8)}</span>
      </div>
    </button>
  );
}

interface SortableKanbanCardProps {
  finding: DashboardFindingRecord;
  onClick: () => void;
  onTriageChange: (id: string, status: FindingTriageStatus) => void;
}

function SortableKanbanCard({ finding, onClick, onTriageChange }: SortableKanbanCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: finding.id });

  const style = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      <KanbanCard finding={finding} onClick={onClick} onTriageChange={onTriageChange} />
    </div>
  );
}

interface FindingsKanbanProps {
  findings: DashboardFindingRecord[];
  onFindingSelect: (finding: DashboardFindingRecord) => void;
  onTriageChange: (id: string, status: FindingTriageStatus) => void;
  selectedFinding?: DashboardFindingRecord | null;
  className?: string;
}

export function FindingsKanban({
  findings,
  onFindingSelect,
  onTriageChange,
  selectedFinding,
  className,
}: FindingsKanbanProps) {
  const qc = useQueryClient();
  const [collapsedColumns, setCollapsedColumns] = useState<Set<string>>(new Set());

  const triageMut = useMutation({
    mutationFn: ({ id, triageStatus }: { id: string; triageStatus: FindingTriageStatus }) =>
      dashboardApi.patchFindingStatus(id, triageStatus),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["findings"] });
    },
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const activeData = active.data.current as { columnId: string } | undefined;
      const overData = over.data.current as { columnId: string } | undefined;

      if (activeData && overData && activeData.columnId !== overData.columnId) {
        // Cross-column drop - update triage status
        const newStatus = overData.columnId as FindingTriageStatus;
        onTriageChange(String(active.id), newStatus);
      }
    },
    [onTriageChange]
  );

  const columns = STATUS_COLUMNS.map((col) => {
    const columnFindings = findings.filter((f) => f.triageStatus === col.id);
    const isCollapsed = collapsedColumns.has(col.id);
    return { ...col, items: columnFindings, isCollapsed };
  });

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <div className={cn("flex gap-4 overflow-x-auto pb-4", className)}>
        {columns.map((col) => (
          <div key={col.id} className="flex-shrink-0 w-72 flex flex-col">
            <div
              onClick={() => setCollapsedColumns((prev) => new Set([...prev].filter((c) => c !== col.id)))}
              className="flex items-center justify-between px-3 py-2.5"
            >
              <div className="flex items-center gap-2">
                <span className="text-lg">{col.icon}</span>
                <span className="font-semibold text-text-primary">{col.label}</span>
                <span className="inline-flex items-center justify-center rounded-full bg-accent/20 text-accent px-2 py-0.5 text-[10px] font-mono tabular-nums">
                  {col.items.length}
                </span>
              </div>
              {col.items.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCollapsedColumns((prev) => {
                      const next = new Set(prev);
                      next.has(col.id) ? next.delete(col.id) : next.add(col.id);
                      return next;
                    });
                  }}
                  className="p-0.5 text-text-muted hover:text-text-primary"
                  aria-label={col.isCollapsed ? "Expand column" : "Collapse column"}
                >
                  {col.isCollapsed ? "▼" : "▲"}
                </button>
              )}
            </div>

            {!col.isCollapsed ? (
              <SortableContext items={col.items.map((f) => f.id)} strategy={verticalListSortingStrategy}>
                <div className="flex-1 overflow-y-auto space-y-2 px-2 pb-4" role="list" aria-label={`${col.label} findings`}>
                  {col.items.map((finding) => (
                    <SortableKanbanCard
                      key={finding.id}
                      finding={finding}
                      onClick={() => onFindingSelect(finding)}
                      onTriageChange={(id, status) => triageMut.mutate({ id, triageStatus: status })}
                    />
                  ))}
                  {col.items.length === 0 && (
                    <div className="h-8 rounded-control border-2 border-dashed border-border-subtle flex items-center justify-center text-[11px] text-text-muted">
                      Drop here
                    </div>
                  )}
                </div>
              </SortableContext>
            ) : (
              <div className="flex-1 border-t border-dashed border-border-subtle" />
            )}
          </div>
        ))}
      </div>
    </DndContext>
  );
}