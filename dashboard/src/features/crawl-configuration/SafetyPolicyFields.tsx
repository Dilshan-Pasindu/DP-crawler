import type { CrawlPresetConfig } from "@shared/types";
import { SelectField } from "@/components/ui/Select";
import { Button } from "@/components/ui/Button";

type Safety = CrawlPresetConfig["safety"];
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"].map(value => ({ value, label: value }));
const inputClass = "w-full rounded-control border border-border bg-sunken px-3 py-2 font-mono text-sm text-text-primary";

export function SafetyPolicyFields({ value, onChange }: { value: Safety; onChange: (value: Safety) => void }) {
  const rules = value.allowHttpMutations ?? [];
  const update = (index: number, patch: Partial<(typeof rules)[number]>) =>
    onChange({ ...value, allowHttpMutations: rules.map((rule, i) => i === index ? { ...rule, ...patch } : rule) });
  return <fieldset className="space-y-3">
    <legend className="text-sm font-semibold text-text-primary">Login and HTTP request permissions</legend>
    <p className="text-xs text-text-secondary">Entering credentials approves the requested controls. The login request also needs an exact method/path exception and a verified test environment. Origin restrictions and denied endpoints always apply.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <SelectField id="environment-verification" label="Environment verification" value={value.verificationLevel ?? "NONE"}
        onValueChange={level => onChange({ ...value, verificationLevel: level as Safety["verificationLevel"] })}
        hint="Choose MEDIUM or HIGH only after confirming backend isolation and test accounts. This records your assessment; it does not verify the backend automatically."
        options={[{ value: "NONE", label: "None — not verified" }, { value: "LOW", label: "Low — insufficient evidence" }, { value: "MEDIUM", label: "Medium — isolated test environment" }, { value: "HIGH", label: "High — independently verified isolation" }]} />
      <SelectField id="http-mutation-policy" label="HTTP mutation policy" value={value.httpMutationPolicy}
        onValueChange={policy => onChange({ ...value, httpMutationPolicy: policy as Safety["httpMutationPolicy"] })}
        options={[{ value: "block", label: "Block mutations (default)" }, { value: "read-only-get", label: "Read-only requests" }, { value: "allow", label: "Permit listed exceptions only" }]} />
    </div>
    {rules.map((rule, index) => <div key={index} className="grid items-end gap-2 rounded-control border border-border-subtle p-3 sm:grid-cols-[7rem_1fr]">
      <SelectField id={`exception-method-${index}`} label={`Exception ${index + 1} method`} value={rule.method} options={methods} onValueChange={method => update(index, { method })} />
      <label className="space-y-1 text-xs text-text-secondary">Exact endpoint path
        <input aria-label={`Exception ${index + 1} path`} className={inputClass} value={rule.endpoint} placeholder="/api/auth/login" onChange={event => update(index, { endpoint: event.target.value })} />
      </label>
      <label className="space-y-1 text-xs text-text-secondary sm:col-span-2">Authorization reason
        <input aria-label={`Exception ${index + 1} reason`} className={inputClass} value={rule.reason} placeholder="Describe why this test request is authorized" onChange={event => update(index, { reason: event.target.value })} />
      </label>
      <Button type="button" variant="ghost" onClick={() => onChange({ ...value, allowHttpMutations: rules.filter((_, i) => i !== index) })}>Remove exception {index + 1}</Button>
    </div>)}
    <Button type="button" variant="secondary" onClick={() => onChange({ ...value, allowHttpMutations: [...rules, { method: "POST", endpoint: "", reason: "" }] })}>Add endpoint exception</Button>
    {value.httpMutationPolicy === "allow" && !["MEDIUM", "HIGH"].includes(value.verificationLevel ?? "NONE")
      ? <p role="status" className="text-xs text-status-warning-fg">Mutations remain blocked until the environment is verified.</p> : null}
  </fieldset>;
}
