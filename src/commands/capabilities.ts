/**
 * Capabilities Command
 * Shows supported adapter capabilities and availability
 */

import type { AdapterRegistry } from "../adapters/registry.js";
import type { AdapterKind } from "../model/index.js";

export interface AdapterCapabilityInfo {
  readonly kind: AdapterKind;
  readonly platform: string;
  readonly version: string;
  readonly available: boolean;
  readonly details: readonly string[];
  readonly capabilities: Record<string, boolean>;
  readonly safetyProtections: readonly { readonly name: string; readonly active: boolean; readonly required: boolean; readonly reason?: string }[];
}

export interface CapabilitiesResult {
  readonly adapters: readonly AdapterCapabilityInfo[];
  readonly recommended: readonly AdapterKind[];
}

export async function runCapabilitiesCommand(
  registry: AdapterRegistry,
  targetAdapter?: AdapterKind
): Promise<CapabilitiesResult> {
  const kinds = targetAdapter ? [targetAdapter] : registry.listKinds();
  const adapters: AdapterCapabilityInfo[] = [];

  for (const kind of kinds) {
    const adapter = registry.get(kind);
    if (!adapter) {
      adapters.push({
        kind,
        platform: "unknown",
        version: "unknown",
        available: false,
        details: [`Adapter "${kind}" not registered`],
        capabilities: {},
        safetyProtections: [],
      });
      continue;
    }

    const info = adapter.info;
    let available = false;
    let details: string[] = [];

    try {
      const check = await adapter.checkAvailability({
        id: `capabilities-probe-${kind}`,
        platform: info.platform,
        adapter: kind,
        entryPoint: info.platform === "web" ? "http://localhost:0" : "",
        safety: {
          confirmRemote: false,
          allowDestructive: false,
          allowedOrigins: [],
        },
      } as any);
      available = check.available;
      details = [...check.details];
    } catch (err) {
      available = false;
      details = [`Availability check failed: ${err instanceof Error ? err.message : String(err)}`];
    }

    // Get safety coverage
    let safetyProtections: AdapterCapabilityInfo["safetyProtections"] = [];
    try {
      // This would require opening a session, so we'll skip for now
      // In practice, we'd need a lighter check
    } catch {
      // Ignore
    }

    adapters.push({
      kind,
      platform: info.platform,
      version: info.version,
      available,
      details,
      capabilities: {
        discovery: info.capabilities.discovery,
        invoke: info.capabilities.invoke,
        setValue: info.capabilities.setValue,
        toggle: info.capabilities.toggle,
        select: info.capabilities.select,
        expand: info.capabilities.expand,
        collapse: info.capabilities.collapse,
        focus: info.capabilities.focus,
        keyboard: info.capabilities.keyboard,
        pointer: info.capabilities.pointer,
        scrolling: info.capabilities.scrolling,
        screenshots: info.capabilities.screenshots,
        accessibilityEvents: info.capabilities.accessibilityEvents,
        networkObservation: info.capabilities.networkObservation,
        processMonitoring: info.capabilities.processMonitoring,
        stateRestore: info.capabilities.stateRestore,
      },
      safetyProtections,
    });
  }

  // Determine recommended adapters (available ones)
  const recommended = adapters.filter((a) => a.available).map((a) => a.kind);

  return { adapters, recommended };
}