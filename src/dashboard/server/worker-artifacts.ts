import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadRunEvidence } from "../../evidence/store.js";
import { renderJsonReport } from "../../brain/report/json.js";
import type { CrawlReport } from "../../model/index.js";
import type { EnrichedReport } from "../../enrichment/types.js";
import type { Level2RunStatus } from "../../enrichment/orchestrator.js";
import { renderEnrichedMarkdown } from "../../enrichment/render.js";
import type { RunManifest, ScreenshotEvidence } from "../../evidence/types.js";
import type { CrawlSessionRecord } from "../shared/types.js";

const STREAM_FILES = new Set([
  "raw-cdp.jsonl", "normalized-events.jsonl", "actions.jsonl", "correlations.jsonl",
  "screenshots.jsonl", "network-requests.jsonl", "console-messages.jsonl",
  "exceptions.jsonl", "navigations.jsonl", "dom-mutations.jsonl",
]);

function allowedPath(session: CrawlSessionRecord, relativePath: string): boolean {
  if (relativePath === "report.json") return true;
  if (["report.enrichment-status.json", "report.enriched.json", "bugs.enriched.md"].includes(relativePath)) return true;
  if (relativePath.startsWith(`evidence/${session.runId}/`)) {
    return /^[a-zA-Z0-9_-]+\.(png|jpe?g)$/.test(relativePath.slice(`evidence/${session.runId}/`.length));
  }
  const prefix = `${session.runId}/`;
  if (!relativePath.startsWith(prefix)) return false;
  const withinRun = relativePath.slice(prefix.length);
  if (withinRun === "manifest.json") return true;
  if (withinRun.startsWith("evidence/") && STREAM_FILES.has(withinRun.slice("evidence/".length))) return true;
  return /^evidence\/screenshots\/[a-zA-Z0-9_-]+\.(png|jpe?g)$/.test(withinRun);
}

export async function saveWorkerArtifact(session: CrawlSessionRecord, relativePath: string, bytes: Buffer): Promise<void> {
  if (!allowedPath(session, relativePath)) throw new Error("Unsupported worker artifact path.");
  if (bytes.length > 64 * 1024 * 1024) throw new Error("Worker artifact exceeds the 64 MiB file limit.");
  const destination = path.join(session.outputDir, relativePath);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, bytes);
}

export async function verifyWorkerArtifacts(session: CrawlSessionRecord): Promise<{
  report: CrawlReport;
  screenshotCount: number;
}> {
  const runDir = path.join(session.outputDir, session.runId);
  const manifest = JSON.parse(await readFile(path.join(runDir, "manifest.json"), "utf8")) as RunManifest;
  if (manifest.runId !== session.runId || !Array.isArray(manifest.evidence?.screenshots?.files)) {
    throw new Error("Worker evidence manifest does not match the assigned run.");
  }
  for (const screenshot of manifest.evidence.screenshots.files) {
    const relative = screenshot.file.startsWith("../") ? screenshot.file.slice(3) : `${session.runId}/${screenshot.file}`;
    if (!allowedPath(session, relative)) {
      throw new Error("Worker evidence manifest contains an invalid screenshot path.");
    }
  }
  const evidence = await loadRunEvidence(session.outputDir);
  if (manifest.evidence.screenshots.count !== manifest.evidence.screenshots.files.length ||
      evidence.screenshots.length !== manifest.evidence.screenshots.count) {
    throw new Error("Worker screenshot manifest count does not match transferred evidence.");
  }
  const report = JSON.parse(await readFile(path.join(session.outputDir, "report.json"), "utf8")) as CrawlReport;
  const expectedHash = createHash("sha256").update(JSON.stringify(session.config)).digest("hex").slice(0, 12);
  if (report.targetId !== session.projectId || report.targetEntryPoint !== session.targetEntryPoint ||
      report.configHash !== expectedHash || !Array.isArray(report.findings) ||
      !Array.isArray(report.elementOutcomes) || !Array.isArray(report.evidenceReferences) ||
      !report.coverage || !report.operational || !Number.isFinite(report.operational.durationMs)) {
    throw new Error("Worker report does not match the assigned crawl configuration.");
  }
  const screenshotPaths = new Map(manifest.evidence.screenshots.files.map((item) =>
    [item.evidenceId, path.join(runDir, item.file)]));
  const screenshotsFile = path.join(runDir, "evidence", "screenshots.jsonl");
  const rewritten = evidence.screenshots.map((item: ScreenshotEvidence) => {
    const filePath = screenshotPaths.get(item.evidenceId);
    if (!filePath) throw new Error(`Screenshot ${item.evidenceId} is absent from the worker manifest.`);
    return JSON.stringify({ ...item, filePath });
  });
  await writeFile(screenshotsFile, rewritten.length ? `${rewritten.join("\n")}\n` : "", "utf8");
  const workerOutputDir = manifest.target.evidence?.outputDir;
  const rebase = (reference: string): string => workerOutputDir && reference.startsWith(`${workerOutputDir}${path.sep}`)
    ? path.join(session.outputDir, path.relative(workerOutputDir, reference)) : reference;
  const rebasedReport: CrawlReport = {
    ...report,
    evidenceReferences: report.evidenceReferences.map(rebase),
    findings: report.findings.map((item) => ({
      ...item,
      ...(item.evidenceRef ? { evidenceRef: rebase(item.evidenceRef) } : {}),
      ...(item.evidenceRefs ? { evidenceRefs: item.evidenceRefs.map(rebase) } : {}),
    })),
    elementOutcomes: report.elementOutcomes.map((item) => item.evidenceRef ? { ...item, evidenceRef: rebase(item.evidenceRef) } : item),
  };
  await writeFile(path.join(session.outputDir, "report.json"), renderJsonReport(rebasedReport), "utf8");
  if (session.config.capture.level2Analysis) {
    const statusPath = path.join(session.outputDir, "report.enrichment-status.json");
    try {
      const status = JSON.parse(await readFile(statusPath, "utf8")) as Level2RunStatus;
      if (!["completed", "failed", "skipped"].includes(status.status)) throw new Error("Invalid Level 2 status.");
      if (status.status === "completed") {
        const enrichedPath = path.join(session.outputDir, "report.enriched.json");
        const enriched = JSON.parse(await readFile(enrichedPath, "utf8")) as EnrichedReport;
        const known = new Map(report.findings.map((finding) => [finding.id, finding]));
        const seen = new Set<string>();
        if (!enriched.advisoryOnly || enriched.authoritativeReportRef.runId !== report.operational.runId ||
            enriched.authoritativeReportRef.targetId !== report.targetId ||
            enriched.authoritativeReportRef.configHash !== report.configHash ||
            enriched.authoritativeReportRef.totalFindings !== report.findings.length ||
            enriched.enrichments.length !== report.findings.length ||
            enriched.enrichments.some((item) => {
              const finding = known.get(item.findingId);
              if (seen.has(item.findingId)) return true;
              seen.add(item.findingId);
              return !finding || item.severity !== finding.severity || item.category !== finding.category ||
                (item.supportingEvidenceRefs ?? []).some((ref) =>
                  ![finding.evidenceRef, ...(finding.evidenceRefs ?? [])].includes(ref));
            })) throw new Error("Level 2 references do not match the worker report.");
        const rebasedEnrichment: EnrichedReport = { ...enriched, enrichments: enriched.enrichments.map((item) => ({
          ...item, supportingEvidenceRefs: (item.supportingEvidenceRefs ?? []).map(rebase),
        })) };
        await Promise.all([
          writeFile(enrichedPath, `${JSON.stringify(rebasedEnrichment, null, 2)}\n`, "utf8"),
          writeFile(path.join(session.outputDir, "bugs.enriched.md"), renderEnrichedMarkdown(rebasedEnrichment), "utf8"),
        ]);
      }
    } catch {
      await Promise.all(["report.enriched.json", "bugs.enriched.md"].map((name) =>
        rm(path.join(session.outputDir, name), { force: true })));
      const failed: Level2RunStatus = { status: "failed", provider: session.config.capture.level2Provider,
        message: "Worker Level 2 output was missing or failed validation.", advisoryOnly: true, enrichedCount: 0, limitations: [] };
      await writeFile(statusPath, `${JSON.stringify(failed, null, 2)}\n`, "utf8");
    }
  }
  return { report: rebasedReport, screenshotCount: manifest.evidence.screenshots.count };
}
