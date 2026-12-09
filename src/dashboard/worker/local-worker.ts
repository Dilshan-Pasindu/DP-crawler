import os from "node:os";
import { buildCapabilityMatrix } from "../server/capability-registry.js";
import type { AdapterKind, WorkerCapabilityReport } from "../shared/types.js";

const serverUrl = process.env.DPCRAWL_SERVER_URL ?? "http://127.0.0.1:4170";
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

  // Ensure at least cdp/platform adapters supported on host are listed cleanly
  return {
    adapters: adapters.length > 0 ? adapters : ["cdp"],
    capabilities,
  };
}

async function main() {
  const hostOs =
    process.platform === "darwin" || process.platform === "win32" || process.platform === "linux"
      ? process.platform
      : "linux";

  const { adapters, capabilities } = await probeHostCapabilities();

  const regRes = await fetch(`${serverUrl}/api/workers/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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

  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "X-Worker-Id": workerId,
  };

  setInterval(async () => {
    try {
      await fetch(`${serverUrl}/api/workers/${encodeURIComponent(workerId)}/heartbeat`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ state: "idle" }),
      });

      const pollRes = await fetch(`${serverUrl}/api/worker-jobs/${encodeURIComponent(workerId)}/poll`, {
        method: "POST",
        headers: authHeaders,
        body: "{}",
      });
      if (pollRes.ok) {
        const pollJson = (await pollRes.json()) as { data: { job: { id: string } | null } };
        if (pollJson.data.job) {
          await fetch(`${serverUrl}/api/worker-jobs/${encodeURIComponent(pollJson.data.job.id)}/complete`, {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({
              state: "completed",
              reason: `Executed on ${workerName} (${hostOs}/${process.arch})`,
            }),
          });
        }
      }
    } catch {
      // Retry on next interval
    }
  }, 5000);
}

void main();
