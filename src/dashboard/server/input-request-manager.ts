import { randomUUID } from "node:crypto";
import type {
  InputRequest,
  InputResponse,
  InputField,
} from "../shared/types.js";
import type { DashboardStorage } from "./storage.js";
import type { DashboardEventManager } from "./event-manager.js";

interface PendingInputRequest {
  request: InputRequest;
  resolve: (response: InputResponse) => void;
  reject: (error: Error) => void;
  timeoutTimer: ReturnType<typeof setTimeout>;
  retryCount: number;
}

export class InputRequestManager {
  private readonly pendingRequests = new Map<string, PendingInputRequest>();
  private readonly maxRetries = 3;
  private readonly defaultTimeoutMs = 5 * 60 * 1000; // 5 minutes

  constructor(
    private readonly storage: DashboardStorage,
    private readonly eventManager: DashboardEventManager
  ) {}

  /**
   * Creates a new input request and waits for user response.
   * Returns the user's response or throws on timeout/cancellation.
   */
  async requestInput(request: InputRequest): Promise<InputResponse> {
    return new Promise((resolve, reject) => {
      const pending: PendingInputRequest = {
        request: { ...request, status: "pending" },
        resolve,
        reject,
        timeoutTimer: setTimeout(() => { void this.handleTimeout(request.requestId); }, request.timeoutMs ?? this.defaultTimeoutMs),
        retryCount: 0,
      };
      this.pendingRequests.set(request.requestId, pending);
      void (async () => {
        await this.storage.saveInputRequest(pending.request);
        await this.eventManager.publish({
          sessionId: request.sessionId,
          type: "input.requested",
          level: "info",
          category: "input",
          message: `Input requested for gated element: ${request.elementKey}`,
          payload: { request: pending.request },
        });
      })().catch((error) => {
        clearTimeout(pending.timeoutTimer);
        this.pendingRequests.delete(request.requestId);
        reject(error);
      });
    });
  }

  /**
   * Submits a response to a pending input request.
   */
  async respondToRequest(requestId: string, values: Record<string, string>): Promise<void> {
    const pending = this.pendingRequests.get(requestId);
    if (!pending) {
      throw new Error(`Input request "${requestId}" not found or already resolved`);
    }

    clearTimeout(pending.timeoutTimer);

    const response: InputResponse = {
      requestId,
      submitted: true,
      values,
      skipped: false,
      respondedAt: new Date().toISOString(),
    };

    // Update stored request
    const updatedRequest: InputRequest = {
      ...pending.request,
      status: "submitted",
      respondedAt: response.respondedAt,
    };
    await this.storage.saveInputRequest(updatedRequest);

    // Emit event
    await this.eventManager.publish({
      sessionId: pending.request.sessionId,
      type: "input.responded",
      level: "info",
      category: "input",
      message: `User submitted input for ${pending.request.elementKey}`,
      payload: { requestId, elementKey: pending.request.elementKey },
    });

    pending.resolve(response);
    this.pendingRequests.delete(requestId);
  }

  /**
   * Skips a pending input request.
   */
  async skipRequest(requestId: string): Promise<void> {
    const pending = this.pendingRequests.get(requestId);
    if (!pending) {
      throw new Error(`Input request "${requestId}" not found or already resolved`);
    }

    clearTimeout(pending.timeoutTimer);

    const response: InputResponse = {
      requestId,
      submitted: false,
      values: {},
      skipped: true,
      respondedAt: new Date().toISOString(),
    };

    // Update stored request
    const updatedRequest: InputRequest = {
      ...pending.request,
      status: "skipped",
      respondedAt: response.respondedAt,
    };
    await this.storage.saveInputRequest(updatedRequest);

    // Emit event
    await this.eventManager.publish({
      sessionId: pending.request.sessionId,
      type: "input.skipped",
      level: "info",
      category: "input",
      message: `User skipped input for ${pending.request.elementKey}`,
      payload: { requestId, elementKey: pending.request.elementKey },
    });

    pending.resolve(response);
    this.pendingRequests.delete(requestId);
  }

  /**
   * Cancels a pending input request.
   */
  async cancelRequest(requestId: string): Promise<void> {
    const pending = this.pendingRequests.get(requestId);
    if (!pending) {
      throw new Error(`Input request "${requestId}" not found or already resolved`);
    }

    clearTimeout(pending.timeoutTimer);

    // Update stored request
    const updatedRequest: InputRequest = {
      ...pending.request,
      status: "cancelled",
      respondedAt: new Date().toISOString(),
    };
    await this.storage.saveInputRequest(updatedRequest);

    // Emit event
    await this.eventManager.publish({
      sessionId: pending.request.sessionId,
      type: "input.timeout",
      level: "warn",
      category: "input",
      message: `Input request cancelled for ${pending.request.elementKey}`,
      payload: { requestId, elementKey: pending.request.elementKey },
    });

    pending.reject(new Error("Input request cancelled"));
    this.pendingRequests.delete(requestId);
  }

  /**
   * Gets a pending input request by ID.
   */
  getPendingRequest(requestId: string): InputRequest | null {
    const pending = this.pendingRequests.get(requestId);
    return pending ? pending.request : null;
  }

  /**
   * Gets all pending input requests for a session.
   */
  getPendingRequestsForSession(sessionId: string): InputRequest[] {
    const requests: InputRequest[] = [];
    for (const pending of this.pendingRequests.values()) {
      if (pending.request.sessionId === sessionId) {
        requests.push(pending.request);
      }
    }
    return requests;
  }

  /**
   * Handles timeout for a request.
   */
  private async handleTimeout(requestId: string): Promise<void> {
    const pending = this.pendingRequests.get(requestId);
    if (!pending) return;

    // Check if we should retry
    if (pending.retryCount < this.maxRetries) {
      pending.retryCount += 1;
      // Re-emit the request event for retry
      await this.eventManager.publish({
        sessionId: pending.request.sessionId,
        type: "input.requested",
        level: "info",
        category: "input",
        message: `Input requested (retry ${pending.retryCount}) for gated element: ${pending.request.elementKey}`,
        payload: { request: { ...pending.request, status: "pending" as const } },
      });
      // Reset timeout
      pending.timeoutTimer = setTimeout(() => this.handleTimeout(requestId), pending.request.timeoutMs ?? this.defaultTimeoutMs);
      return;
    }

    // Max retries exceeded - mark as timeout
    const response: InputResponse = {
      requestId,
      submitted: false,
      values: {},
      skipped: false,
      respondedAt: new Date().toISOString(),
    };

    const updatedRequest: InputRequest = {
      ...pending.request,
      status: "timeout",
      respondedAt: response.respondedAt,
    };
    await this.storage.saveInputRequest(updatedRequest);

    await this.eventManager.publish({
      sessionId: pending.request.sessionId,
      type: "input.timeout",
      level: "warn",
      category: "input",
      message: `Input request timed out for ${pending.request.elementKey}`,
      payload: { requestId, elementKey: pending.request.elementKey },
    });

    pending.reject(new Error("Input request timed out"));
    this.pendingRequests.delete(requestId);
  }

  /**
   * Cleans up all pending requests for a session (e.g., when crawl is cancelled).
   */
  async cleanupSession(sessionId: string): Promise<void> {
    const toCleanup: PendingInputRequest[] = [];
    for (const [requestId, pending] of this.pendingRequests.entries()) {
      if (pending.request.sessionId === sessionId) {
        toCleanup.push(pending);
      }
    }

    for (const pending of toCleanup) {
      clearTimeout(pending.timeoutTimer);
      pending.reject(new Error("Crawl session ended"));
      this.pendingRequests.delete(pending.request.requestId);

      const updatedRequest: InputRequest = {
        ...pending.request,
        status: "cancelled",
        respondedAt: new Date().toISOString(),
      };
      await this.storage.saveInputRequest(updatedRequest);
    }
  }
}