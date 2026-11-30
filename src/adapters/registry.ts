import type { AdapterKind, PlatformAdapter } from "../model/index.js";
import { ElectronCdpAdapter } from "./electron/cdp.js";
import { JavaAccessBridgeAdapter } from "./java/jab.js";
import { MacosAxAdapter } from "./macos/ax.js";
import { TauriWebViewAdapter } from "./tauri/tauri-adapter.js";
import { PlaywrightWebAdapter } from "./web/playwright.js";
import { WindowsUiaAdapter } from "./windows/uia.js";

/**
 * Registry decoupling the shared brain and CLI from concrete platform adapters.
 */
export class AdapterRegistry {
  private readonly adapters = new Map<AdapterKind, PlatformAdapter>();

  register(adapter: PlatformAdapter): void {
    this.adapters.set(adapter.info.kind, adapter);
  }

  get(kind: AdapterKind): PlatformAdapter | undefined {
    return this.adapters.get(kind);
  }

  require(kind: AdapterKind): PlatformAdapter {
    const adapter = this.adapters.get(kind);
    if (adapter === undefined) {
      throw new Error(
        `Adapter "${kind}" is not registered or not yet implemented in this build.`,
      );
    }
    return adapter;
  }

  listKinds(): AdapterKind[] {
    return [...this.adapters.keys()];
  }
}

/**
 * Creates the default AdapterRegistry containing validated platform adapters.
 */
export function createDefaultRegistry(): AdapterRegistry {
  const registry = new AdapterRegistry();
  registry.register(new PlaywrightWebAdapter());
  registry.register(new WindowsUiaAdapter());
  registry.register(new ElectronCdpAdapter());
  registry.register(new TauriWebViewAdapter());
  registry.register(new MacosAxAdapter());
  registry.register(new JavaAccessBridgeAdapter());
  return registry;
}
