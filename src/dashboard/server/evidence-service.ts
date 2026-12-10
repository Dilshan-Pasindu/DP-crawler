import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { ScreenshotEvidence, NetworkRequestEvidence, ConsoleMessageEvidence, ExceptionEvidence } from "../../evidence/types.js";
import { loadRunEvidence } from "../../evidence/store.js";
import { redactText } from "../../brain/redact.js";
import { normalizeFinding } from "../../brain/diagnosis.js";
import type {
  CrawlSessionRecord,
  DashboardFindingRecord,
  EvidenceItemMetadata,
  FindingTriageStatus,
  NetworkRequestRecord,
} from "../shared/types.js";
import type { CrawlReport } from "../../model/index.js";
import type { EnrichedReport } from "../../enrichment/types.js";
import type { Level2RunStatus } from "../../enrichment/orchestrator.js";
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
    } catch (error) {
      if (existsSync(path.join(session.outputDir, session.runId, "manifest.json"))) throw error;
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
      let level2Status: Level2RunStatus | undefined;
      let enriched: EnrichedReport | undefined;
      if (session.config?.capture?.level2Analysis) {
        try {
          level2Status = JSON.parse(await readFile(path.join(session.outputDir, "report.enrichment-status.json"), "utf8")) as Level2RunStatus;
          if (level2Status.status === "completed") {
            enriched = JSON.parse(await readFile(path.join(session.outputDir, "report.enriched.json"), "utf8")) as EnrichedReport;
            if (!enriched.advisoryOnly || enriched.authoritativeReportRef.runId !== parsed.operational.runId ||
                enriched.authoritativeReportRef.configHash !== parsed.configHash ||
                enriched.authoritativeReportRef.targetId !== parsed.targetId ||
                !Array.isArray(enriched.enrichments)) throw new Error("Mismatched advisory report");
          }
        } catch {
          level2Status = undefined;
          enriched = undefined;
        }
      }

      return parsed.findings.map((rawFinding) => {
        const f = normalizeFinding(rawFinding);
        const diagnosis = f.diagnosis!;
        const triageStatus: FindingTriageStatus = triageMap[f.id] ?? "open";
        const advisory = enriched?.enrichments.find((item) => item.findingId === f.id &&
          item.severity === f.severity && item.category === f.category);

        return {
          id: f.id,
          failureClass: diagnosis.failureClass,
          certainty: diagnosis.certainty,
          confirmed: f.confirmed,
          findingStatus: f.status,
          sessionId: session.id,
          projectId: session.projectId,
          category: f.category,
          severity: f.severity,
          triageStatus,
          title: redactText(`${f.category}: ${f.elementName || f.elementKey}`),
          summary: redactText(f.errorSummary),
          description: redactText(f.errorSummary),
          impact: "User impact has not been independently verified.",
          detectionMethod: `Deterministic crawler diagnosis (${f.category})`,
          analysisLevel: "L1",
          confidence: f.attributionConfidence,
          observedFacts: diagnosis.observedFacts.map((fact) => redactText(fact)),
          inferredNotes: diagnosis.explanations.map((note) => ({
            statement: redactText(note.statement), basis: redactText(note.basis), certainty: note.certainty,
          })),
          remediation: f.evidenceRefs?.length
            ? "Review the linked evidence before deciding on a fix."
            : "Review the run diagnostics before deciding on a fix.",
          elementKey: f.elementKey,
          elementName: redactText(f.elementName),
          elementRole: f.elementRole,
          ...(f.signature?.pageContext ? { pageContext: redactText(f.signature.pageContext) } : {}),
          platform: session.platform,
          evidenceRefs: (f.evidenceRefs ?? []).map((ref) => redactText(ref)),
          ...(session.config?.capture?.level2Analysis ? { level2: {
            status: level2Status?.status ?? "unavailable",
            message: level2Status?.message ?? "Level 2 output is unavailable for this run.",
            ...(advisory ? { advisory: {
              rootCauseTheme: redactText(advisory.rootCauseTheme),
              remediationHint: redactText(advisory.remediationHint),
              reproSummary: redactText(advisory.reproSummary),
              supportingEvidenceRefs: (advisory.supportingEvidenceRefs ?? [])
                .filter((ref) => [f.evidenceRef, ...(f.evidenceRefs ?? [])].includes(ref)).map((ref) => redactText(ref)),
            } } : {}),
          } } : {}),
          detectedAt: session.finishedAt ?? session.createdAt,
        };
      });
    } catch {
      return [];
    }
  }
}
