import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FindingsPage } from "@/features/findings/FindingsPage";
import { ReportsPage } from "@/features/reports/ReportsPage";
import { dashboardApi } from "@/services/api/client";

vi.mock("@/services/api/client", () => ({
  dashboardApi: {
    listCrawls: vi.fn(),
    listFindings: vi.fn(),
    listReports: vi.fn(),
    patchFindingStatus: vi.fn(),
    createReport: vi.fn(),
  },
}));

const sessions = [
  { id: "sess_one", projectId: "proj_one", projectName: "First app", createdAt: "2026-12-10T10:00:00Z", state: "completed" },
  { id: "sess_two", projectId: "proj_two", projectName: "Second app", createdAt: "2026-12-11T10:00:00Z", state: "completed" },
];

function Location() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(path: string, page: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/findings" element={page} />
          <Route path="/reports" element={page} />
        </Routes>
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(dashboardApi.listCrawls).mockResolvedValue({ items: sessions, total: sessions.length } as Awaited<ReturnType<typeof dashboardApi.listCrawls>>);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows only reports from the selected crawl and preselects it for generation", async () => {
  vi.mocked(dashboardApi.listReports).mockResolvedValue({ items: [
    { id: "rep_one", title: "First report", sessionId: "sess_one", projectId: "proj_one", format: "html", reportType: "technical", status: "ready", createdAt: "2026-12-10T11:00:00Z" },
    { id: "rep_two", title: "Second report", sessionId: "sess_two", projectId: "proj_two", format: "html", reportType: "technical", status: "ready", createdAt: "2026-12-11T11:00:00Z" },
  ], total: 2 } as Awaited<ReturnType<typeof dashboardApi.listReports>>);

  await act(async () => { renderPage("/reports?sessionId=sess_one", <ReportsPage />); });
  expect(await screen.findByText("First report")).toBeInTheDocument();
  expect(screen.queryByText("Second report")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Generate Report" }));
  expect(screen.getByRole("combobox", { name: "Session" })).toHaveValue("sess_one");
});

it("keeps the crawl filter when selecting a finding", async () => {
  vi.mocked(dashboardApi.listFindings).mockResolvedValue({ items: [{
    id: "finding_one", sessionId: "sess_one", projectId: "proj_one", title: "Login error", summary: "Login failed",
    severity: "HIGH", platform: "web", triageStatus: "open", detectedAt: "2026-12-10T11:00:00Z",
    confidence: "LOW", failureClass: "inconclusive", certainty: "hypothesis", findingStatus: "NEW", analysisLevel: "L1",
    observedFacts: [], inferredNotes: [], evidenceRefs: [], description: "", impact: "", detectionMethod: "",
    remediation: "", elementKey: "", elementName: "", elementRole: "", category: "application-error", confirmed: false,
  }], total: 1 } as Awaited<ReturnType<typeof dashboardApi.listFindings>>);

  renderPage("/findings?sessionId=sess_one", <FindingsPage />);
  const titles = await screen.findAllByText("Login error");
  fireEvent.click(titles[0]!);
  await waitFor(() => {
    expect(screen.getByTestId("location")).toHaveTextContent("sessionId=sess_one");
    expect(screen.getByTestId("location")).toHaveTextContent("detailId=finding_one");
  });
  expect(dashboardApi.listFindings).toHaveBeenCalledWith({ sessionId: "sess_one" });
});
