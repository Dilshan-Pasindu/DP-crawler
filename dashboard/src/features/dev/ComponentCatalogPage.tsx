import { PageHeader } from "@/components/common/PageHeader";
import {
  CapabilityBadge,
  ConfidenceMeter,
  ObservedBadge,
  PlatformChip,
  RedactedValue,
  SeverityBadge,
  StatusBadge,
} from "@/components/common/Badges";
import { EmptyState, ErrorState, NotVerifiedState, PartialDataBanner, UnsupportedState } from "@/components/common/States";

export function ComponentCatalogPage() {
  return (
    <div className="space-y-6">
      <PageHeader title={<> Component Catalog (Dev Only) </>} description={<> Shared design-system primitives and universal states. </>} />

      <section className="space-y-2 rounded-card border border-border-subtle bg-surface p-4">
        <h2 className="text-sm font-semibold">Badges & Indicators</h2>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge state="queued" />
          <StatusBadge state="running" />
          <StatusBadge state="completed" />
          <StatusBadge state="failed" />
          <StatusBadge state="cancelled" />
          <SeverityBadge severity="CRITICAL" />
          <SeverityBadge severity="HIGH" />
          <SeverityBadge severity="MEDIUM" />
          <SeverityBadge severity="LOW" />
          <SeverityBadge severity="INFO" />
          <CapabilityBadge state="supported" />
          <CapabilityBadge state="not_verified" />
          <CapabilityBadge state="unsupported" />
          <PlatformChip platform="web" />
          <PlatformChip platform="electron" />
          <ConfidenceMeter level="HIGH" />
          <RedactedValue />
          <ObservedBadge kind="observed" />
          <ObservedBadge kind="inferred" />
        </div>
      </section>

      <section className="space-y-3">
        <EmptyState title="Empty State" description="Shown when no records exist yet." />
        <ErrorState message="Sample error with correlation ID" correlationId="err_demo1234" />
        <UnsupportedState title="Feature" reason="Platform adapter does not support this capability." />
        <NotVerifiedState title="Capability" reason="Exists in code; not verified on this host." />
        <PartialDataBanner message="Screenshots captured; network monitoring unavailable." />
      </section>
    </div>
  );
}
