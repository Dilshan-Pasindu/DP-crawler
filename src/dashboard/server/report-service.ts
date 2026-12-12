import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { renderHtmlReport } from "../../brain/report/html.js";
import { renderJsonReport } from "../../brain/report/json.js";
import { renderMarkdownReport } from "../../brain/report/markdown.js";
import type { CrawlReport } from "../../model/index.js";
import type { CrawlSessionRecord, FindingSeverity, ReportRecord } from "../shared/types.js";
import type { DashboardStorage } from "./storage.js";

export class ReportAccessService {
  constructor(private readonly storage: DashboardStorage) {}

  async generateReport(params: {
    readonly session: CrawlSessionRecord;
    readonly format: "html" | "json" | "markdown";
    readonly reportType: ReportRecord["reportType"];
    readonly title?: string;
  }): Promise<ReportRecord> {
    const reportId = `rep_${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const record: ReportRecord = {
      id: reportId,
      title: params.title ?? `${params.session.projectName} (${params.format.toUpperCase()})`,
      sessionId: params.session.id,
      projectId: params.session.projectId,
      format: params.format,
      reportType: params.reportType,
      status: "generating",
      createdAt: now,
      severityCounts: params.session.kpis.severityCounts,
    };

    const existing = await this.storage.listReports();
    await this.storage.saveReports([record, ...existing]);

    try {
      const rawReport = await readFile(path.join(params.session.outputDir, "report.json"), "utf8");
      const crawlReport = JSON.parse(rawReport) as CrawlReport;

      const outDir = path.join(this.storage.rootDir, "reports");
      await mkdir(outDir, { recursive: true });
      const ext = params.format === "markdown" ? "md" : params.format;
      const filePath = path.join(outDir, `${reportId}.${ext}`);

      const content =
        params.format === "html"
          ? renderHtmlReport(crawlReport)
          : params.format === "json"
            ? renderJsonReport(crawlReport)
            : renderMarkdownReport(crawlReport);

      await writeFile(filePath, content, "utf8");
      const fileStat = await stat(filePath);

      const severityCounts: Record<FindingSeverity, number> = {
        CRITICAL: 0,
        HIGH: 0,
        MEDIUM: 0,
        LOW: 0,
        INFO: 0,
      };
      for (const f of crawlReport.findings) {
        severityCounts[f.severity] = (severityCounts[f.severity] ?? 0) + 1;
      }

      const completed: ReportRecord = {
        ...record,
        status: "ready",
        completedAt: new Date().toISOString(),
        sizeBytes: fileStat.size,
        filePath,
        severityCounts,
      };
      await this.replaceReportRecord(completed);

      await this.storage.addNotification({
        id: `notif_${randomUUID().slice(0, 10)}`,
        title: "Report ready",
        message: `${completed.title} is ready for preview and download.`,
        severity: "success",
        sessionId: params.session.id,
        reportId: completed.id,
        createdAt: new Date().toISOString(),
        read: false,
      });

      return completed;
    } catch (err) {
      const failed: ReportRecord = {
        ...record,
        status: "failed",
        completedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      await this.replaceReportRecord(failed);
      return failed;
    }
  }

  private async replaceReportRecord(updated: ReportRecord): Promise<void> {
    const all = await this.storage.listReports();
    const idx = all.findIndex((r) => r.id === updated.id);
    if (idx >= 0) {
      all[idx] = updated;
    } else {
      all.unshift(updated);
    }
    await this.storage.saveReports(all);
  }

  async readReportFile(report: ReportRecord): Promise<{ buffer: Buffer; mimeType: string; fileName: string } | null> {
    if (!report.filePath) return null;
    const resolvedRoot = path.resolve(this.storage.rootDir, "reports");
    const resolvedFile = path.resolve(report.filePath);
    if (!resolvedFile.startsWith(resolvedRoot + path.sep)) {
      throw new Error("Path traversal blocked while reading report file.");
    }
    const buffer = await readFile(resolvedFile);
    const mimeType =
      report.format === "html"
        ? "text/html; charset=utf-8"
        : report.format === "json"
          ? "application/json; charset=utf-8"
          : "text/markdown; charset=utf-8";
    const ext = report.format === "markdown" ? "md" : report.format;
    const safeName = `${report.id}.${ext}`;
    return { buffer, mimeType, fileName: safeName };
  }
}
