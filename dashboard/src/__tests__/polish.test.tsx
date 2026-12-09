import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { PageHeader } from "@/components/common/PageHeader";
import { FindingsTrend } from "@/components/data-display/FindingsTrend";
afterEach(cleanup);
it("exposes selected appearance and changes it without a native select", () => {
 const change = vi.fn();
 render(<SegmentedControl label="Theme" value="dark" options={["dark", "light"]} onChange={change} />);
 expect(screen.getByRole("button", { name: "Theme: dark" })).toHaveAttribute("aria-pressed", "true");
 fireEvent.click(screen.getByRole("button", { name: "Theme: light" }));
 expect(change).toHaveBeenCalledWith("light");
});
it("gives routes a clear heading and honest missing-history state", () => {
 render(<MemoryRouter><PageHeader title="Overview" description="Real crawl activity" /><FindingsTrend findings={[]} /></MemoryRouter>);
 expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Overview");
 expect(screen.getByText(/another day/)).toBeVisible();
});

// A row's keyboard shortcut must not swallow a nested action button.
it("opens a data row with Space while preserving nested actions", async () => {
  const { DataTable } = await import("@/components/data-display/DataTable");
  const open = vi.fn();
  const action = vi.fn();
  render(<DataTable data={[{ name: "Session" }]} columns={[{ accessorKey: "name", header: "Session" }, { id: "action", header: "Action", cell: () => <button onClick={action}>Inspect</button> }]} onRowClick={open} />);
  const row = screen.getByText("Session", { selector: "td" }).closest("tr")!;
  fireEvent.keyDown(row, { key: " " });
  expect(open).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole("button", { name: "Inspect" }), { key: "Enter" });
  expect(open).toHaveBeenCalledTimes(1);
});

it("shows a real metric without rendering an inert action", async () => {
  const { MetricCard } = await import("@/components/common/MetricCard");
  render(<MetricCard label="Failed" value={0} secondary="of 5 sessions" tone="danger" />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText("of 5 sessions")).toBeVisible();
  expect(screen.getByText("0")).toHaveStyle({ color: "var(--text-primary)" });
});
