import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CrawlSafetySchema } from "@shared/schemas";
import { SafetyPolicyFields } from "@/features/crawl-configuration/SafetyPolicyFields";
import { AuthenticationFields } from "@/features/crawl-configuration/AuthenticationFields";

afterEach(cleanup);

it("warns that allowing mutations without verification still blocks requests", () => {
  const onChange = vi.fn();
  const value = CrawlSafetySchema.parse({ httpMutationPolicy: "allow", testEnvironmentConfirmed: true });
  const { rerender } = render(<SafetyPolicyFields value={value} onChange={onChange} />);
  expect(screen.getByRole("status")).toHaveTextContent("remain blocked");
  fireEvent.click(screen.getByRole("button", { name: "Add endpoint exception" }));
  const updated = onChange.mock.calls[0][0];
  expect(updated.allowHttpMutations).toEqual([{ method: "POST", endpoint: "", reason: "" }]);
  rerender(<SafetyPolicyFields value={{ ...updated, verificationLevel: "MEDIUM" }} onChange={onChange} />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Exception 1 path"), { target: { value: "/api/auth/login" } });
  expect(onChange.mock.lastCall?.[0].allowHttpMutations[0].endpoint).toBe("/api/auth/login");
  fireEvent.click(screen.getByRole("button", { name: "Remove exception 1" }));
  expect(onChange.mock.lastCall?.[0].allowHttpMutations).toEqual([]);
});

it("collects replay references and environment variable names, never a raw token", () => {
  const onChange = vi.fn();
  const { rerender } = render(<AuthenticationFields value={{ mode: "replay", storageStatePath: "auth/state.json" }} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText("Session storage path (optional)"), { target: { value: "auth/session.json" } });
  expect(onChange.mock.lastCall?.[0]).toEqual({ mode: "replay", storageStatePath: "auth/state.json", sessionStoragePath: "auth/session.json" });
  rerender(<AuthenticationFields value={{ mode: "api-token" }} onChange={onChange} />);
  expect(screen.queryByLabelText("Saved authentication state path")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Token environment variable name"), { target: { value: "TEST_APP_TOKEN" } });
  expect(onChange.mock.lastCall?.[0]).toEqual({ mode: "api-token", tokenEnvVar: "TEST_APP_TOKEN" });
  expect(screen.getByText(/Never enter credentials or token values/)).toBeInTheDocument();
});
