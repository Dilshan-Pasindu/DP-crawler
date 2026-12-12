import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildElementKey } from "../../brain/identity.js";
import {
  RunBlockedError,
  supportsAction,
  UnsupportedOperationError,
  type AdapterInfo,
  type AdapterSession,
  type InteractionExecutionResult,
  type PlatformAdapter,
  type SafetyProtection,
  type StateSnapshot,
  type TargetDescriptor,
  type UIAction,
  type UniversalNode,
} from "../../model/index.js";
import { HelperProcessManager } from "../../transports/process-manager.js";
import {
  AttachTargetResultSchema,
  DiscoverResultSchema,
  ExecuteActionResultSchema,
  RpcNodeDtoSchema,
  type RpcNodeDto,
} from "../../transports/protocol.js";
import { MacosAxAdapter } from "../macos/ax.js";
import {
  getJavaSafetyProtections,
  JAVA_MACOS_AX_CAPABILITIES,
  JAVA_WINDOWS_JAB_CAPABILITIES,
} from "./capabilities.js";
import {
  probeJavaFxAvailability,
  resolveJavaJabHelperLaunch,
  verifyJavaProcessBoundary,
} from "./process.js";

function mapJabDtoToUniversalNode(dto: RpcNodeDto): UniversalNode {
  const key = buildElementKey({
    role: dto.role,
    name: dto.name,
    context: dto.context,
    ...(dto.automationId !== undefined && dto.automationId.length > 0
      ? { elementId: dto.automationId }
      : {}),
  });

  return {
    key,
    role: dto.role,
    name: dto.name,
    context: dto.context,
    ...(dto.automationId !== undefined ? { elementId: dto.automationId } : {}),
    ...(dto.title !== undefined ? { title: dto.title } : {}),
    ...(dto.tooltip !== undefined ? { tooltip: dto.tooltip } : {}),
    ...(dto.value !== undefined ? { value: dto.value } : {}),
    ...(dto.bounds !== undefined ? { bounds: dto.bounds } : {}),
    visible: dto.visible,
    enabled: dto.enabled,
    interactive: dto.interactive,
    supportedActions: dto.supportedActions,
    identityConfidence: dto.identityConfidence,
    discoverySources: ["accessibility"],
    children: dto.children.map(mapJabDtoToUniversalNode),
    ref: {
      key,
      driverRef: dto.driverRef,
    },
  };
}

function toMacosJavaTarget(target: TargetDescriptor): TargetDescriptor {
  return {
    ...target,
    platform: "macos",
    adapter: "macos-ax",
    macos: {
      ...(target.java?.helperCommand !== undefined ? { helperCommand: target.java.helperCommand } : {}),
      ...(target.java?.helperArgs !== undefined ? { helperArgs: target.java.helperArgs } : {}),
      ...(target.java?.operationTimeoutMs !== undefined
        ? { operationTimeoutMs: target.java.operationTimeoutMs }
        : {}),
      ...(target.java?.startCommand !== undefined ? { startCommand: target.java.startCommand } : {}),
      bundleId: target.java?.bundleId ?? "net.java.openjdk.java",
      ...(target.java?.includeMenuBar !== undefined ? { includeMenuBar: target.java.includeMenuBar } : {}),
    },
  };
}

/**
 * Phase 6 Java Desktop adapter:
 * - `java-macos`: Swing via macOS AXUIElement (`MacosAxAdapter`), keeping unprovisioned JavaFX UNPROVEN.
 * - `java-windows`: Windows Java Access Bridge via isolated `.NET 8` P/Invoke helper (`native/java-jab-helper`).
 */
export class JavaAccessBridgeAdapter implements PlatformAdapter {
  private readonly macosAx = new MacosAxAdapter();

  readonly info: AdapterInfo = {
    kind: "java-access-bridge",
    platform: "java-windows",
    version: "0.1.0",
    capabilities: JAVA_WINDOWS_JAB_CAPABILITIES,
  };

  async checkAvailability(target: TargetDescriptor): Promise<{
    readonly available: boolean;
    readonly details: readonly string[];
  }> {
    if (target.java?.toolkit === "javafx" && target.java.helperCommand === undefined) {
      const fx = probeJavaFxAvailability(target);
      if (!fx.available) {
        return {
          available: false,
          details: [fx.reason],
        };
      }
    }

    if (target.platform === "java-macos") {
      const macAvail = await this.macosAx.checkAvailability(toMacosJavaTarget(target));
      return {
        available: macAvail.available,
        details: [
          "Java macOS Swing routed through AXUIElement helper",
          ...macAvail.details,
        ],
      };
    }

    if (process.platform !== "win32" && target.java?.helperCommand === undefined) {
      return {
        available: false,
        details: [
          `Windows Java Access Bridge adapter requires a Windows host (current platform: ${process.platform}).`,
        ],
      };
    }

    const launch = resolveJavaJabHelperLaunch(target);
    let manager: HelperProcessManager | null = null;
    try {
      manager = await HelperProcessManager.spawn({
        command: launch.command,
        args: launch.args,
      });
      const env = manager.initializeResult.environment;
      return {
        available: env.sessionStatus === "OK",
        details: [
          `OS: ${env.osVersion} (${env.architecture})`,
          `Backend: ${env.backend}, Session: ${env.sessionStatus}${env.sessionReason ? ` (${env.sessionReason})` : ""}`,
        ],
      };
    } catch (err) {
      return {
        available: false,
        details: [err instanceof Error ? err.message : String(err)],
      };
    } finally {
      if (manager !== null) {
        await manager.shutdown();
      }
    }
  }

  async openSession(target: TargetDescriptor): Promise<AdapterSession> {
    let javafxReady: boolean | undefined;
    if (target.java?.toolkit === "javafx" && target.java.helperCommand === undefined) {
      const fx = probeJavaFxAvailability(target);
      javafxReady = fx.available;
      if (!fx.available) {
        throw new RunBlockedError("UNPROVEN_JAVAFX_RUNTIME", fx.reason);
      }
    }

    if (target.platform === "java-macos") {
      const inner = await this.macosAx.openSession(toMacosJavaTarget(target));
      return {
        ...inner,
        adapterInfo: {
          ...inner.adapterInfo,
          kind: "java-access-bridge",
          platform: "java-macos",
          capabilities: {
            ...JAVA_MACOS_AX_CAPABILITIES,
            ...inner.adapterInfo.capabilities,
          },
        },
        async getSafetyCoverage(): Promise<readonly SafetyProtection[]> {
          return getJavaSafetyProtections({
            platform: "java-macos",
            accessibilityReady: true,
            ...(target.java?.toolkit !== undefined ? { toolkit: target.java.toolkit } : {}),
            ...(javafxReady !== undefined ? { javafxReady } : {}),
          });
        },
      };
    }

    if (process.platform !== "win32" && target.java?.helperCommand === undefined) {
      throw new RunBlockedError(
        "UNSUPPORTED_HOST_OS",
        `Windows Java Access Bridge adapter cannot run on ${process.platform}.`,
      );
    }

    const launch = resolveJavaJabHelperLaunch(target);
    const timeoutMs = target.java?.operationTimeoutMs ?? 10_000;
    const manager = await HelperProcessManager.spawn({
      command: launch.command,
      args: launch.args,
    });

    try {
      const env = manager.initializeResult.environment;
      if (env.sessionStatus === "BLOCKED_ENVIRONMENT") {
        throw new RunBlockedError(
          "BLOCKED_ENVIRONMENT",
          env.sessionReason ?? "Windows Java Access Bridge or desktop session is unavailable.",
        );
      }

      const rawAttach = await manager.client.request(
        "attachTarget",
        {
          entryPoint: target.entryPoint,
          processIdentity: target.processIdentity,
          startCommand: target.java?.startCommand,
        },
        timeoutMs,
      );
      const attachRes = AttachTargetResultSchema.parse(rawAttach);
      if (!attachRes.attached) {
        throw new RunBlockedError(
          "TARGET_ATTACH_FAILED",
          attachRes.reason ?? "Failed to attach Windows Java target.",
        );
      }

      const boundary = verifyJavaProcessBoundary(
        target.processIdentity,
        attachRes.executablePath,
        attachRes.bundleId,
      );
      if (!boundary.valid) {
        throw new RunBlockedError("PROCESS_BOUNDARY_MISMATCH", boundary.reason ?? "Java process mismatch");
      }

      const sessionId = `jab_${Date.now().toString(36)}`;
      const helperCaps = manager.initializeResult.capabilities;
      const adapterInfo: AdapterInfo = {
        kind: "java-access-bridge",
        platform: "java-windows",
        version: "0.1.0",
        runtimeVersion: `${env.runtimeVersion} / ${env.backend}`,
        capabilities: {
          ...JAVA_WINDOWS_JAB_CAPABILITIES,
          discovery: helperCaps.discovery,
          invoke: helperCaps.invoke,
          setValue: helperCaps.setValue,
          toggle: helperCaps.toggle,
          select: helperCaps.select,
          expand: helperCaps.expand,
          collapse: helperCaps.collapse,
          focus: helperCaps.focus,
          // The native helper has no verified pixel-masking contract; do not expose raw desktop captures.
          screenshots: false,
          accessibilityEvents: helperCaps.accessibilityEvents,
          stateRestore: helperCaps.stateRestore,
        },
      };

      const evidenceRunDir = path.join(
        target.evidence?.outputDir ?? "reports",
        "evidence",
        target.evidence?.runId ?? sessionId,
      );

      return {
        sessionId,
        adapterInfo,

        async getSafetyCoverage(): Promise<readonly SafetyProtection[]> {
          return getJavaSafetyProtections({
            platform: "java-windows",
            accessibilityReady: env.interactiveDesktop,
            ...(target.java?.toolkit !== undefined ? { toolkit: target.java.toolkit } : {}),
            ...(javafxReady !== undefined ? { javafxReady } : {}),
          });
        },

        async discover(): Promise<StateSnapshot> {
          const raw = await manager.client.request("discover", {}, timeoutMs);
          const parsed = DiscoverResultSchema.parse(raw);
          return {
            location: parsed.location,
            stateHash: parsed.stateHash,
            nodes: parsed.nodes.map(mapJabDtoToUniversalNode),
            ...(parsed.scrollLimitReached !== undefined
              ? { scrollLimitReached: parsed.scrollLimitReached }
              : {}),
          };
        },

        async resolveNode(node: UniversalNode): Promise<UniversalNode | null> {
          const raw = await manager.client.request(
            "resolveNode",
            {
              key: node.key,
              role: node.role,
              name: node.name,
              context: node.context,
              automationId: node.elementId,
              driverRef: node.ref.driverRef,
            },
            timeoutMs,
          );
          if (raw === null || raw === undefined) return null;
          return mapJabDtoToUniversalNode(RpcNodeDtoSchema.parse(raw));
        },

        async executeAction(node: UniversalNode, action: UIAction): Promise<InteractionExecutionResult> {
          if (!supportsAction(adapterInfo.capabilities, action.type)) {
            throw new UnsupportedOperationError(adapterInfo.kind, action.type);
          }

          try {
            const raw = await manager.client.request(
              "executeAction",
              {
                nodeKey: node.key,
                driverRef: node.ref.driverRef,
                role: node.role,
                name: node.name,
                action,
              },
              timeoutMs,
            );
            const res = ExecuteActionResultSchema.parse(raw);
            const mappedSignals = res.signals.map((s) => ({
              kind: s.kind,
              detail: s.detail,
              inClickedSubtree: s.inClickedSubtree,
              ...(s.targetKey !== undefined ? { targetKey: s.targetKey } : {}),
            }));

            if (res.foregroundProcessMismatch === true) {
              return {
                attempted: false,
                succeeded: false,
                obscured: true,
                unstable: false,
                dispatchMayHaveHappened: false,
                unsupportedReason: "Foreground window belongs to another process",
                signals: mappedSignals,
              };
            }

            return {
              attempted: res.attempted,
              succeeded: res.succeeded,
              obscured: res.obscured,
              unstable: res.unstable,
              ...(res.dispatchMayHaveHappened !== undefined
                ? { dispatchMayHaveHappened: res.dispatchMayHaveHappened }
                : {}),
              ...(res.unsupportedReason !== undefined
                ? { unsupportedReason: res.unsupportedReason }
                : {}),
              signals: mappedSignals,
            };
          } catch (err) {
            if (!manager.isAlive()) {
              return {
                attempted: true,
                succeeded: false,
                obscured: false,
                unstable: false,
                dispatchMayHaveHappened: true,
                signals: [
                  {
                    kind: "process-crash",
                    targetKey: node.key,
                    detail: err instanceof Error ? err.message : String(err),
                    inClickedSubtree: false,
                    error: {
                      code: "HELPER_CRASH",
                      category: "helper-failure",
                      message: err instanceof Error ? err.message : String(err),
                      source: "application",
                    },
                  },
                ],
              };
            }
            throw err;
          }
        },

        async captureScreenshot(label: string): Promise<string | null> {
          if (!adapterInfo.capabilities.screenshots || target.evidence?.screenshots === false) {
            return null;
          }
          const raw = await manager.client.request("captureScreenshot", { label }, timeoutMs);
          if (raw === null || typeof raw !== "object" || !("pngBase64" in raw)) {
            return null;
          }
          const b64 = (raw as { pngBase64?: unknown }).pngBase64;
          if (typeof b64 !== "string" || b64.length === 0) return null;
          mkdirSync(evidenceRunDir, { recursive: true });
          const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_");
          const outPath = path.join(evidenceRunDir, `${safeLabel}.png`);
          writeFileSync(outPath, Buffer.from(b64, "base64"));
          return outPath;
        },

        async restoreState(): Promise<{ readonly ok: boolean; readonly reason?: string }> {
          return { ok: false, reason: "Java JAB adapter does not auto-reset external JVM state" };
        },

        async dispose(): Promise<void> {
          await manager.shutdown();
        },
      };
    } catch (err) {
      await manager.shutdown();
      throw err;
    }
  }
}
