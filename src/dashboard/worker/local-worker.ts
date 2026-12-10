import os from "node:os";
import { redactText } from "../../brain/redact.js";
import { buildCapabilityMatrix } from "../server/capability-registry.js";
import type { AdapterKind, CrawlSessionRecord, WorkerCapabilityReport, WorkerJobRecord } from "../shared/types.js";
import { executeAssignedJob, workerRequest } from "./execute-job.js";

const serverUrl = (process.env.DPCRAWL_SERVER_URL ?? "http://127.0.0.1:4170").replace(/\/+$/, "");
const workerName = process.env.DPCRAWL_WORKER_NAME ?? `${os.hostname()}-${process.platform}`;

async function probeHostCapabilities(): Promise<{
  adapters: AdapterKind[];
  capabilities: Record<string, WorkerCapabilityReport>;
}> {
  const matrix = await buildCapabilityMatrix();
  const adapters: AdapterKind[] = [];
  const capabilities: Record<string, WorkerCapabilityReport> = {};

  for (const entry of matrix) {
    if (entry.availableOnHost) {
      adapters.push(entry.adapter);
    }
    for (const [capKey, capStatus] of Object.entries(entry.capabilities)) {
      const fullKey = `${entry.adapter}.${capKey}`;
      capabilities[fullKey] = {
        status: capStatus.state,
        ...(capStatus.verifiedAt ? { verifiedAt: capStatus.verifiedAt } : {}),
        reason: capStatus.reason,
      };
    }
  }

  return {
    adapters,
    capabilities,
  };
}

async function main() {
  const serverAddress = new URL(serverUrl);
  if (serverAddress.protocol !== "https:" && !["localhost", "127.0.0.1", "::1", "[::1]"].includes(serverAddress.hostname)) {
    throw new Error("Remote worker connections require HTTPS to protect job credentials and interactive input.");
  }
  const hostOs =
    process.platform === "darwin" || process.platform === "win32" || process.platform === "linux"
      ? process.platform
      : "linux";

  const { adapters, capabilities } = await probeHostCapabilities();

  const regRes = await fetch(`${serverUrl}/api/workers/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json",
      ...(process.env.DPCRAWL_WORKER_ENROLLMENT_TOKEN ? { "X-Worker-Enrollment": process.env.DPCRAWL_WORKER_ENROLLMENT_TOKEN } : {}),
    },
    body: JSON.stringify({
      name: workerName,
      os: hostOs,
      osVersion: os.release(),
      arch: process.arch,
      workerVersion: "0.1.0",
      adapters,
      capabilities,
    }),
  });

  if (!regRes.ok) {
    throw new Error(`Worker registration failed: HTTP ${regRes.status}`);
  }

  const regJson = (await regRes.json()) as {
    data: { worker: { id: string; name: string }; token: string };
  };
  const workerId = regJson.data.worker.id;
  const token = regJson.data.token;
  process.stdout.write(`Registered worker ${workerId} (${workerName}) on ${hostOs}/${process.arch}\n`);

  const connection = { serverUrl, workerId, token };
  while (true) {
    try {
      await workerRequest(connection, `/api/workers/${encodeURIComponent(workerId)}/heartbeat`, {
        method: "POST", body: JSON.stringify({ state: "idle" }),
      });
      const assignment = await workerRequest<{ job: WorkerJobRecord | null; session: CrawlSessionRecord | null }>(
        connection, `/api/worker-jobs/${encodeURIComponent(workerId)}/poll`, { method: "POST", body: "{}" },
      );
      if (assignment.job && assignment.session) {
        process.stdout.write(`Executing ${assignment.job.id} for ${assignment.session.projectName}\n`);
        try {
          await executeAssignedJob(connection, assignment.job, assignment.session);
          process.stdout.write(`Completed ${assignment.job.id}\n`);
        } catch (error) {
          process.stderr.write(`Worker job ${assignment.job.id} failed: ${redactText(error instanceof Error ? error.message : String(error))}\n`);
        }
      }
    } catch (error) {
      process.stderr.write(`Worker coordination error: ${redactText(error instanceof Error ? error.message : String(error))}\n`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

void main();
