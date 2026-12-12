import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ActionContext } from "../../evidence/types.js";
import type { CrawlSessionRecord } from "../shared/types.js";
import type { DashboardStorage } from "./storage.js";

const ACTIVE_STATES = new Set(["queued", "starting", "running", "cancelling"]);

async function lastAction(session: CrawlSessionRecord): Promise<ActionContext | null> {
  const actionsPath = path.join(session.outputDir, session.runId, "evidence", "actions.jsonl");
  try {
    const lines = (await readFile(actionsPath, "utf8")).trim().split("\n");
    let partialTail = false;
    for (let index = lines.length - 1; index >= 0; index--) {
      try {
        const action = JSON.parse(lines[index]!) as ActionContext;
        if (action.actionId && action.dispatchState) {
          return partialTail ? { ...action, dispatchState: "uncertain" } : action;
        }
      } catch {
        // A process crash can leave a partial final JSONL record.
        partialTail = true;
      }
    }
  } catch {
    // A queued run may not have opened an evidence store yet.
  }
  return null;
}

/** Reconcile persisted state before accepting API traffic. Never replay actions. */
export async function recoverInterruptedSessions(storage: DashboardStorage): Promise<void> {
  const sessions = await storage.listSessions();
  const queuedRemoteSessions = new Set((await storage.listWorkerJobs())
    .filter((job) => job.state === "queued" && job.sessionId)
    .map((job) => job.sessionId));
  const recoveredAt = new Date().toISOString();
  let changed = false;
  for (let index = 0; index < sessions.length; index++) {
    const session = sessions[index]!;
    const requests = await storage.loadInputRequests(session.id);
    for (const request of requests) {
      if (request.status === "pending") {
        await storage.saveInputRequest({ ...request, status: "cancelled", respondedAt: recoveredAt });
      }
    }
    if (!ACTIVE_STATES.has(session.state) || (session.state === "queued" && queuedRemoteSessions.has(session.id))) continue;
    const action = await lastAction(session);
    const actionNote = action
      ? `Last action ${action.actionId}: ${action.dispatchState}. Its outcome must be verified before another run.`
      : "No action dispatch checkpoint was found.";
    sessions[index] = {
      ...session,
      state: "interrupted",
      finishedAt: recoveredAt,
      durationMs: session.startedAt ? Math.max(0, Date.parse(recoveredAt) - Date.parse(session.startedAt)) : undefined,
      failureReason: `Dashboard process stopped before this crawl finished. ${actionNote} No action was replayed.`,
      currentStep: "Interrupted; review evidence before starting a new crawl",
      limitations: [...session.limitations, "Run recovery does not replay browser actions or restore the prior browser session."],
    };
    changed = true;
  }
  if (changed) await storage.saveSessions(sessions);
}
