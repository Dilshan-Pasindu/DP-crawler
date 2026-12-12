/**
 * Network Diagnostics Engine
 * Reconstructs request waterfall, classifies failures, tracks redirect chains
 */

import type { NetworkRequestEvidence, ConsoleMessageEvidence, ExceptionEvidence } from "./types.js";
import type { TargetDescriptor } from "../model/target.js";

type FailureClassification = NonNullable<NetworkRequestEvidence["failure"]>["classification"];

export interface RequestWaterfallEntry {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly resourceType: string;
  readonly initiator?: {
    readonly type: string;
    readonly url?: string;
    readonly lineNumber?: number;
  };
  readonly actionId?: string;
  readonly frameId?: string;
  readonly timings: {
    readonly queued?: number;
    readonly dnsStart?: number;
    readonly dnsEnd?: number;
    readonly connectStart?: number;
    readonly connectEnd?: number;
    readonly sslStart?: number;
    readonly sslEnd?: number;
    readonly sendStart?: number;
    readonly sendEnd?: number;
    readonly receiveHeadersEnd?: number;
    readonly responseReceived?: number;
    readonly requestTime: number;           // Wall-clock start
    readonly responseTime?: number;        // Wall-clock response received
    readonly endTime?: number;             // Wall-clock completion
  };
  readonly durations: {
    readonly dns?: number;
    readonly tcp?: number;
    readonly ssl?: number;
    readonly send?: number;
    readonly wait?: number;        // TTFB
    readonly receive?: number;
    readonly total?: number;
  };
  readonly status?: number;
  readonly statusText?: string;
  readonly mimeType?: string;
  readonly fromCache: boolean;
  readonly fromServiceWorker: boolean;
  readonly error?: {
    readonly classification: FailureClassification;
    readonly errorText: string;
  };
  readonly redirectChain: readonly string[];  // Request IDs
  readonly redirectOf?: string;               // Parent request ID
}

export interface NetworkFailureClassification {
  readonly classification: FailureClassification;
  readonly description: string;
  readonly isRetryable: boolean;
  readonly isEnvironmentIssue: boolean;
  readonly suggestedAction: string;
}

/**
 * Classify network failure from CDP error text
 */
export function classifyNetworkFailure(errorText: string, canceled: boolean): NetworkFailureClassification {
  const text = errorText.toLowerCase();

  if (canceled) {
    return {
      classification: "cancelled",
      description: "Request was canceled by the browser or application",
      isRetryable: false,
      isEnvironmentIssue: false,
      suggestedAction: "Check if navigation or user action canceled the request",
    };
  }

  if (text.includes("dns") || text.includes("name not resolved") || text.includes("dns_probe_finished_nxdomain")) {
    return {
      classification: "dns-failure",
      description: "DNS resolution failed for the request host",
      isRetryable: true,
      isEnvironmentIssue: true,
      suggestedAction: "Verify DNS configuration and network connectivity",
    };
  }

  if (text.includes("connection refused") || text.includes("econnrefused") || text.includes("connection refused")) {
    return {
      classification: "connection-refused",
      description: "Target server actively refused the connection",
      isRetryable: true,
      isEnvironmentIssue: true,
      suggestedAction: "Verify target server is running and accessible",
    };
  }

  if (text.includes("connection reset") || text.includes("econnreset") || text.includes("connection reset by peer")) {
    return {
      classification: "connection-reset",
      description: "Connection was unexpectedly closed by the remote host",
      isRetryable: true,
      isEnvironmentIssue: true,
      suggestedAction: "Check server stability and network intermediaries",
    };
  }

  if (text.includes("timeout") || text.includes("timed out") || text.includes("etimedout")) {
    return {
      classification: "timeout",
      description: "Request timed out waiting for response",
      isRetryable: true,
      isEnvironmentIssue: true,
      suggestedAction: "Increase timeout or investigate server performance",
    };
  }

  if (text.includes("blocked") || text.includes("blocked by client") || text.includes("blocked by policy")) {
    return {
      classification: "blocked-by-policy",
      description: "Request was blocked by browser policy or extension",
      isRetryable: false,
      isEnvironmentIssue: false,
      suggestedAction: "Check content security policy, ad blockers, or browser settings",
    };
  }

  if (text.includes("cors") || text.includes("cross-origin") || text.includes("access-control-allow-origin")) {
    return {
      classification: "cors-failure",
      description: "Cross-origin request blocked by CORS policy",
      isRetryable: false,
      isEnvironmentIssue: false,
      suggestedAction: "Verify server CORS headers allow the requesting origin",
    };
  }

  if (text.includes("tls") || text.includes("ssl") || text.includes("certificate") || text.includes("cert") || text.includes("handshake")) {
    return {
      classification: "tls-failure",
      description: "TLS/SSL handshake or certificate validation failed",
      isRetryable: false,
      isEnvironmentIssue: true,
      suggestedAction: "Verify certificate validity, chain, and hostname matching",
    };
  }

  return {
    classification: "unknown",
    description: `Network failure: ${errorText}`,
    isRetryable: false,
    isEnvironmentIssue: false,
    suggestedAction: "Investigate network conditions and server logs",
  };
}

/**
 * Interpret HTTP status code with context
 */
export interface HttpStatusInterpretation {
  readonly isExpected: boolean;
  readonly severity: "info" | "warning" | "error" | "critical";
  readonly description: string;
  readonly suggestedAction: string;
}

export function interpretHttpStatus(
  status: number,
  resourceType: string,
  actionContext?: { actionId: string; expectedStatuses?: readonly number[] }
): HttpStatusInterpretation {
  // Check configured expectations
  if (actionContext?.expectedStatuses?.includes(status)) {
    return {
      isExpected: true,
      severity: "info",
      description: `HTTP ${status} matches expected status for this action`,
      suggestedAction: "No action needed",
    };
  }

  // 1xx Informational
  if (status >= 100 && status < 200) {
    return { isExpected: false, severity: "info", description: `Informational response ${status}`, suggestedAction: "Monitor" };
  }

  // 2xx Success
  if (status >= 200 && status < 300) {
    return { isExpected: true, severity: "info", description: `Successful response ${status}`, suggestedAction: "No action needed" };
  }

  // 3xx Redirect
  if (status >= 300 && status < 400) {
    const isNavigation = resourceType === "document" || resourceType === "xhr" || resourceType === "fetch";
    return {
      isExpected: isNavigation,
      severity: isNavigation ? "info" : "warning",
      description: `Redirect ${status}${isNavigation ? " (navigation)" : " (subresource)"}`,
      suggestedAction: isNavigation ? "Expected for navigation" : "Verify redirect is intentional for subresource",
    };
  }

  // 4xx Client Error
  if (status >= 400 && status < 500) {
    switch (status) {
      case 400:
        return { isExpected: false, severity: "warning", description: "Bad Request", suggestedAction: "Check request format and parameters" };
      case 401:
        return { isExpected: false, severity: "error", description: "Unauthorized - authentication required", suggestedAction: "Verify authentication configuration" };
      case 403:
        return { isExpected: false, severity: "error", description: "Forbidden - access denied", suggestedAction: "Check permissions and authorization" };
      case 404:
        return { isExpected: false, severity: "warning", description: "Not Found", suggestedAction: "Verify endpoint exists; may be intentional for optional resources" };
      case 409:
        return { isExpected: false, severity: "warning", description: "Conflict", suggestedAction: "Check for concurrent modification or state conflict" };
      case 422:
        return { isExpected: false, severity: "warning", description: "Unprocessable Entity", suggestedAction: "Validate request payload against schema" };
      case 429:
        return { isExpected: false, severity: "warning", description: "Too Many Requests - rate limited", suggestedAction: "Implement backoff or check rate limit configuration" };
      default:
        return { isExpected: false, severity: "error", description: `Client Error ${status}`, suggestedAction: "Investigate request and server validation" };
    }
  }

  // 5xx Server Error
  if (status >= 500 && status < 600) {
    switch (status) {
      case 500:
        return { isExpected: false, severity: "critical", description: "Internal Server Error", suggestedAction: "Check server logs for exception details" };
      case 502:
        return { isExpected: false, severity: "critical", description: "Bad Gateway", suggestedAction: "Check upstream service health" };
      case 503:
        return { isExpected: false, severity: "critical", description: "Service Unavailable", suggestedAction: "Verify service deployment and capacity" };
      case 504:
        return { isExpected: false, severity: "critical", description: "Gateway Timeout", suggestedAction: "Check upstream service response time" };
      default:
        return { isExpected: false, severity: "critical", description: `Server Error ${status}`, suggestedAction: "Check server logs and monitoring" };
    }
  }

  return { isExpected: false, severity: "warning", description: `Unknown status ${status}`, suggestedAction: "Investigate" };
}

/**
 * Reconstruct request waterfall from network events
 */
export function reconstructWaterfall(
  requests: readonly NetworkRequestEvidence[],
  actionContexts: readonly { actionId: string; startedAt: string; completedAt?: string }[]
): readonly RequestWaterfallEntry[] {
  // Build lookup maps
  const requestMap = new Map<string, NetworkRequestEvidence>();
  for (const req of requests) {
    requestMap.set(req.requestId, req);
  }

  // Build redirect chains
  const redirectChildren = new Map<string, string[]>();
  for (const req of requests) {
    const chain = req.redirectChain ?? [];
    if (chain.length > 0) {
      for (let i = 0; i < chain.length - 1; i++) {
        const parent = chain[i]!;
        const child = chain[i + 1]!;
        const children = redirectChildren.get(parent) ?? [];
        children.push(child);
        redirectChildren.set(parent, children);
      }
    }
  }

  // Convert to waterfall entries
  const entries: RequestWaterfallEntry[] = [];

  for (const req of requests) {
    const entry = convertToWaterfallEntry(req, requestMap, redirectChildren, actionContexts);
    entries.push(entry);
  }

  // Sort by request time
  entries.sort((a, b) => a.timings.requestTime - b.timings.requestTime);

  return entries;
}

function convertToWaterfallEntry(
  req: NetworkRequestEvidence,
  requestMap: Map<string, NetworkRequestEvidence>,
  redirectChildren: Map<string, string[]>,
  actionContexts: readonly { actionId: string; startedAt: string; completedAt?: string }[]
): RequestWaterfallEntry {
  const timing = req.response?.timing;
  const requestTime = req.request.monotonicTimestamp;
  const responseTime = req.response?.monotonicTimestamp;

  // Calculate durations
  const durationsMut: {
    dns?: number;
    tcp?: number;
    ssl?: number;
    send?: number;
    wait?: number;
    receive?: number;
    total?: number;
  } = {};
  if (timing) {
    if (timing.dnsStart !== undefined && timing.dnsEnd !== undefined) durationsMut.dns = timing.dnsEnd - timing.dnsStart;
    if (timing.connectStart !== undefined && timing.connectEnd !== undefined) durationsMut.tcp = timing.connectEnd - timing.connectStart;
    if (timing.sslStart !== undefined && timing.sslEnd !== undefined) durationsMut.ssl = timing.sslEnd - timing.sslStart;
    if (timing.sendStart !== undefined && timing.sendEnd !== undefined) durationsMut.send = timing.sendEnd - timing.sendStart;
    if (timing.dnsStart !== undefined && timing.receiveHeadersEnd !== undefined) durationsMut.wait = timing.receiveHeadersEnd - timing.dnsStart;
    if (timing.receiveHeadersEnd !== undefined && req.response?.timestamp) {
      const responseReceived = new Date(req.response.timestamp).getTime();
      const dnsStartMs = timing.dnsStart ?? 0;
      durationsMut.receive = responseReceived - dnsStartMs - (durationsMut.wait ?? 0);
    }
    if (requestTime && req.response?.monotonicTimestamp) {
      durationsMut.total = req.response.monotonicTimestamp - requestTime;
    }
  }
  const durations = durationsMut as RequestWaterfallEntry["durations"];

  // Determine associated action
  let actionId = req.actionId;
  if (!actionId && actionContexts.length > 0) {
    const reqTime = new Date(req.request.timestamp).getTime();
    for (const ctx of actionContexts) {
      const started = new Date(ctx.startedAt).getTime();
      const completed = ctx.completedAt ? new Date(ctx.completedAt).getTime() : Infinity;
      if (reqTime >= started && reqTime <= completed) {
        actionId = ctx.actionId;
        break;
      }
    }
  }

  // Build redirect chain
  const redirectChain = (req.redirectChain ?? []).slice();
  let redirectOf: string | undefined;
  if (redirectChain.length >= 2) {
    redirectOf = redirectChain[redirectChain.length - 2];
  }

  const timingsMut: {
      queued?: number;
      dnsStart?: number;
      dnsEnd?: number;
      connectStart?: number;
      connectEnd?: number;
      sslStart?: number;
      sslEnd?: number;
      sendStart?: number;
      sendEnd?: number;
      receiveHeadersEnd?: number;
      responseReceived?: number;
      requestTime: number;
      responseTime?: number;
      endTime?: number;
    } = {
      requestTime,
      responseTime,
    };
    if (timing) {
      if (timing.dnsStart !== undefined) timingsMut.queued = timing.dnsStart - timing.dnsStart;
      timingsMut.dnsStart = timing.dnsStart;
      timingsMut.dnsEnd = timing.dnsEnd;
      timingsMut.connectStart = timing.connectStart;
      timingsMut.connectEnd = timing.connectEnd;
      timingsMut.sslStart = timing.sslStart;
      timingsMut.sslEnd = timing.sslEnd;
      timingsMut.sendStart = timing.sendStart;
      timingsMut.sendEnd = timing.sendEnd;
      timingsMut.receiveHeadersEnd = timing.receiveHeadersEnd;
    }
    if (req.response?.monotonicTimestamp !== undefined) {
      timingsMut.endTime = req.response.monotonicTimestamp;
    } else if (req.failure?.errorText !== undefined) {
      timingsMut.endTime = requestTime;
    }

    return {
      requestId: req.requestId,
      url: req.request.url,
      method: req.request.method,
      resourceType: req.request.resourceType,
      initiator: req.request.initiator,
      actionId,
      frameId: req.frameId,
      timings: timingsMut as RequestWaterfallEntry["timings"],
      durations,
      status: req.response?.status,
      statusText: req.response?.statusText,
      mimeType: req.response?.mimeType,
      fromCache: req.response?.fromCache ?? false,
    fromServiceWorker: req.response?.fromServiceWorker ?? false,
    error: req.failure
      ? {
          classification: req.failure.classification,
          errorText: req.failure.errorText,
        }
      : undefined,
    redirectChain,
    redirectOf,
  };
}

/**
 * Group related console messages by normalized stack/message
 */
export interface ConsoleErrorGroup {
  readonly groupId: string;
  readonly normalizedMessage: string;
  readonly normalizedStack?: string;
  readonly count: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly occurrences: readonly ConsoleMessageEvidence[];
  readonly severity: "low" | "medium" | "high";
}

export function groupConsoleErrors(messages: readonly ConsoleMessageEvidence[]): ConsoleErrorGroup[] {
  const groups = new Map<string, ConsoleErrorGroup>();

  for (const msg of messages) {
    if (msg.type !== "error" && msg.type !== "warning" && msg.type !== "assert") continue;

    const normalizedMsg = normalizeConsoleMessage(msg.text);
    const normalizedStack = msg.stackTrace ? normalizeStackTrace(msg.stackTrace) : undefined;
    const key = `${msg.type}|${normalizedMsg}|${normalizedStack ?? "no-stack"}`;

    const existing = groups.get(key);
    if (existing) {
      groups.set(key, {
        ...existing,
        count: existing.count + 1,
        lastSeen: msg.timestamp,
        occurrences: [...existing.occurrences, msg],
      });
    } else {
      const newGroup: any = {
        groupId: `console-group-${groups.size + 1}`,
        normalizedMessage: normalizedMsg,
        count: 1,
        firstSeen: msg.timestamp,
        lastSeen: msg.timestamp,
        occurrences: [msg],
        severity: msg.type === "error" ? "high" : "medium",
      };
      if (normalizedStack !== undefined) {
        newGroup.normalizedStack = normalizedStack;
      }
      groups.set(key, newGroup);
    }
  }

  return Array.from(groups.values()).sort((a, b) => b.count - a.count);
}

function normalizeConsoleMessage(text: string): string {
  return text
    .replace(/\b\d+\b/g, "N")           // Numbers
    .replace(/\b[0-9a-f]{8,}\b/gi, "HEX")  // Hex IDs
    .replace(/https?:\/\/[^\s]+/g, "URL")  // URLs
    .replace(/\b\w+@\w+\.\w+\b/g, "EMAIL") // Emails
    .trim();
}

function normalizeStackTrace(stack: string): string {
  return stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .map((line) =>
      line
        .replace(/\b\d+:\d+\b/g, "LINE:COL")
        .replace(/https?:\/\/[^\s]+/g, "URL")
        .replace(/\b\w+\.\w+\b/g, "FILE")
    )
    .slice(0, 5)
    .join(" | ");
}

/**
 * Group exceptions by normalized stack trace
 */
export interface ExceptionGroup {
  readonly groupId: string;
  readonly normalizedDescription: string;
  readonly normalizedStack: string;
  readonly count: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly occurrences: readonly ExceptionEvidence[];
  readonly severity: "high" | "critical";
}

export function groupExceptions(exceptions: readonly ExceptionEvidence[]): ExceptionGroup[] {
  const groups = new Map<string, ExceptionGroup>();

  for (const exc of exceptions) {
    const normalizedDesc = exc.description.replace(/\b\d+\b/g, "N").replace(/https?:\/\/[^\s]+/g, "URL");
    const normalizedStack = exc.stackTrace ? normalizeStackTrace(exc.stackTrace) : "no-stack";
    const key = `${normalizedDesc}|${normalizedStack}`;

    const existing = groups.get(key);
    if (existing) {
      groups.set(key, {
        ...existing,
        count: existing.count + 1,
        lastSeen: exc.timestamp,
        occurrences: [...existing.occurrences, exc],
      });
    } else {
      groups.set(key, {
        groupId: `exception-group-${groups.size + 1}`,
        normalizedDescription: normalizedDesc,
        normalizedStack,
        count: 1,
        firstSeen: exc.timestamp,
        lastSeen: exc.timestamp,
        occurrences: [exc],
        severity: "critical",
      });
    }
  }

  return Array.from(groups.values()).sort((a, b) => b.count - a.count);
}

/**
 * Correlate network failures with actions and exceptions
 */
export interface NetworkCorrelation {
  readonly networkRequestId: string;
  readonly actionId?: string;
  readonly exceptionIds: readonly string[];
  readonly consoleErrorGroupIds: readonly string[];
  readonly correlationReason: "temporal" | "initiator" | "url-pattern" | "stack-trace" | "action-triggered";
  readonly confidence: "low" | "medium" | "high";
}

export function correlateNetworkWithDiagnostics(
  requests: readonly NetworkRequestEvidence[],
  actionContexts: readonly { actionId: string; startedAt: string; completedAt?: string }[],
  exceptionGroups: readonly ExceptionGroup[],
  consoleGroups: readonly ConsoleErrorGroup[]
): NetworkCorrelation[] {
  const correlations: NetworkCorrelation[] = [];

  for (const req of requests) {
    if (!req.failure && (!req.response || req.response.status < 400)) continue;

    const reqTime = new Date(req.request.timestamp).getTime();
    const actionId = req.actionId;
    let correlationReason: NetworkCorrelation["correlationReason"] = "temporal";
    let confidence: NetworkCorrelation["confidence"] = "low";
    const exceptionIds: string[] = [];
    const consoleGroupIds: string[] = [];

    // Check temporal correlation with actions
    if (actionId) {
      correlationReason = "action-triggered";
      confidence = "high";
    } else {
      // Find closest action
      for (const ctx of actionContexts) {
        const started = new Date(ctx.startedAt).getTime();
        const completed = ctx.completedAt ? new Date(ctx.completedAt).getTime() : Infinity;
        if (reqTime >= started - 5000 && reqTime <= completed + 5000) {
          correlationReason = "temporal";
          confidence = "medium";
          break;
        }
      }
    }

    // Correlate with exceptions (stack trace URL matching)
    for (const excGroup of exceptionGroups) {
      for (const occ of excGroup.occurrences) {
        if (occ.url && req.request.url.includes(new URL(occ.url).pathname.split("/").pop() ?? "")) {
          exceptionIds.push(excGroup.groupId);
          correlationReason = "stack-trace";
          confidence = "high";
        }
      }
    }

    // Correlate with console errors (URL patterns)
    for (const consoleGroup of consoleGroups) {
      for (const occ of consoleGroup.occurrences) {
        if (occ.timestamp && Math.abs(new Date(occ.timestamp).getTime() - reqTime) < 2000) {
          consoleGroupIds.push(consoleGroup.groupId);
          if (confidence === "low") confidence = "medium";
        }
      }
    }

    const correlation: any = {
      networkRequestId: req.requestId,
      exceptionIds,
      consoleErrorGroupIds: consoleGroupIds,
      correlationReason,
      confidence,
    };
    if (actionId !== undefined) {
      correlation.actionId = actionId;
    }
    correlations.push(correlation);
  }

  return correlations;
}