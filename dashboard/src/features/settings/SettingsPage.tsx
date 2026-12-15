import { PageHeader } from "@/components/common/PageHeader";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Copy, Plus, Trash2, Edit2, Bell, BellOff, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/utils/cn";
import { CapabilityBadge, PlatformChip } from "@/components/common/Badges";
import { ErrorState, SkeletonCard } from "@/components/common/States";
import { dashboardApi } from "@/services/api/client";
import { useUiStore, type DensityMode, type ThemeMode } from "@/stores/ui-store";
import { formatDurationMs } from "@/utils/format";
import type { CrawlProfile, WebhookConfig } from "@/stores/ui-store";

export function SettingsPage() {
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const density = useUiStore((s) => s.density);
  const setDensity = useUiStore((s) => s.setDensity);

  const profiles = useUiStore((s) => s.profiles);
  const webhooks = useUiStore((s) => s.webhooks);
  const addProfile = useUiStore((s) => s.addProfile);
  const updateProfile = useUiStore((s) => s.updateProfile);
  const deleteProfile = useUiStore((s) => s.deleteProfile);
  const addWebhook = useUiStore((s) => s.addWebhook);
  const updateWebhook = useUiStore((s) => s.updateWebhook);
  const deleteWebhook = useUiStore((s) => s.deleteWebhook);

  const capsQ = useQuery({ queryKey: ["capabilities"], queryFn: dashboardApi.getCapabilities });
  const sysQ = useQuery({ queryKey: ["system-status"], queryFn: dashboardApi.getSystemStatus });

  // Profile modal state
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<CrawlProfile | null>(null);
  const [profileForm, setProfileForm] = useState({ name: "", adapter: "playwright" as "playwright" | "electron" | "tauri", config: "{}" });

  // Webhook modal state
  const [webhookModalOpen, setWebhookModalOpen] = useState(false);
  const [editingWebhook, setEditingWebhook] = useState<WebhookConfig | null>(null);
  const [webhookForm, setWebhookForm] = useState({ name: "", url: "", events: "", secret: "", enabled: true });

  if (capsQ.isLoading || sysQ.isLoading) return <SkeletonCard lines={5} />;
  if (capsQ.isError || sysQ.isError) return <ErrorState message="Failed to load system settings or capabilities." />;

  const adapters = capsQ.data?.adapters ?? [];
  const sys = sysQ.data;

  const copyDiagnostics = async () => {
    const payload = JSON.stringify({ system: sys, adapters }, null, 2);
    await navigator.clipboard.writeText(payload).catch(() => {});
    toast.success("Diagnostics copied to clipboard");
  };

  // Profile handlers
  const openProfileModal = (profile?: CrawlProfile) => {
    if (profile) {
      setEditingProfile(profile);
      setProfileForm({ name: profile.name, adapter: profile.adapter, config: JSON.stringify(profile.config, null, 2) });
    } else {
      setEditingProfile(null);
      setProfileForm({ name: "", adapter: "playwright", config: "{}" });
    }
    setProfileModalOpen(true);
  };

  const handleProfileSubmit = () => {
    try {
      const config = JSON.parse(profileForm.config);
      if (editingProfile) {
        updateProfile(editingProfile.id, { name: profileForm.name, adapter: profileForm.adapter, config });
      } else {
        addProfile({ name: profileForm.name, adapter: profileForm.adapter, config });
      }
      toast.success(editingProfile ? "Profile updated" : "Profile created");
      setProfileModalOpen(false);
    } catch {
      toast.error("Invalid JSON in config");
    }
  };

  const handleProfileDelete = (id: string) => {
    if (confirm("Delete this profile?")) {
      deleteProfile(id);
      toast.success("Profile deleted");
    }
  };

  // Webhook handlers
  const openWebhookModal = (webhook?: WebhookConfig) => {
    if (webhook) {
      setEditingWebhook(webhook);
      setWebhookForm({
        name: webhook.name,
        url: webhook.url,
        events: webhook.events.join(","),
        secret: webhook.secret ?? "",
        enabled: webhook.enabled,
      });
    } else {
      setEditingWebhook(null);
      setWebhookForm({ name: "", url: "", events: "", secret: "", enabled: true });
    }
    setWebhookModalOpen(true);
  };

  const handleWebhookSubmit = () => {
    const events = webhookForm.events.split(",").map((e) => e.trim()).filter(Boolean);
    if (editingWebhook) {
      updateWebhook(editingWebhook.id, { name: webhookForm.name, url: webhookForm.url, events, secret: webhookForm.secret || undefined, enabled: webhookForm.enabled });
    } else {
      addWebhook({ name: webhookForm.name, url: webhookForm.url, events, secret: webhookForm.secret || undefined, enabled: webhookForm.enabled });
    }
    toast.success(editingWebhook ? "Webhook updated" : "Webhook created");
    setWebhookModalOpen(false);
  };

  const handleWebhookDelete = (id: string) => {
    if (confirm("Delete this webhook?")) {
      deleteWebhook(id);
      toast.success("Webhook deleted");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={<> Settings & Capabilities </>} description={<> Configure appearance, density, and inspect the verified adapter capability matrix. </>} />
      <img src="/brand/banner.svg" alt="DP Crawler — safety-first UI exploration and evidence-backed diagnostics" width={1200} height={320} className="h-auto w-full max-w-4xl rounded-card" />

      {/* Appearance & Density */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-card border border-border-subtle bg-surface p-4 text-xs">
          <div className="font-semibold text-text-primary">Theme</div>
          <p className="mt-0.5 text-text-secondary">Dark mode is default; Light and System follow WCAG AA tokens.</p>
          <div className="mt-3 flex gap-2">
            {(["dark", "light", "system"] as ThemeMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setTheme(mode)}
                className={`rounded-control border px-3 py-1.5 capitalize ${
                  theme === mode
                    ? "border-accent bg-surface-raised font-semibold text-text-primary"
                    : "border-border-subtle bg-sunken text-text-secondary"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-card border border-border-subtle bg-surface p-4 text-xs">
          <div className="font-semibold text-text-primary">Table & Log Density</div>
          <p className="mt-0.5 text-text-secondary">Switch between Comfortable (40px) and Compact (30px) rows.</p>
          <div className="mt-3 flex gap-2">
            {(["comfortable", "compact"] as DensityMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setDensity(mode)}
                className={`rounded-control border px-3 py-1.5 capitalize ${
                  density === mode
                    ? "border-accent bg-surface-raised font-semibold text-text-primary"
                    : "border-border-subtle bg-sunken text-text-secondary"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Adapter Capability Matrix */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-text-primary">Adapter Capability Matrix</h2>
        <div tabIndex={0} role="region" aria-label="Scrollable settings table" className="overflow-x-auto rounded-card border border-border-subtle bg-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-border-subtle bg-surface-raised text-[11px] uppercase text-text-muted">
              <tr>
                <th className="p-3">Adapter</th>
                <th className="p-3">Host Ready</th>
                <th className="p-3">Navigation</th>
                <th className="p-3">DOM</th>
                <th className="p-3">Screenshots</th>
                <th className="p-3">Network</th>
                <th className="p-3">Level 1</th>
                <th className="p-3">Level 2</th>
                <th className="p-3">Pause/Resume</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {adapters.map((a) => (
                <tr key={a.adapter}>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <PlatformChip platform={a.platform} />
                      <span className="font-mono text-[11px] text-text-muted">{a.adapter}</span>
                    </div>
                  </td>
                  <td className="p-3">
                    <CapabilityBadge
                      state={a.availableOnHost ? "supported" : "not_verified"}
                      reason={a.availabilityDetails.join(" ")}
                    />
                  </td>
                  <td className="p-3"><CapabilityBadge state={a.capabilities.navigation.state} reason={a.capabilities.navigation.reason} /></td>
                  <td className="p-3"><CapabilityBadge state={a.capabilities.domInspection.state} reason={a.capabilities.domInspection.reason} /></td>
                  <td className="p-3"><CapabilityBadge state={a.capabilities.screenshots.state} reason={a.capabilities.screenshots.reason} /></td>
                  <td className="p-3"><CapabilityBadge state={a.capabilities.networkMonitoring.state} reason={a.capabilities.networkMonitoring.reason} /></td>
                  <td className="p-3"><CapabilityBadge state={a.capabilities.level1Analysis.state} reason={a.capabilities.level1Analysis.reason} /></td>
                  <td className="p-3"><CapabilityBadge state={a.capabilities.level2Analysis.state} reason={a.capabilities.level2Analysis.reason} /></td>
                  <td className="p-3"><CapabilityBadge state={a.capabilities.pauseResume.state} reason={a.capabilities.pauseResume.reason} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* System Diagnostics */}
      {sys ? (
        <div className="rounded-card border border-border-subtle bg-surface p-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-text-primary">System Diagnostics</h2>
            <button
              type="button"
              onClick={copyDiagnostics}
              className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-2.5 py-1"
            >
              <Copy className="h-3 w-3" />
              Copy Diagnostics
            </button>
          </div>
          <dl className="mt-3 grid gap-3 sm:grid-cols-4">
            <div>
              <dt className="text-text-muted">Tool Version</dt>
              <dd className="font-mono text-text-primary">{sys.version}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Node Runtime</dt>
              <dd className="font-mono text-text-primary">{sys.nodeVersion}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Host OS / Arch</dt>
              <dd className="font-mono text-text-primary">{sys.platform} ({sys.arch})</dd>
            </div>
            <div>
              <dt className="text-text-muted">Backend Uptime</dt>
              <dd data-testid="backend-uptime" className="tabular-nums text-text-primary">{formatDurationMs(sys.uptimeMs)}</dd>
            </div>
          </dl>
        </div>
      ) : null}

      {/* Crawl Profiles */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-text-primary">Crawl Profiles ({profiles.length})</h2>
          <button
            type="button"
            onClick={() => openProfileModal()}
            className="inline-flex items-center gap-1 rounded-control bg-accent px-2.5 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            New Profile
          </button>
        </div>
        {profiles.length === 0 ? (
          <div className="rounded-card border border-dashed border-border-subtle bg-surface p-6 text-center text-xs text-text-muted">
            No crawl profiles saved. Create a profile to reuse adapter configurations across projects.
          </div>
        ) : (
          <div tabIndex={0} role="region" aria-label="Scrollable settings table" className="overflow-x-auto rounded-card border border-border-subtle bg-surface">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-border-subtle bg-surface-raised text-[11px] uppercase text-text-muted">
                <tr>
                  <th className="p-3">Name</th>
                  <th className="p-3">Adapter</th>
                  <th className="p-3">Config</th>
                  <th className="p-3">Created</th>
                  <th className="p-3">Updated</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {profiles.map((p) => (
                  <tr key={p.id}>
                    <td className="p-3 font-medium text-text-primary">{p.name}</td>
                    <td className="p-3">
                      <span className="inline-flex items-center gap-1 rounded-control border border-border bg-surface-raised px-2 py-0.5 text-[11px] font-mono capitalize">
                        {p.adapter}
                      </span>
                    </td>
                    <td className="p-3 font-mono text-[10px] text-text-secondary max-w-xs truncate">
                      {JSON.stringify(p.config).slice(0, 60)}...
                    </td>
                    <td className="p-3 text-text-muted">{new Date(p.createdAt).toLocaleString()}</td>
                    <td className="p-3 text-text-muted">{new Date(p.updatedAt).toLocaleString()}</td>
                    <td className="p-3">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openProfileModal(p)}
                          className="rounded p-1 text-text-muted hover:text-text-primary"
                          aria-label="Edit profile"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleProfileDelete(p.id)}
                          className="rounded p-1 text-text-muted hover:text-status-danger-fg"
                          aria-label="Delete profile"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Webhooks */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-text-primary">Webhooks ({webhooks.length})</h2>
          <button
            type="button"
            onClick={() => openWebhookModal()}
            className="inline-flex items-center gap-1 rounded-control bg-accent px-2.5 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            New Webhook
          </button>
        </div>
        {webhooks.length === 0 ? (
          <div className="rounded-card border border-dashed border-border-subtle bg-surface p-6 text-center text-xs text-text-muted">
            No webhooks configured. Add a webhook to receive real-time events (crawl.completed, finding.created, etc.).
          </div>
        ) : (
          <div tabIndex={0} role="region" aria-label="Scrollable settings table" className="overflow-x-auto rounded-card border border-border-subtle bg-surface">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-border-subtle bg-surface-raised text-[11px] uppercase text-text-muted">
                <tr>
                  <th className="p-3">Name</th>
                  <th className="p-3">URL</th>
                  <th className="p-3">Events</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Created</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {webhooks.map((w) => (
                  <tr key={w.id}>
                    <td className="p-3 font-medium text-text-primary">{w.name}</td>
                    <td className="p-3 font-mono text-[10px] text-text-secondary truncate max-w-xs">{w.url}</td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-1">
                        {w.events.map((e) => (
                          <span key={e} className="rounded border border-border bg-surface-raised px-1.5 py-0.5 text-[10px] text-text-secondary">
                            {e}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="p-3">
                      <span className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]", w.enabled ? "bg-status-success-bg text-status-success-fg" : "bg-status-neutral-bg text-status-neutral-fg")}>
                        {w.enabled ? (
                          <>
                            <Bell className="h-3 w-3" />
                            Enabled
                          </>
                        ) : (
                          <>
                            <BellOff className="h-3 w-3" />
                            Disabled
                          </>
                        )}
                      </span>
                    </td>
                    <td className="p-3 text-text-muted">{new Date(w.createdAt).toLocaleString()}</td>
                    <td className="p-3">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openWebhookModal(w)}
                          className="rounded p-1 text-text-muted hover:text-text-primary"
                          aria-label="Edit webhook"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleWebhookDelete(w.id)}
                          className="rounded p-1 text-text-muted hover:text-status-danger-fg"
                          aria-label="Delete webhook"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Profile Modal */}
      <Dialog.Root open={profileModalOpen} onOpenChange={setProfileModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-surface p-6 shadow-2xl max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold text-text-primary">{editingProfile ? "Edit Profile" : "New Profile"}</Dialog.Title>
              <Dialog.Close className="rounded p-1 text-text-muted">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-text-secondary">Name</label>
                <input
                  value={profileForm.name}
                  onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  placeholder="My Playwright Profile"
                />
              </div>
              <div>
                <label className="block font-medium text-text-secondary">Adapter</label>
                <select
                  value={profileForm.adapter}
                  onChange={(e) => setProfileForm({ ...profileForm, adapter: e.target.value as any })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                >
                  <option value="playwright">Playwright (Web)</option>
                  <option value="electron">Electron</option>
                  <option value="tauri">Tauri</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-text-secondary">Config (JSON)</label>
                <textarea
                  value={profileForm.config}
                  onChange={(e) => setProfileForm({ ...profileForm, config: e.target.value })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary font-mono text-[11px] min-h-[120px]"
                  placeholder='{"headless": true, "timeout": 30000}'
                />
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <Dialog.Close className="rounded-control border border-border px-3 py-1.5 text-text-secondary">
                  Cancel
                </Dialog.Close>
                <button
                  type="button"
                  onClick={handleProfileSubmit}
                  className="rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
                >
                  {editingProfile ? "Save Changes" : "Create Profile"}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Webhook Modal */}
      <Dialog.Root open={webhookModalOpen} onOpenChange={setWebhookModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold text-text-primary">{editingWebhook ? "Edit Webhook" : "New Webhook"}</Dialog.Title>
              <Dialog.Close className="rounded p-1 text-text-muted">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-text-secondary">Name</label>
                <input
                  value={webhookForm.name}
                  onChange={(e) => setWebhookForm({ ...webhookForm, name: e.target.value })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  placeholder="Slack Notifications"
                />
              </div>
              <div>
                <label className="block font-medium text-text-secondary">URL</label>
                <input
                  value={webhookForm.url}
                  onChange={(e) => setWebhookForm({ ...webhookForm, url: e.target.value })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  placeholder="https://hooks.slack.com/services/..."
                />
              </div>
              <div>
                <label className="block font-medium text-text-secondary">Events (comma-separated)</label>
                <input
                  value={webhookForm.events}
                  onChange={(e) => setWebhookForm({ ...webhookForm, events: e.target.value })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  placeholder="crawl.completed, crawl.failed, finding.created, finding.triaged"
                />
                <p className="mt-1 text-[11px] text-text-muted">Available: crawl.queued, crawl.starting, crawl.running, crawl.completed, crawl.cancelled, crawl.failed, finding.created, finding.triaged, baseline.created, comparison.completed</p>
              </div>
              <div>
                <label className="block font-medium text-text-secondary">Secret (optional, for HMAC verification)</label>
                <input
                  type="password"
                  value={webhookForm.secret}
                  onChange={(e) => setWebhookForm({ ...webhookForm, secret: e.target.value })}
                  className="mt-1 w-full rounded-control border border-border bg-sunken px-3 py-1.5 text-text-primary"
                  placeholder="Leave empty for no signature"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="webhook-enabled"
                  checked={webhookForm.enabled}
                  onChange={(e) => setWebhookForm({ ...webhookForm, enabled: e.target.checked })}
                  className="rounded border-border"
                />
                <label htmlFor="webhook-enabled" className="text-text-secondary cursor-pointer">
                  Enabled
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <Dialog.Close className="rounded-control border border-border px-3 py-1.5 text-text-secondary">
                  Cancel
                </Dialog.Close>
                <button
                  type="button"
                  onClick={handleWebhookSubmit}
                  className="rounded-control bg-accent px-3 py-1.5 font-semibold text-[var(--on-accent)] hover:bg-accent-hover"
                >
                  {editingWebhook ? "Save Changes" : "Create Webhook"}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
