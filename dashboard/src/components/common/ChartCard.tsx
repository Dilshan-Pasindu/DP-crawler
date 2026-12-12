import type { ReactNode } from "react";
export function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return <section className="rounded-card border border-border-subtle bg-surface p-5"><header className="mb-4"><h2 className="text-sm font-semibold">{title}</h2>{subtitle && <p className="mt-1 text-xs text-text-muted">{subtitle}</p>}</header>{children}</section>;
}
