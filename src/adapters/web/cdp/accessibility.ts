/**
 * CDP Accessibility Implementation
 */

import type { Accessibility, AccessibilityTree, ElementHandle } from "./types.js";
import { CDPPage } from "./page.js";
import { CDPSession } from "./connection.js";

export class CDPAccessibility implements Accessibility {
  constructor(private readonly page: CDPPage) {}

  async snapshot(options?: { root?: ElementHandle; interestingOnly?: boolean }): Promise<AccessibilityTree> {
    let rootNodeId: number | undefined;

    if (options?.root) {
      // Get backend node ID from element handle
      const elementHandle = options.root as any;
      if (elementHandle.backendNodeId) {
        rootNodeId = elementHandle.backendNodeId;
      }
    }

    const result = await this.page.getSession().send("Accessibility.getFullAXTree", {
      rootNodeId,
    });

    return this.convertAXTree((result.result?.nodes as any[]) || []);
  }

  private convertAXTree(nodes: any[]): AccessibilityTree {
    const convertNode = (node: any): AccessibilityTree => {
      const tree: AccessibilityTree = {};

      if (node.role) {
        tree.role = { value: node.role.value };
      }

      if (node.name) {
        tree.name = { value: node.name.value };
      }

      if (node.description) {
        tree.description = node.description.value;
      }

      if (node.value) {
        tree.value = { value: node.value.value };
      }

      if (node.properties) {
        tree.properties = node.properties.map((p: any) => ({
          name: p.name,
          value: { value: p.value?.value },
        }));
      }

      if (node.childIds) {
        tree.childIds = node.childIds;
      }

      if (node.parentId) {
        tree.parentId = node.parentId;
      }

      if (node.backendDOMNodeId) {
        (tree as any).backendDOMNodeId = node.backendDOMNodeId;
      }

      return tree;
    };

    return nodes.map(convertNode)[0] || {};
  }
}