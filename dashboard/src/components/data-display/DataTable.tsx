import { useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/utils/cn";

export function DataTable<T extends object>({
  data,
  columns,
  onRowClick,
  selectedRowIndex,
  ariaLabel = "Data table",
}: {
  data: T[];
  columns: ColumnDef<T, any>[];
  onRowClick?: (row: T, index: number) => void;
  selectedRowIndex?: number;
  ariaLabel?: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div tabIndex={0} role="region" aria-label={`${ariaLabel} scroll area`} className="overflow-x-auto rounded-card border border-border-subtle bg-surface">
      <table className="w-full border-collapse text-left text-xs" aria-label={ariaLabel}>
        <thead className="sticky top-0 z-10 border-b border-border-subtle bg-surface-raised text-[11px] font-semibold tracking-normal text-text-muted">
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((header) => {
                const canSort = header.column.getCanSort();
                const sorted = header.column.getIsSorted();
                return (
                  <th
                    key={header.id}
                    style={{ padding: "var(--cell-py) var(--cell-px)" }}
                    className="whitespace-nowrap"
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="group inline-flex items-center gap-1 hover:text-text-primary"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sorted === "asc" ? (
                          <ArrowUp className="h-3 w-3" />
                        ) : sorted === "desc" ? (
                          <ArrowDown className="h-3 w-3" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60" />
                        )}
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {table.getRowModel().rows.map((row, idx) => (
            <tr
              key={row.id}
              onClick={() => onRowClick?.(row.original, idx)}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && onRowClick) {
                  e.preventDefault();
                  onRowClick(row.original, idx);
                }
              }}
              style={{ height: "var(--row-height)" }}
              className={cn(
                "transition-colors",
                onRowClick ? "cursor-pointer hover:bg-surface-raised" : "",
                selectedRowIndex === idx ? "bg-surface-raised ring-1 ring-inset ring-accent" : ""
              )}
            >
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} style={{ padding: "var(--cell-py) var(--cell-px)" }} className="align-middle">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
