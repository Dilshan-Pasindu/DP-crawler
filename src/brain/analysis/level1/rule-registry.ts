/**
 * Rule Registry
 * Manages registration and retrieval of analysis rules
 */

import type { AnalysisRule, RuleRegistry, FindingCategory } from "./types.js";

export class DefaultRuleRegistry implements RuleRegistry {
  private readonly rules = new Map<string, AnalysisRule>();

  register(rule: AnalysisRule): void {
    const existing = this.rules.get(rule.id);
    if (existing) {
      if (existing === rule || existing.version === rule.version) {
        return;
      }
      console.warn(`[RuleRegistry] Rule ${rule.id} already registered, overwriting`);
    }
    this.rules.set(rule.id, rule);
  }

  unregister(ruleId: string): void {
    this.rules.delete(ruleId);
  }

  get(ruleId: string): AnalysisRule | undefined {
    return this.rules.get(ruleId);
  }

  getAll(): readonly AnalysisRule[] {
    return Array.from(this.rules.values());
  }

  getByCategory(category: FindingCategory): readonly AnalysisRule[] {
    return Array.from(this.rules.values()).filter((r) => r.category === category);
  }

  /**
   * Get rules sorted by priority (can be extended with priority field)
   */
  getSorted(): AnalysisRule[] {
    return [...this.getAll()].sort((a, b) => a.id.localeCompare(b.id));
  }
}

/**
 * Singleton registry instance
 */
let globalRegistry: DefaultRuleRegistry | null = null;

export function getRuleRegistry(): DefaultRuleRegistry {
  if (!globalRegistry) {
    globalRegistry = new DefaultRuleRegistry();
  }
  return globalRegistry;
}

export function resetRuleRegistry(): void {
  globalRegistry = null;
}