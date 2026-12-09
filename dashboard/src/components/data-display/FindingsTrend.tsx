import { ChartCard } from "@/components/common/ChartCard";
import type { DashboardFindingRecord } from "@shared/types";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
export function FindingsTrend({ findings }: { findings: DashboardFindingRecord[] }) {
  const days = new Map<string, number>();
  for (const finding of findings) {
    const day = finding.detectedAt.slice(0, 10);
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  const data = [...days].sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([date, count]) => ({ date, count }));
  return <ChartCard title="Findings over time" subtitle="Recorded detection dates · most recent 30 days with findings">
    {data.length < 2 ? <p className="py-12 text-sm text-text-secondary">Run inspections on another day to see a meaningful trend.</p> : <>
      <div className="h-52" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><BarChart data={data}><CartesianGrid vertical={false} stroke="var(--border-subtle)" /><XAxis dataKey="date" tick={{ fill: "var(--text-muted)", fontSize: 12 }} /><YAxis allowDecimals={false} tick={{ fill: "var(--text-muted)", fontSize: 12 }} /><Tooltip contentStyle={{ background: "var(--bg-surface)", borderColor: "var(--border-default)", color: "var(--text-primary)" }} /><Bar dataKey="count" name="Findings" fill="var(--chart-1)" maxBarSize={32} isAnimationActive={false} /></BarChart></ResponsiveContainer></div>
      <details className="mt-3 text-xs text-text-secondary"><summary className="cursor-pointer">View chart data</summary><table className="mt-2 w-full"><caption className="sr-only">Findings by detection date</caption><thead><tr><th>Date</th><th>Findings</th></tr></thead><tbody>{data.map(d => <tr key={d.date}><td>{d.date}</td><td>{d.count}</td></tr>)}</tbody></table></details>
    </>}
  </ChartCard>;
}
