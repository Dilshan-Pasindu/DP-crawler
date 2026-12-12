import type { DashboardAuthConfig } from "@shared/types";
import { SelectField } from "@/components/ui/Select";

export function AuthenticationFields({ value = { mode: "none" }, onChange }: {
  value?: DashboardAuthConfig;
  onChange: (value: DashboardAuthConfig) => void;
}) {
  const fields: Array<{ key: Exclude<keyof DashboardAuthConfig, "mode">; label: string; placeholder: string }> = value.mode === "replay"
    ? [{ key: "storageStatePath", label: "Saved authentication state path", placeholder: "auth/test-account.storage.json" },
       { key: "sessionStoragePath", label: "Session storage path (optional)", placeholder: "auth/test-account.session.json" }]
    : value.mode === "api-token" ? [{ key: "tokenEnvVar", label: "Token environment variable name", placeholder: "TEST_APP_TOKEN" }] : [];
  if (value.mode !== "none") fields.push({ key: "expectedAuthenticatedSelector", label: "Authenticated UI selector (optional)", placeholder: "[data-testid=account-menu]" });
  return <fieldset className="space-y-3">
    <legend className="text-sm font-semibold text-text-primary">Authentication</legend>
    <SelectField id="authentication-mode" label="Authentication mode" value={value.mode}
      onValueChange={mode => onChange({ mode: mode as DashboardAuthConfig["mode"] })}
      options={[{ value: "none", label: "Fresh session / human input" }, { value: "replay", label: "Replay saved authentication" }, { value: "api-token", label: "API token from environment" }]} />
    <p className="text-xs text-text-secondary">Human login prompts appear in Input Center. Saved paths and environment variables are resolved on the API host. Never enter credentials or token values here.</p>
    {fields.map(field => <label key={field.key} className="block space-y-1 text-xs text-text-secondary">{field.label}
      <input aria-label={field.label} value={value[field.key] ?? ""} placeholder={field.placeholder}
        className="w-full rounded-control border border-border bg-sunken px-3 py-2 font-mono text-sm text-text-primary"
        onChange={event => onChange({ ...value, [field.key]: event.target.value || undefined })} />
    </label>)}
  </fieldset>;
}
