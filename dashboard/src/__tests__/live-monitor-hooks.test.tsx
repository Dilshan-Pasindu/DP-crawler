import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { LiveMonitorPage } from "@/features/crawl-monitor/LiveMonitorPage";

vi.mock("@/services/websocket/crawl-ws", () => ({
  connectCrawlSocket: () => () => {},
}));

vi.mock("@/services/api/client", () => ({
  dashboardApi: {
    getCrawl: vi.fn().mockResolvedValue({
      id: "sess_hooks_1",
      projectId: "proj_1",
      projectName: "Demo App",
      platform: "web",
      targetEntryPoint: "http://127.0.0.1:4173",
      state: "running",
      startedAt: new Date().toISOString(),
      kpis: {
        pagesDiscovered: 1,
        elementsInspected: 0,
        actionsExecuted: 0,
        screenshotsCaptured: 0,
        findingsCount: 0,
        networkRequests: 0,
        failedRequests: 0,
      },
    }),
    listSessionEvidence: vi.fn().mockResolvedValue({ items: [] }),
    listFindings: vi.fn().mockResolvedValue({ items: [] }),
    listReports: vi.fn().mockResolvedValue({ items: [] }),
    listSessionNetwork: vi.fn().mockResolvedValue({ items: [] }),
    getCrawlGraph: vi.fn().mockResolvedValue({ nodes: [], edges: [] }),
    listInputRequests: vi.fn().mockResolvedValue({ items: [] }),
    getCrawlEvents: vi.fn().mockResolvedValue({ events: [] }),
    cancelCrawl: vi.fn().mockResolvedValue({ ok: true }),
    skipInputRequest: vi.fn().mockResolvedValue({ ok: true }),
  },
}));

describe("LiveMonitorPage hook stability", () => {
  it("transitions cleanly from loading skeleton to loaded monitor view without hook-order errors", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/crawls/sess_hooks_1"]}>
          <Routes>
            <Route path="/crawls/:sessionId" element={<LiveMonitorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Demo App")).toBeInTheDocument();
    });
  });
});
