import { describe, expect, it } from "vitest";
import { getElectronSafetyProtections } from "../../src/adapters/electron/capabilities.js";
import { ElectronCdpAdapter, validateElectronCdpEndpoint } from "../../src/adapters/electron/cdp.js";
import { getTauriSafetyProtections } from "../../src/adapters/tauri/capabilities.js";
import { RunBlockedError } from "../../src/model/index.js";
import { makeDefaultTarget } from "../helpers/mock-adapter.js";

describe("Phase 4 Electron & Tauri Safety Boundaries", () => {
  it("blocks remote CDP endpoints unless confirmRemote is explicitly enabled", async () => {
    expect(validateElectronCdpEndpoint(undefined, false).valid).toBe(false);
    expect(validateElectronCdpEndpoint("ftp://127.0.0.1:9222", false).valid).toBe(false);
    expect(validateElectronCdpEndpoint("http://10.0.0.5:9222", false).valid).toBe(false);
    expect(validateElectronCdpEndpoint("http://127.0.0.1:9222", false).valid).toBe(true);
    expect(validateElectronCdpEndpoint("http://10.0.0.5:9222", true).valid).toBe(true);

    const adapter = new ElectronCdpAdapter();
    await expect(
      adapter.openSession(
        makeDefaultTarget({
          platform: "macos",
          adapter: "electron-cdp",
          cdpEndpoint: "http://10.0.0.5:9222",
        }),
      ),
    ).rejects.toBeInstanceOf(RunBlockedError);
  });

  it("never claims HTTP network guard covers Electron IPC, Tauri Rust bridges, or native OS dialogs", () => {
    const electronProt = getElectronSafetyProtections();
    for (const requiredUnavailable of [
      "electron-ipc-guard",
      "native-application-menus",
      "native-os-dialogs",
      "native-file-pickers",
    ]) {
      const entry = electronProt.find((p) => p.name === requiredUnavailable);
      expect(entry).toBeDefined();
      expect(entry?.active).toBe(false);
      expect(entry?.reason).toContain("UNAVAILABLE");
    }

    const tauriWinProt = getTauriSafetyProtections("windows");
    expect(
      tauriWinProt.find((p) => p.name === "tauri-rust-invoke-bridge-guard")?.active,
    ).toBe(false);

    const tauriMacProt = getTauriSafetyProtections("macos");
    expect(tauriMacProt.find((p) => p.name === "wkwebview-external-cdp")?.active).toBe(false);
  });
});
