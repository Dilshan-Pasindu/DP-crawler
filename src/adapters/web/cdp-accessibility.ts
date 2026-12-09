/**
 * CDP Accessibility Domain Integration
 * Fetches and processes accessibility tree for enhanced discovery
 */

import type { Page } from "./cdp/types.js";
import type { UniversalNode, Bounds, DiscoverySource } from "../../model/index.js";
import { buildElementKey, normalizeName } from "../../brain/identity.js";

interface AXNode {
  readonly nodeId: string;
  readonly role?: { readonly value: string };
  readonly name?: { readonly value: string };
  readonly description?: string;
  readonly value?: { readonly value: string };
  readonly properties?: readonly {
    readonly name: string;
    readonly value: { readonly value: string };
  }[];
  readonly childIds?: readonly string[];
  readonly parentId?: string;
  readonly backendDOMNodeId?: number;
}

interface AXTree {
  readonly nodes: readonly AXNode[];
}

interface ComputedStyle {
  readonly computedStyle: readonly { readonly name: string; readonly value: string }[];
}

/**
 * Fetch full accessibility tree from CDP
 */
export async function fetchAccessibilityTree(page: Page): Promise<AXTree | null> {
  try {
    const client = await page.context().newCDPSession(page);
    const res = await client.send("Accessibility.getFullAXTree", {});
    await client.detach();
    const payload = ((res as { result?: unknown }).result ?? res) as Partial<AXTree> | null;
    if (!payload || !Array.isArray(payload.nodes)) {
      return null;
    }
    return { nodes: payload.nodes };
  } catch (err) {
    console.warn("[CDP Accessibility] Failed to fetch accessibility tree:", err);
    return null;
  }
}

/**
 * Fetch partial accessibility tree for a specific node
 */
export async function fetchPartialAXTree(page: Page, nodeId: string): Promise<AXTree | null> {
  try {
    const client = await page.context().newCDPSession(page);
    const res = await client.send("Accessibility.getPartialAXTree", { nodeId });
    await client.detach();
    const payload = ((res as { result?: unknown }).result ?? res) as Partial<AXTree> | null;
    if (!payload || !Array.isArray(payload.nodes)) {
      return null;
    }
    return { nodes: payload.nodes };
  } catch (err) {
    console.warn("[CDP Accessibility] Failed to fetch partial tree:", err);
    return null;
  }
}

/**
 * Get computed style for a backend DOM node (for visibility checks)
 */
export async function getComputedStyle(page: Page, backendNodeId: number): Promise<ComputedStyle | null> {
  try {
    const client = await page.context().newCDPSession(page);
    const res = await client.send("CSS.getComputedStyleForNode", { backendNodeId });
    await client.detach();
    const payload = ((res as { result?: unknown }).result ?? res) as Partial<ComputedStyle> | null;
    if (!payload || !Array.isArray(payload.computedStyle)) {
      return null;
    }
    return { computedStyle: payload.computedStyle };
  } catch {
    return null;
  }
}

/**
 * Convert AX tree nodes to UniversalNodes
 */
export function convertAXTreeToNodes(
  axTree: AXTree,
  domNodes: readonly UniversalNode[]
): UniversalNode[] {
  const domByKey = new Map(domNodes.map((n) => [n.key, n]));
  const domByBackendId = new Map<number, UniversalNode>();

  for (const node of domNodes) {
    if (node.ref.driverRef.includes("backend-node-")) {
      const match = node.ref.driverRef.match(/backend-node-(\d+)/);
      if (match && match[1]) {
        domByBackendId.set(parseInt(match[1], 10), node);
      }
    }
  }

  const axNodes: UniversalNode[] = [];

  const hasDomForm = domNodes.some((n) => n.role === "form");
  const hasDomInputs = domNodes.some((n) => n.role === "textbox" || n.role === "combobox" || n.role === "checkbox");

  const isShadowDateWidget = (role: string, name: string): boolean => {
    const trimmed = name.trim();
    if (role === "button" && /^Show (date|time|month|week) picker$/i.test(trimmed)) return true;
    if (role === "spinbutton" && /^(Year|Month|Day|Hours|Minutes|Seconds|Milliseconds|AM\/PM)$/i.test(trimmed)) {
      return true;
    }
    return false;
  };

  for (const axNode of axTree.nodes) {
    // Try to match with DOM node
    let matchedDom: UniversalNode | undefined;

    if (axNode.backendDOMNodeId !== undefined) {
      matchedDom = domByBackendId.get(axNode.backendDOMNodeId);
    }

    const rawName = axNode.name?.value ?? "";
    const rawRole = axNode.role?.value ?? "";

    if (!matchedDom && rawName) {
      // Fallback: match by name and role
      matchedDom = domNodes.find(
        (n) =>
          normalizeName(n.name) === normalizeName(rawName) &&
          normalizeName(n.role) === normalizeName(rawRole)
      );
    }

    if (!matchedDom && rawRole === "textbox" && /^[•*\s]+$/.test(rawName)) {
      matchedDom = domNodes.find((n) => n.inputType === "password");
    }

    if (matchedDom) {
      // Enhance existing DOM node with accessibility info
      const newValue = axNode.value?.value ?? matchedDom.value;
      axNodes.push({
        ...matchedDom,
        role: axNode.role?.value ?? matchedDom.role,
        name: axNode.name?.value ?? matchedDom.name,
        value: newValue ?? "",
        discoverySources: [...new Set([...matchedDom.discoverySources, "accessibility" as DiscoverySource])],
        identityConfidence: upgradeConfidence(matchedDom.identityConfidence),
      });
    } else {
      if (isShadowDateWidget(rawRole, rawName)) {
        continue;
      }
      // Do not emit standalone unmatched ax-tree form inputs when DOM already captured the page's form/inputs,
      // otherwise they lack ownedByFormKey and bypass form gating.
      if ((hasDomForm || hasDomInputs) && (rawRole === "textbox" || rawRole === "searchbox" || rawRole === "spinbutton")) {
        continue;
      }
      // New accessibility-only node
      const universalNode = axNodeToUniversalNode(axNode, axTree);
      if (universalNode) {
        axNodes.push(universalNode);
      }
    }
  }

  // Filter to only interactive nodes (those with meaningful actions)
  return axNodes.filter((n) => n.interactive);
}

function axNodeToUniversalNode(axNode: AXNode, axTree: AXTree): UniversalNode | null {
  if (!axNode.role?.value) return null;

  const role = axNode.role.value;
  const name = axNode.name?.value ?? "";
  const context = `ax-tree#${axNode.nodeId}`;

  // Build properties map
  const properties = new Map<string, string>();
  for (const prop of axNode.properties ?? []) {
    properties.set(prop.name, prop.value?.value ?? "");
  }

  const testId = properties.get("test-id") ?? properties.get("data-testid");
  const elementId = properties.get("id");

  // Determine supported actions from role
  const supportedActions = inferSupportedActions(role, properties);

  // Identity confidence: accessibility nodes generally have good semantic info
  const identityConfidence = name.length > 0 ? "MEDIUM" : "LOW";

  const key = buildElementKey({
    role,
    name,
    context,
    ...(testId ? { testId } : {}),
    ...(elementId ? { elementId } : {}),
  });

  return {
    key,
    role,
    name,
    context,
    ...(testId ? { testId } : {}),
    ...(elementId ? { elementId } : {}),
    visible: true, // Assume visible if in AX tree
    enabled: !properties.get("disabled"),
    interactive: supportedActions.length > 0,
    supportedActions,
    identityConfidence,
    discoverySources: ["accessibility"],
    children: [],
    ref: {
      key,
      driverRef: `ax-node-${axNode.nodeId}`,
    },
  };
}

function inferSupportedActions(role: string, properties: Map<string, string>): string[] {
  const actions = ["focus"];

  switch (role) {
    case "button":
    case "link":
    case "menuitem":
    case "tab":
      actions.unshift("invoke");
      break;
    case "textbox":
    case "searchbox":
      actions.unshift("setValue");
      break;
    case "combobox":
    case "listbox":
      actions.unshift("select");
      break;
    case "checkbox":
    case "switch":
      actions.unshift("toggle");
      break;
    case "treeitem":
      if (properties.get("aria-expanded") !== undefined) {
        actions.unshift(properties.get("aria-expanded") === "true" ? "collapse" : "expand");
      }
      actions.unshift("invoke");
      break;
    case "slider":
    case "spinbutton":
      actions.unshift("setValue");
      break;
  }

  // Only consider truly interactive (not just focusable)
  const hasMeaningfulAction = actions.some(a => a !== "focus");
  return hasMeaningfulAction ? actions : [];
}

function upgradeConfidence(current: "HIGH" | "MEDIUM" | "LOW", hasWeakIdentityHint?: boolean): "HIGH" | "MEDIUM" | "LOW" {
  // Don't upgrade if DOM explicitly marked weak identity
  if (hasWeakIdentityHint) return current;
  if (current === "LOW") return "MEDIUM";
  if (current === "MEDIUM") return "HIGH";
  return "HIGH";
}

/**
 * Merge accessibility nodes with DOM nodes (from discovery.ts)
 * Prefers accessibility role/name when available
 */
export function mergeAccessibilityWithDOM(
  domNodes: readonly UniversalNode[],
  axNodes: readonly UniversalNode[]
): UniversalNode[] {
  const merged = new Map<string, UniversalNode>();

  // Add DOM nodes first
  for (const node of domNodes) {
    merged.set(node.key, node);
  }

  // Merge or add accessibility nodes
  for (const axNode of axNodes) {
    const existing = merged.get(axNode.key);
    if (existing) {
      // Check if DOM node had weak identity hint
      const hasWeakIdentityHint = (existing as any).weakIdentityHint === true;

      // Merge: prefer accessibility role/name, combine sources
      const newValue = axNode.value ?? existing.value;
      merged.set(axNode.key, {
        ...existing,
        role: axNode.role,
        name: axNode.name,
        value: newValue ?? "",
        discoverySources: [...new Set([...existing.discoverySources, ...axNode.discoverySources])],
        identityConfidence: upgradeConfidence(existing.identityConfidence, hasWeakIdentityHint),
        supportedActions: [...new Set([...existing.supportedActions, ...axNode.supportedActions])],
      });
    } else {
      merged.set(axNode.key, axNode);
    }
  }

  return Array.from(merged.values());
}

/**
 * Check if CDP Accessibility domain is available
 */
export async function checkAccessibilitySupport(page: Page): Promise<boolean> {
  try {
    const client = await page.context().newCDPSession(page);
    await client.send("Accessibility.getFullAXTree", {});
    await client.detach();
    return true;
  } catch {
    return false;
  }
}