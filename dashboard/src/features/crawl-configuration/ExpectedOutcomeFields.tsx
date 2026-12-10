import type { CrawlPresetConfig } from "@shared/types";

type Criterion = NonNullable<CrawlPresetConfig["successCriteria"]>[number];

export function ExpectedOutcomeFields({
  value,
  onChange,
}: {
  value?: readonly Criterion[];
  onChange: (next: readonly Criterion[]) => void;
}) {
  const criteria = value ?? [];
  const update = (index: number, patch: Partial<Criterion>) => {
    onChange(criteria.map((criterion, i) => i === index ? { ...criterion, ...patch } : criterion));
  };
  const inputClass = "w-full rounded-control border border-border bg-surface-raised px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <section className="space-y-3 rounded-card border border-border-subtle bg-surface p-4">
      <div>
        <h3 className="text-sm font-semibold text-text-primary">Expected workflow results</h3>
        <p className="mt-1 text-xs text-text-secondary">
          Copy an action key from a previous report. A UI reaction alone counts as an interaction pass;
          these checks verify the expected page, visible element, or control state after that action.
        </p>
      </div>
      {criteria.map((criterion, index) => (
        <div key={index} className="grid gap-3 rounded-control border border-border-subtle p-3 md:grid-cols-3">
          <label className="space-y-1 text-xs text-text-secondary">
            <span>Action key</span>
            <input
              className={inputClass}
              value={criterion.actionKey}
              onChange={(event) => update(index, { actionKey: event.target.value })}
              placeholder="el_..."
            />
          </label>
          <label className="space-y-1 text-xs text-text-secondary">
            <span>Expected URL path</span>
            <input
              className={inputClass}
              value={criterion.expectedPath ?? ""}
              onChange={(event) => update(index, { expectedPath: event.target.value || undefined })}
              placeholder="/dashboard"
            />
          </label>
          <label className="space-y-1 text-xs text-text-secondary">
            <span>Visible data-testid</span>
            <input
              className={inputClass}
              value={criterion.expectedVisibleTestId ?? ""}
              onChange={(event) => update(index, { expectedVisibleTestId: event.target.value || undefined })}
              placeholder="dashboard-home"
            />
          </label>
          <label className="space-y-1 text-xs text-text-secondary">
            <span>State data-testid</span>
            <input
              className={inputClass}
              value={criterion.expectedState?.testId ?? ""}
              onChange={(event) => update(index, { expectedState: event.target.value
                ? { testId: event.target.value, marker: criterion.expectedState?.marker ?? "selected:true" }
                : undefined })}
              placeholder="details-tab"
            />
          </label>
          <label className="space-y-1 text-xs text-text-secondary">
            <span>Expected control state</span>
            <select
              className={inputClass}
              disabled={!criterion.expectedState}
              value={criterion.expectedState?.marker ?? "selected:true"}
              onChange={(event) => update(index, { expectedState: criterion.expectedState
                ? { ...criterion.expectedState, marker: event.target.value as NonNullable<Criterion["expectedState"]>["marker"] }
                : undefined })}
            >
              {["selected:true", "selected:false", "expanded:true", "expanded:false",
                "checked:true", "checked:false", "pressed:true", "pressed:false"].map((marker) =>
                <option key={marker} value={marker}>{marker.replace(":", " = ")}</option>)}
            </select>
          </label>
          <button
            type="button"
            className="justify-self-start rounded-control px-2 py-1 text-xs text-text-secondary hover:bg-sunken hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onClick={() => onChange(criteria.filter((_, i) => i !== index))}
          >
            Remove check {index + 1}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="rounded-control border border-border bg-surface-raised px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={() => onChange([...criteria, { actionKey: "" }])}
      >
        Add expected result
      </button>
    </section>
  );
}
