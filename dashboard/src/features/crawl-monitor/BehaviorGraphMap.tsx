import { useMemo } from "react";
import { Background, Controls, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { EmptyState } from "@/components/common/States";
import type { BehaviorGraphData } from "@shared/types";

function getShortLabel(location: string): string {
  try {
    const u = new URL(location);
    return `${u.pathname}${u.search}${u.hash}` || "/";
  } catch {
    return location;
  }
}

export function BehaviorGraphMap({
  graph,
  onSelectNode,
}: {
  graph?: BehaviorGraphData;
  onSelectNode?: (node: BehaviorGraphData["nodes"][number]) => void;
}) {
  const nodes: Node[] = useMemo(() => {
    if (!graph) return [];
    const cols = 3;
    return graph.nodes.map((n, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const borderColor =
        n.maxSeverity === "CRITICAL" || n.maxSeverity === "HIGH"
          ? "var(--status-danger-fg)"
          : n.findingsCount > 0
            ? "var(--status-warning-fg)"
            : "var(--accent-fg)";
      return {
        id: n.id,
        position: { x: col * 270 + 20, y: row * 140 + 20 },
        data: {
          label: (
            <div className="text-left text-[11px]">
              <div className="truncate font-mono font-semibold text-text-primary max-w-[200px]" title={n.location}>
                {getShortLabel(n.location)}
              </div>
              <div className="mt-1 text-[10px] text-text-secondary tabular-nums">
                {n.interactiveCount} interactive · {n.findingsCount} findings
              </div>
            </div>
          ),
        },
        style: {
          background: "var(--bg-surface-raised)",
          color: "var(--text-primary)",
          border: `1.5px solid ${borderColor}`,
          borderRadius: "8px",
          padding: "8px 10px",
          width: 230,
        },
      };
    });
  }, [graph]);

  const edges: Edge[] = useMemo(() => {
    if (!graph) return [];
    return graph.edges.map((e) => ({
      id: e.id,
      source: e.from,
      target: e.to,
      label: e.actionLabel,
      animated: false,
      style: {
        stroke: e.outcome === "FAIL" ? "var(--status-danger-fg)" : "var(--accent-fg)",
      },
      labelStyle: { fill: "var(--text-secondary)", fontSize: 10 },
    }));
  }, [graph]);

  if (!graph || graph.nodes.length === 0) {
    return (
      <EmptyState
        title="No behavior graph recorded"
        description="Discovered screens, routes, and observed transitions will appear here as the crawl explores the application."
      />
    );
  }

  return (
    <div className="h-[460px] w-full overflow-hidden rounded-card border border-border-subtle bg-sunken">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        onNodeClick={(_evt, node) => {
          const found = graph.nodes.find((n) => n.id === node.id);
          if (found) onSelectNode?.(found);
        }}
      >
        <Background />
        <Controls />
      </ReactFlow>
    </div>
  );
}
