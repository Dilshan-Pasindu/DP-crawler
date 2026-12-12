import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InputRequestModal, type InputRequest } from "@/components/ui/InputRequestModal";
import { LiveRegionProvider } from "@/components/ui/LiveRegion";
import { dashboardApi } from "@/services/api/client";

describe("InputRequestModal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders dynamic login fields and submits string values including checkboxes", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onSkip = vi.fn().mockResolvedValue(undefined);
    const request: InputRequest = {
      requestId: "req_login_1",
      sessionId: "sess_1",
      elementKey: "form_login",
      gateType: "login",
      prompt: "Please sign in to continue crawling",
      timeoutMs: 300000,
      allowSkip: true,
      createdAt: new Date().toISOString(),
      status: "pending",
      fields: [
        { name: "email", label: "Work Email", type: "email", required: true, sensitive: false },
        { name: "password", label: "Password", type: "password", required: true, sensitive: true },
        { name: "remember", label: "Remember me", type: "checkbox", required: false, sensitive: false },
      ],
    };

    render(
      <LiveRegionProvider>
        <InputRequestModal
          request={request}
          open={true}
          onClose={() => {}}
          onSubmit={onSubmit}
          onSkip={onSkip}
        />
      </LiveRegionProvider>
    );

    const emailInput = screen.getByLabelText(/Work Email/i);
    const passwordInput = screen.getByLabelText(/Password/i);
    const rememberCheckbox = screen.getByRole("checkbox");

    fireEvent.change(emailInput, { target: { value: "tester@example.com" } });
    fireEvent.change(passwordInput, { target: { value: "SecretPass123!" } });
    fireEvent.click(rememberCheckbox);

    const submitBtn = screen.getByRole("button", { name: /^Submit$/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        email: "tester@example.com",
        password: "SecretPass123!",
        remember: "true",
      });
    });
  });

  it("submits placeholder-derived field names containing dots and spaces without dot-path mangling", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const request: InputRequest = {
      requestId: "req_dots_1",
      sessionId: "sess_1",
      elementKey: "form_signup",
      gateType: "login",
      prompt: "Please log in to continue",
      timeoutMs: 300000,
      allowSkip: true,
      createdAt: new Date().toISOString(),
      status: "pending",
      fields: [
        { name: "e.g. Jane Doe", label: "e.g. Jane Doe", type: "text", required: true, sensitive: false },
        { name: "e.g. jane.doe@example.com", label: "e.g. jane.doe@example.com", type: "email", required: true, sensitive: false },
        { name: "date", label: "date", type: "date", required: false, sensitive: false },
      ],
    };

    render(
      <LiveRegionProvider>
        <InputRequestModal
          request={request}
          open={true}
          onClose={() => {}}
          onSubmit={onSubmit}
          onSkip={vi.fn().mockResolvedValue(undefined)}
        />
      </LiveRegionProvider>
    );

    fireEvent.change(screen.getByLabelText(/e\.g\. Jane Doe/i), { target: { value: "Nimal" } });
    fireEvent.change(screen.getByLabelText(/e\.g\. jane\.doe@example\.com/i), { target: { value: "nimal@medicare.com" } });
    fireEvent.change(screen.getByLabelText(/^date$/i), { target: { value: "2026-12-06" } });

    fireEvent.click(screen.getByRole("button", { name: /^Submit$/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        "e.g. Jane Doe": "Nimal",
        "e.g. jane.doe@example.com": "nimal@medicare.com",
        date: "2026-12-06",
      });
    });
  });

  it("omits Content-Type application/json on bodyless POST calls like cancelCrawl and skipInputRequest", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ success: true, data: { success: true }, correlationId: "c1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    await dashboardApi.cancelCrawl("sess_1");
    await dashboardApi.skipInputRequest("sess_1", "req_1");

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    for (const call of fetchSpy.mock.calls) {
      const headers = (call[1]?.headers ?? {}) as Record<string, string>;
      expect(headers["Content-Type"]).toBeUndefined();
    }
  });
});
