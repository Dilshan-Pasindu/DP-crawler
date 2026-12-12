/**
 * Evidence Store
 * Persists raw and normalized events, screenshots, and generates run manifest
 */

import { createHash } from "node:crypto";
import { appendFile, mkdir, writeFile, readFile, readdir, stat, open, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type {
  RawCdpEvent,
  NormalizedEvent,
  ActionContext,
  CorrelationEdge,
  ScreenshotEvidence,
  NetworkRequestEvidence,
  ConsoleMessageEvidence,
  ExceptionEvidence,
  NavigationEvidence,
  DomMutationEvidence,
  RunManifest,
  EvidenceStoreConfig,
} from "./types.js";
import { redactEvidenceValue } from "../brain/redact.js";
import type { TargetDescriptor } from "../model/target.js";

interface StoreFileHandle {
  fd: FileHandle;
  path: string;
  count: number;
  hasher: ReturnType<typeof createHash>;
}

/**
 * Evidence store with streaming writes and integrity hashing
 */
export class EvidenceStore {
  private readonly config: EvidenceStoreConfig;
  private readonly runDir: string;
  private readonly evidenceDir: string;

  // File handles for streaming writes
  private rawCdpHandle?: StoreFileHandle;
  private normalizedHandle?: StoreFileHandle;
  private actionsHandle?: StoreFileHandle;
  private correlationsHandle?: StoreFileHandle;
  private networkHandle?: StoreFileHandle;
  private consoleHandle?: StoreFileHandle;
  private exceptionsHandle?: StoreFileHandle;
  private navigationsHandle?: StoreFileHandle;
  private domMutationsHandle?: StoreFileHandle;

  // Counters
  private counts = {
    rawCdp: 0,
    normalized: 0,
    actions: 0,
    correlations: 0,
    network: 0,
    console: 0,
    exceptions: 0,
    navigations: 0,
    domMutations: 0,
  };

  private screenshots: ScreenshotEvidence[] = [];
  private readonly knownSecrets = new Set<string>();
  private truncated = false;
  private finalized = false;

  constructor(config: EvidenceStoreConfig) {
    this.config = {
      maxRawCdpEvents: 100000,
      maxNormalizedEvents: 50000,
      maxNetworkBodies: 1000,
      maxBodyBytes: 1024 * 1024, // 1MB
      captureRequestBodies: false,
      captureResponseBodies: false,
      redactSensitiveData: true,
      ...config,
    };
    this.runDir = path.join(config.outputDir, config.runId);
    this.evidenceDir = path.join(this.runDir, "evidence");
  }

  registerSensitiveValues(values: readonly string[]): void {
    for (const value of values) if (value.length >= 3) this.knownSecrets.add(value);
  }

  /**
   * Initialize the evidence store
   */
  async initialize(): Promise<void> {
    await mkdir(this.evidenceDir, { recursive: true });
    await mkdir(path.join(this.evidenceDir, "screenshots"), { recursive: true });
    await mkdir(path.join(this.evidenceDir, "network", "bodies"), { recursive: true });
    await writeFile(path.join(this.evidenceDir, "screenshots.jsonl"), "", "utf8");

    // Open streaming file handles
    this.rawCdpHandle = await this.openHandle("raw-cdp.jsonl");
    this.normalizedHandle = await this.openHandle("normalized-events.jsonl");
    this.actionsHandle = await this.openHandle("actions.jsonl");
    this.correlationsHandle = await this.openHandle("correlations.jsonl");
    this.networkHandle = await this.openHandle("network-requests.jsonl");
    this.consoleHandle = await this.openHandle("console-messages.jsonl");
    this.exceptionsHandle = await this.openHandle("exceptions.jsonl");
    this.navigationsHandle = await this.openHandle("navigations.jsonl");
    this.domMutationsHandle = await this.openHandle("dom-mutations.jsonl");
  }

  private async openHandle(filename: string): Promise<StoreFileHandle> {
    const filePath = path.join(this.evidenceDir, filename);
    const fd = await open(filePath, "w");
    return {
      fd,
      path: filePath,
      count: 0,
      hasher: createHash("sha256"),
    };
  }

  private async writeJsonl(handle: StoreFileHandle, obj: unknown): Promise<void> {
    const line = JSON.stringify(this.config.redactSensitiveData ? redactEvidenceValue(obj, [...this.knownSecrets]) : obj) + "\n";
    const buffer = Buffer.from(line);
    await handle.fd.write(buffer);
    handle.hasher.update(buffer);
    handle.count++;
  }

  /**
   * Write raw CDP event
   */
  async writeRawCdpEvent(event: RawCdpEvent): Promise<void> {
    if (this.finalized) return;
    if (this.counts.rawCdp >= this.config.maxRawCdpEvents!) {
      this.truncated = true;
      return;
    }
    await this.writeJsonl(this.rawCdpHandle!, event);
    this.counts.rawCdp++;
  }

  /**
   * Write normalized diagnostic event
   */
  async writeNormalizedEvent(event: NormalizedEvent): Promise<void> {
    if (this.finalized) return;
    if (this.counts.normalized >= this.config.maxNormalizedEvents!) {
      this.truncated = true;
      return;
    }
    await this.writeJsonl(this.normalizedHandle!, event);
    this.counts.normalized++;
  }

  /**
   * Write action context
   */
  async writeActionContext(action: ActionContext): Promise<void> {
    if (this.finalized) return;
    await this.writeJsonl(this.actionsHandle!, action);
    if (action.dispatchState === "uncertain") {
      await this.actionsHandle!.fd.sync();
    }
    this.counts.actions++;
  }

  /**
   * Write correlation edge
   */
  async writeCorrelation(correlation: CorrelationEdge): Promise<void> {
    if (this.finalized) return;
    await this.writeJsonl(this.correlationsHandle!, correlation);
    this.counts.correlations++;
  }

  /**
   * Write network request evidence
   */
  async writeNetworkRequest(evidence: NetworkRequestEvidence): Promise<void> {
    if (this.finalized) return;
    if (this.counts.network >= this.config.maxNormalizedEvents!) {
      this.truncated = true;
      return;
    }
    await this.writeJsonl(this.networkHandle!, evidence);
    this.counts.network++;

    // Optionally capture request/response bodies
    if (this.config.captureRequestBodies && evidence.request.postData) {
      await this.writeBody("request", evidence.requestId, evidence.request.postData);
    }
    if (this.config.captureResponseBodies && evidence.response) {
      // Response body would be captured separately via CDP
    }
  }

  private async writeBody(type: "request" | "response", requestId: string, data: string): Promise<void> {
    const bodyDir = path.join(this.evidenceDir, "network", "bodies");
    const filename = `${type}-${requestId}.json`;
    const filePath = path.join(bodyDir, filename);

    // Check size limit
    const bytes = Buffer.byteLength(data, "utf8");
    if (bytes > this.config.maxBodyBytes!) {
      await writeFile(filePath, JSON.stringify({ truncated: true, originalSize: bytes }), "utf8");
      return;
    }

    // Request and response bodies can contain arbitrary credentials without a recognizable key.
    // Preserve size metadata only; body content is never written to evidence artifacts.
    await writeFile(filePath, JSON.stringify({ redacted: true, originalSize: bytes }), "utf8");
  }

  /**
   * Write console message
   */
  async writeConsoleMessage(evidence: ConsoleMessageEvidence): Promise<void> {
    if (this.finalized) return;
    await this.writeJsonl(this.consoleHandle!, evidence);
    this.counts.console++;
  }

  /**
   * Write exception
   */
  async writeException(evidence: ExceptionEvidence): Promise<void> {
    if (this.finalized) return;
    await this.writeJsonl(this.exceptionsHandle!, evidence);
    this.counts.exceptions++;
  }

  /**
   * Write navigation
   */
  async writeNavigation(evidence: NavigationEvidence): Promise<void> {
    if (this.finalized) return;
    await this.writeJsonl(this.navigationsHandle!, evidence);
    this.counts.navigations++;
  }

  /**
   * Write DOM mutation
   */
  async writeDomMutation(evidence: DomMutationEvidence): Promise<void> {
    if (this.finalized) return;
    await this.writeJsonl(this.domMutationsHandle!, evidence);
    this.counts.domMutations++;
  }

  /**
   * Record screenshot evidence
   */
  async recordScreenshot(evidence: ScreenshotEvidence): Promise<void> {
    if (this.finalized) return;
    this.screenshots.push(evidence);
    await appendFile(path.join(this.evidenceDir, "screenshots.jsonl"), `${JSON.stringify(this.config.redactSensitiveData ? redactEvidenceValue(evidence, [...this.knownSecrets]) : evidence)}\n`, "utf8");
  }

  /**
   * Finalize and generate manifest
   */
  async finalize(
    target: TargetDescriptor,
    configHash: string,
    limitations: readonly string[],
    schemaVersion: string,
    toolVersion: string
  ): Promise<RunManifest> {
    if (this.finalized) {
      throw new Error("EvidenceStore already finalized");
    }
    this.finalized = true;

    // Close all handles
    await this.closeHandle(this.rawCdpHandle);
    await this.closeHandle(this.normalizedHandle);
    await this.closeHandle(this.actionsHandle);
    await this.closeHandle(this.correlationsHandle);
    await this.closeHandle(this.networkHandle);
    await this.closeHandle(this.consoleHandle);
    await this.closeHandle(this.exceptionsHandle);
    await this.closeHandle(this.navigationsHandle);
    await this.closeHandle(this.domMutationsHandle);

    const finishedAt = new Date().toISOString();

    // Compute file hashes
    const [
      rawCdpHash,
      normalizedHash,
      actionsHash,
      correlationsHash,
      networkHash,
      consoleHash,
      exceptionsHash,
      navigationsHash,
      domMutationsHash,
    ] = await Promise.all([
      this.hashFile(this.rawCdpHandle?.path),
      this.hashFile(this.normalizedHandle?.path),
      this.hashFile(this.actionsHandle?.path),
      this.hashFile(this.correlationsHandle?.path),
      this.hashFile(this.networkHandle?.path),
      this.hashFile(this.consoleHandle?.path),
      this.hashFile(this.exceptionsHandle?.path),
      this.hashFile(this.navigationsHandle?.path),
      this.hashFile(this.domMutationsHandle?.path),
    ]);

    const screenshotFiles = await Promise.all(
      this.screenshots.map(async (s) => ({
        evidenceId: s.evidenceId,
        sha256: await this.hashFile(s.filePath),
        file: path.relative(this.runDir, s.filePath),
      }))
    );

    const manifest: RunManifest = {
      runId: this.config.runId,
      startedAt: this.screenshots[0]?.capturedAt ?? finishedAt,
      finishedAt,
      schemaVersion,
      toolVersion,
      target,
      configHash,
      evidence: {
        rawCdpEvents: { count: this.counts.rawCdp, sha256: rawCdpHash, file: "evidence/raw-cdp.jsonl" },
        normalizedEvents: { count: this.counts.normalized, sha256: normalizedHash, file: "evidence/normalized-events.jsonl" },
        actions: { count: this.counts.actions, sha256: actionsHash, file: "evidence/actions.jsonl" },
        correlations: { count: this.counts.correlations, sha256: correlationsHash, file: "evidence/correlations.jsonl" },
        screenshots: { count: this.screenshots.length, files: screenshotFiles },
        networkRequests: { count: this.counts.network, sha256: networkHash, file: "evidence/network-requests.jsonl" },
        consoleMessages: { count: this.counts.console, sha256: consoleHash, file: "evidence/console-messages.jsonl" },
        exceptions: { count: this.counts.exceptions, sha256: exceptionsHash, file: "evidence/exceptions.jsonl" },
        navigations: { count: this.counts.navigations, sha256: navigationsHash, file: "evidence/navigations.jsonl" },
        domMutations: { count: this.counts.domMutations, sha256: domMutationsHash, file: "evidence/dom-mutations.jsonl" },
      },
      limitations,
      truncated: this.truncated,
    };

    // Write manifest
    await writeFile(
      path.join(this.runDir, "manifest.json"),
      JSON.stringify(redactEvidenceValue(manifest, [...this.knownSecrets]), null, 2),
      "utf8"
    );

    // Write redacted config
    const redactedConfig = { configHash, runId: this.config.runId, truncated: this.truncated };
    await writeFile(
      path.join(this.runDir, "config.redacted.json"),
      JSON.stringify(redactedConfig, null, 2),
      "utf8"
    );

    return manifest;
  }

  private async closeHandle(handle?: StoreFileHandle): Promise<void> {
    if (handle) {
      await handle.fd.close();
    }
  }

  private async hashFile(filePath?: string): Promise<string> {
    if (!filePath) return "empty";
    try {
      const content = await readFile(filePath);
      return createHash("sha256").update(content).digest("hex");
    } catch {
      return "missing";
    }
  }

  /**
   * Get current counts for monitoring
   */
  getCounts(): typeof this.counts & { screenshots: number } {
    return { ...this.counts, screenshots: this.screenshots.length };
  }

  /**
   * Get run directory
   */
  getRunDir(): string {
    return this.runDir;
  }
}

/**
 * Load evidence from a previous run for re-analysis
 */
async function resolveManifestRunDir(runDir: string): Promise<string> {
  const directManifest = path.join(runDir, "manifest.json");
  try {
    const s = await stat(directManifest);
    if (s.isFile()) return runDir;
  } catch {
    // Try scanning immediate subdirectories (<outputDir>/<runId>/manifest.json)
  }

  try {
    const entries = await readdir(runDir, { withFileTypes: true });
    const candidates: Array<{ dir: string; mtimeMs: number }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidateDir = path.join(runDir, entry.name);
      try {
        const s = await stat(path.join(candidateDir, "manifest.json"));
        if (s.isFile()) {
          candidates.push({ dir: candidateDir, mtimeMs: s.mtimeMs });
        }
      } catch {
        // Ignore subdirectories without manifest.json
      }
    }
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      return candidates[0]!.dir;
    }
  } catch {
    // Fall through to direct path so readFile produces a clear ENOENT
  }

  return runDir;
}

export async function loadRunEvidence(runDir: string): Promise<{
  manifest: RunManifest;
  normalizedEvents: NormalizedEvent[];
  actions: ActionContext[];
  correlations: CorrelationEdge[];
  screenshots: ScreenshotEvidence[];
  networkRequests: NetworkRequestEvidence[];
  consoleMessages: ConsoleMessageEvidence[];
  exceptions: ExceptionEvidence[];
  navigations: NavigationEvidence[];
  domMutations: DomMutationEvidence[];
}> {
  const resolvedRunDir = await resolveManifestRunDir(runDir);
  const manifestPath = path.join(resolvedRunDir, "manifest.json");
  const manifestContent = await readFile(manifestPath, "utf8");
  const manifest: RunManifest = JSON.parse(manifestContent);

  const evidenceDir = path.join(resolvedRunDir, "evidence");
  const streamIntegrity = new Map([
    manifest.evidence.rawCdpEvents,
    manifest.evidence.normalizedEvents,
    manifest.evidence.actions,
    manifest.evidence.correlations,
    manifest.evidence.networkRequests,
    manifest.evidence.consoleMessages,
    manifest.evidence.exceptions,
    manifest.evidence.navigations,
    manifest.evidence.domMutations,
  ].map(item => [path.basename(item.file), item]));

  const loadJsonl = async <T>(file: string): Promise<T[]> => {
    const filePath = path.join(evidenceDir, file);
    const content = await readFile(filePath, "utf8");
    let records: T[];
    try {
      records = content.split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
    } catch {
      throw new Error(`Corrupt finalized evidence stream: ${file}`);
    }
    const expected = streamIntegrity.get(file);
    if (expected && (records.length !== expected.count || createHash("sha256").update(content).digest("hex") !== expected.sha256)) {
      throw new Error(`Finalized evidence integrity mismatch: ${file}`);
    }
    return records;
  };

  await loadJsonl<RawCdpEvent>("raw-cdp.jsonl");
  const [
    normalizedEvents,
    actions,
    correlations,
    networkRequests,
    consoleMessages,
    exceptions,
    navigations,
    domMutations,
  ] = await Promise.all([
    loadJsonl<NormalizedEvent>("normalized-events.jsonl"),
    loadJsonl<ActionContext>("actions.jsonl"),
    loadJsonl<CorrelationEdge>("correlations.jsonl"),
    loadJsonl<NetworkRequestEvidence>("network-requests.jsonl"),
    loadJsonl<ConsoleMessageEvidence>("console-messages.jsonl"),
    loadJsonl<ExceptionEvidence>("exceptions.jsonl"),
    loadJsonl<NavigationEvidence>("navigations.jsonl"),
    loadJsonl<DomMutationEvidence>("dom-mutations.jsonl"),
  ]);

  // Load screenshots from manifest
  const screenshots = await loadJsonl<ScreenshotEvidence>("screenshots.jsonl");
  for (const sf of manifest.evidence.screenshots.files) {
    const screenshotPath = path.join(resolvedRunDir, sf.file);
    const imageBytes = await readFile(screenshotPath);
    if (createHash("sha256").update(imageBytes).digest("hex") !== sf.sha256) {
      throw new Error(`Finalized screenshot integrity mismatch: ${sf.evidenceId}`);
    }
    if (screenshots.some((s) => s.evidenceId === sf.evidenceId)) continue;
    screenshots.push({
          evidenceId: sf.evidenceId,
          runId: manifest.runId,
          capturedAt: "", // Would need to be stored in manifest
          captureMode: "viewport",
          redactionApplied: false,
          sha256: sf.sha256,
          filePath: screenshotPath,
          width: 0,
          height: 0,
          format: "png",
    } as ScreenshotEvidence);
  }

  return {
    manifest,
    normalizedEvents,
    actions,
    correlations,
    screenshots,
    networkRequests,
    consoleMessages,
    exceptions,
    navigations,
    domMutations,
  };
}

// Re-export EvidenceStoreConfig for consumers
export type { EvidenceStoreConfig } from "./types.js";
