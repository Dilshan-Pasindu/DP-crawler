import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ScreenshotEvidence, NetworkRequestEvidence, ConsoleMessageEvidence, ExceptionEvidence } from "../../evidence/types.js";
import { loadRunEvidence } from "../../evidence/store.js";
import { redactText } from "../../brain/redact.js";
import type {
  CrawlSessionRecord,
  DashboardFindingRecord,
  EvidenceItemMetadata,
  FindingTriageStatus,
  NetworkRequestRecord,
} from "../shared/types.js";
import type { CrawlReport } from "../../model/index.js";
import type { DashboardStorage } from "./storage.js";

const SENSITIVE_HEADER_KEYS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "proxy-authorization",
]);

function redactHeaders(headers: Record<string, string>): {
  headers: Record<string, string>;
  redactedFields: string[];
} {
  const safe: Record<string, string> = {};
  const redactedFields: string[] = [];
  for (const [k, v] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_KEYS.has(k.toLowerCase())) {
      safe[k] = "[REDACTED]";
      redactedFields.push(k);
    } else {
      safe[k] = redactText(v);
    }
  }
  return { headers: safe, redactedFields };
}

export class EvidenceAccessService {
  constructor(private readonly storage: DashboardStorage) {}

  private async loadEvidence(session: CrawlSessionRecord) {
    try {
      return await loadRunEvidence(session.outputDir);
    } catch {
      // During a crawl the final integrity manifest does not exist yet.
      // Read the incrementally persisted evidence from this session's run only.
      const dir = path.join(session.outputDir, session.runId, "evidence");
      const readLines = async <T>(name: string): Promise<T[]> => {
        try {
          const content = await readFile(path.join(dir, name), "utf8");
          return content.split("\n").filter(Boolean).flatMap((line) => {
            try { return [JSON.parse(line) as T]; } catch { return []; }
          });
        } catch { return []; }
      };
      const [screenshots, networkRequests, consoleMessages, exceptions] = await Promise.all([
        readLines<ScreenshotEvidence>("screenshots.jsonl"),
        readLines<NetworkRequestEvidence>("network-requests.jsonl"),
        readLines<ConsoleMessageEvidence>("console-messages.jsonl"),
        readLines<ExceptionEvidence>("exceptions.jsonl"),
      ]);
      return {
        manifest: { runId: session.runId, startedAt: session.startedAt ?? session.createdAt },
        screenshots, networkRequests, consoleMessages, exceptions,
      };
    }
  }

  async listSessionEvidence(session: CrawlSessionRecord): Promise<EvidenceItemMetadata[]> {
    try {
      const loaded = await this.loadEvidence(session);
      const items: EvidenceItemMetadata[] = [];

      for (const s of loaded.screenshots) {
        items.push({
          evidenceId: s.evidenceId,
          sessionId: session.id,
          runId: loaded.manifest.runId,
          type: "screenshot",
          timestamp: s.capturedAt || loaded.manifest.startedAt,
          title: `Screenshot (${s.captureMode})`,
          ...(s.url !== undefined ? { pageUrl: redactText(s.url) } : {}),
          ...(s.actionId !== undefined ? { actionId: s.actionId } : {}),
          format: s.format,
          width: s.width,
          height: s.height,
          sha256: s.sha256,
          redactionApplied: s.redactionApplied,
          findingIds: [],
          detail: {
            captureMode: s.captureMode,
            redactionRegions: s.redactionRegions ?? [],
          },
        });
      }

      for (const c of loaded.consoleMessages) {
        items.push({
          evidenceId: c.messageId,
          sessionId: session.id,
          runId: loaded.manifest.runId,
          type: "console",
          timestamp: c.timestamp,
          title: `Console ${c.type}: ${redactText(c.text).slice(0, 80)}`,
          ...(c.actionId !== undefined ? { actionId: c.actionId } : {}),
          redactionApplied: true,
          findingIds: [],
          detail: {
            level: c.type,
            text: redactText(c.text),
            stackTrace: c.stackTrace ? redactText(c.stackTrace) : undefined,
          },
        });
      }

      for (const e of loaded.exceptions) {
        items.push({
          evidenceId: e.exceptionId,
          sessionId: session.id,
          runId: loaded.manifest.runId,
          type: "exception",
          timestamp: e.timestamp,
          title: `Exception: ${redactText(e.description).slice(0, 80)}`,
          ...(e.actionId !== undefined ? { actionId: e.actionId } : {}),
          redactionApplied: true,
          findingIds: [],
          detail: {
            description: redactText(e.description),
            stackTrace: e.stackTrace ? redactText(e.stackTrace) : undefined,
          },
        });
      }

      return items;
    } catch {
      return [];
    }
  }

  async getScreenshotBuffer(
    session: CrawlSessionRecord,
    evidenceId: string
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string } | null> {
    const loaded = await this.loadEvidence(session);
    const match = loaded.screenshots.find((s) => s.evidenceId === evidenceId);
    if (!match) return null;

    // Enforce path containment within the session's outputDir
    const resolvedOutput = path.resolve(session.outputDir);
    const resolvedFile = path.resolve(match.filePath);
    if (!resolvedFile.startsWith(resolvedOutput + path.sep) && resolvedFile !== resolvedOutput) {
      throw new Error("Path traversal blocked while reading screenshot evidence.");
    }

    const buffer = await readFile(resolvedFile);
    const ext = path.extname(resolvedFile).toLowerCase();
    const mimeType = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";
    return { buffer, mimeType, fileName: path.basename(resolvedFile) };
  }

  async listNetworkRequests(session: CrawlSessionRecord): Promise<NetworkRequestRecord[]> {
    try {
      const loaded = await this.loadEvidence(session);
      return loaded.networkRequests.map((r) => {
        const reqH = redactHeaders(r.request.headers ?? {});
        const resH = redactHeaders(r.response?.headers ?? {});
        const status = r.response?.status;
        const failed = Boolean(r.failure) || (status !== undefined && status >= 400);
        return {
          requestId: r.requestId,
          sessionId: session.id,
          url: redactText(r.request.url),
          method: r.request.method,
          resourceType: r.request.resourceType,
          ...(status !== undefined ? { status } : {}),
          ...(r.response?.statusText !== undefined ? { statusText: r.response.statusText } : {}),
          failed,
          ...(r.failure?.errorText !== undefined ? { failureReason: redactText(r.failure.errorText) } : {}),
          blockedByPolicy: r.failure?.classification === "blocked-by-policy",
          startedAt: r.request.timestamp,
          ...(r.response?.timing?.receiveHeadersEnd !== undefined
            ? { durationMs: Math.round(r.response.timing.receiveHeadersEnd) }
            : {}),
          ...(r.response?.encodedDataLength !== undefined
            ? { encodedDataLength: r.response.encodedDataLength }
            : {}),
          requestHeaders: reqH.headers,
          responseHeaders: resH.headers,
          redactedFields: [...new Set([...reqH.redactedFields, ...resH.redactedFields])],
          ...(r.actionId !== undefined ? { actionId: r.actionId } : {}),
        };
      });
    } catch {
      return [];
    }
  }

  async listSessionFindings(session: CrawlSessionRecord): Promise<DashboardFindingRecord[]> {
    const triageMap = await this.storage.getFindingTriageMap();
    try {
      const rawReport = await readFile(path.join(session.outputDir, "report.json"), "utf8");
      const parsed = JSON.parse(rawReport) as CrawlReport;
      if (!Array.isArray(parsed.findings)) return [];

      return parsed.findings.map((f) => {
        const triageStatus: FindingTriageStatus = triageMap[f.id] ?? "open";
        const observedFacts: string[] = [
          `Outcome: ${f.outcome}`,
          `Element: ${f.elementName} (${f.elementRole})`,
          `Identity confidence: ${f.identityConfidence}`,
          ...(f.evidenceRefs && f.evidenceRefs.length > 0
            ? [`Captured ${f.evidenceRefs.length} evidence reference(s)`]
            : []),
        ];
        const inferredNotes: { statement: string; basis: string }[] = [
          {
            statement: `Attribution confidence rated ${f.attributionConfidence}`,
            basis: `Correlated from runtime/network/action telemetry during ${f.category} evaluation`,
          },
        ];

        return {
          id: f.id,
          sessionId: session.id,
          projectId: session.projectId,
          category: f.category,
          severity: f.severity,
          triageStatus,
          title: redactText(`${f.category}: ${f.elementName || f.elementKey}`),
          summary: redactText(f.errorSummary),
          description: redactText(f.errorSummary),
          impact:
            f.severity === "CRITICAL" || f.severity === "HIGH"
              ? "Blocks or degrades user interaction flow and signals runtime failure."
              : "Non-blocking issue or diagnostic warning observed during exploration.",
          detectionMethod: `Level 1 Deterministic Rule (${f.category})`,
          analysisLevel: "L1",
          confidence: f.attributionConfidence,
          observedFacts,
          inferredNotes,
          remediation:
            "Inspect the linked screenshot, console, and network evidence to fix the root failure.",
          elementKey: f.elementKey,
          elementName: redactText(f.elementName),
          elementRole: f.elementRole,
          ...(f.signature?.pageContext ? { pageContext: redactText(f.signature.pageContext) } : {}),
          platform: session.platform,
          evidenceRefs: f.evidenceRefs ?? [],
          detectedAt: session.finishedAt ?? session.createdAt,
        };
      });
    } catch {
      return [];
    }
  }
}
