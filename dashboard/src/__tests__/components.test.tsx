import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  CapabilityBadge,
  ObservedBadge,
  RedactedValue,
  SeverityBadge,
  StatusBadge,
} from "@/components/common/Badges";
import {
  EmptyState,
  ErrorState,
  NotVerifiedState,
  PartialDataBanner,
  UnsupportedState,
} from "@/components/common/States";

describe("Dashboard Shared Components", () => {
  it("renders status, severity, capability, redacted, and observed/inferred badges with text labels", () => {
    render(
      <div>
        <StatusBadge state="running" />
        <SeverityBadge severity="CRITICAL" />
        <CapabilityBadge state="unsupported" reason="Not implemented on host" />
        <CapabilityBadge state="not_verified" reason="Needs Windows host" />
        <RedactedValue />
        <ObservedBadge kind="observed" />
        <ObservedBadge kind="inferred" />
      </div>
    );

    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("Critical")).toBeInTheDocument();
    expect(screen.getByText("Unsupported")).toBeInTheDocument();
    expect(screen.getByText("Not verified")).toBeInTheDocument();
    expect(screen.getByText("Redacted")).toBeInTheDocument();
    expect(screen.getByText("Observed")).toBeInTheDocument();
    expect(screen.getByText("Inferred")).toBeInTheDocument();
  });

  it("renders universal states honestly", () => {
    render(
      <div>
        <EmptyState title="Nothing here" description="Create a project first." />
        <ErrorState message="Request failed" correlationId="err_abc123" />
        <UnsupportedState title="Map" reason="No navigation graph" />
        <NotVerifiedState title="Level 2" reason="No API key" />
        <PartialDataBanner message="Partial data captured" />
      </div>
    );

    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByText("Request failed")).toBeInTheDocument();
    expect(screen.getByText(/err_abc123/)).toBeInTheDocument();
    expect(screen.getByText("Map — Unsupported")).toBeInTheDocument();
    expect(screen.getByText("Level 2 — Not verified")).toBeInTheDocument();
    expect(screen.getByText("Partial data captured")).toBeInTheDocument();
  });
});
