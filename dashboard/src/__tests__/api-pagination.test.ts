import { afterEach, expect, it, vi } from "vitest";
import { dashboardApi } from "@/services/api/client";

afterEach(() => vi.unstubAllGlobals());
it("includes later API pages and keeps session filters", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: { items: [{ id: "first" }], total: 2, pageSize: 1 } })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: { items: [{ id: "second" }], total: 2, pageSize: 1 } })));
  vi.stubGlobal("fetch", fetchMock);
  const result = await dashboardApi.listFindings({ sessionId: "session-a" });
  expect(result.items.map(item => item.id)).toEqual(["first", "second"]);
  expect(result.total).toBe(2);
  const secondUrl = new URL(fetchMock.mock.calls[1][0], "http://localhost");
  expect(secondUrl.searchParams.get("sessionId")).toBe("session-a");
  expect(secondUrl.searchParams.get("page")).toBe("2");
});
it("does not present incomplete results as the full collection", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: { items: [{ id: "first" }], total: 2, pageSize: 1 } })))
    .mockRejectedValueOnce(new Error("Connection lost")));
  await expect(dashboardApi.listFindings()).rejects.toThrow("Connection lost");
});
