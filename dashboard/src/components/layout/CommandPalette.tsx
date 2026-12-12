import { useEffect, useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Command } from "cmdk";
import { FileText, FolderKanban, Moon, Play, Search, ShieldAlert, Sun, Terminal, History, Clock } from "lucide-react";
import { dashboardApi } from "@/services/api/client";
import { useUiStore } from "@/stores/ui-store";
import { cn } from "@/utils/cn";

function fuzzyMatch(query: string, text: string): boolean {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let qi = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) qi++;
  }
  return qi === q.length;
}

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const recentItems = useUiStore((s) => s.recentItems);
  const navigate = useNavigate();

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{
    projects: Array<{ id: string; name: string }>;
    crawls: Array<{ id: string; projectName: string; state: string }>;
    findings: Array<{ id: string; title: string; sessionId: string }>;
    reports: Array<{ id: string; title: string }>;
  }>({ projects: [], crawls: [], findings: [], reports: [] });

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults({ projects: [], crawls: [], findings: [], reports: [] });
      return;
    }
    const timer = setTimeout(() => {
      void dashboardApi
        .search(query)
        .then(setResults)
        .catch(() => {});
    }, 150);
    return () => clearTimeout(timer);
  }, [open, query]);

  const filteredRecent = useMemo(() => {
    if (!query.trim()) return recentItems.slice(0, 5);
    return recentItems
      .filter((r) => fuzzyMatch(query, r.title) || fuzzyMatch(query, r.subtitle))
      .slice(0, 5);
  }, [query, recentItems]);

  if (!open) return null;

  const go = (path: string) => {
    setOpen(false);
    setQuery("");
    navigate(path);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--overlay)] pt-20 backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-dialog border border-border bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="Global command palette" shouldFilter={!query.trim()}>
          <div className="flex items-center border-b border-border-subtle px-3">
            <Search className="mr-2 h-4 w-4 text-text-muted" aria-hidden="true" />
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="Search projects, crawls, findings, or jump to a screen..."
              className="h-11 w-full bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
            />
            <kbd className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-text-muted">ESC</kbd>
          </div>
          <Command.List className="max-h-80 overflow-y-auto p-2 text-xs">
            <Command.Empty className="py-6 text-center text-text-muted">No matching items.</Command.Empty>

            {filteredRecent.length > 0 ? (
              <Command.Group heading="Recent" className="px-2 py-1 text-[11px] font-semibold text-text-muted">
                {filteredRecent.map((r) => (
                  <Command.Item
                    key={r.id}
                    onSelect={() => go(r.href)}
                    className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-text-primary aria-selected:bg-surface-raised"
                  >
                    <Clock className="h-3.5 w-3.5 text-text-muted" />
                    <span className="truncate">{r.title}</span>
                    <span className="ml-auto text-[10px] text-text-muted">{r.subtitle}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading="Quick Actions" className="px-2 py-1 text-[11px] font-semibold text-text-muted">
              <Command.Item
                onSelect={() => go("/crawls/new")}
                className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-2 text-text-primary aria-selected:bg-surface-raised"
              >
                <Play className="h-3.5 w-3.5 text-accent" />
                <span>New Crawl</span>
              </Command.Item>
              <Command.Item
                onSelect={() => {
                  setTheme(theme === "dark" ? "light" : "dark");
                  setOpen(false);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-2 text-text-primary aria-selected:bg-surface-raised"
              >
                {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span>Toggle Theme ({theme === "dark" ? "Switch to Light" : "Switch to Dark"})</span>
              </Command.Item>
            </Command.Group>

            <Command.Group heading="Navigation" className="px-2 py-1 text-[11px] font-semibold text-text-muted">
              {[
                ["Overview", "/"],
                ["Projects", "/projects"],
                ["Crawl History", "/crawls"],
                ["Evidence Explorer", "/evidence"],
                ["Findings", "/findings"],
                ["Network Inspector", "/network"],
                ["Reports", "/reports"],
                ["Baselines & Comparison", "/baselines"],
                ["Settings", "/settings"],
              ].map(([label, path]) => (
                <Command.Item
                  key={path}
                  onSelect={() => go(path)}
                  className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-text-secondary aria-selected:bg-surface-raised aria-selected:text-text-primary"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>Go to {label}</span>
                </Command.Item>
              ))}
            </Command.Group>

            {results.projects.length > 0 ? (
              <Command.Group heading="Projects" className="px-2 py-1 text-[11px] font-semibold text-text-muted">
                {results.projects.map((p) => (
                  <Command.Item
                    key={p.id}
                    onSelect={() => go(`/projects/${p.id}`)}
                    className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-text-primary aria-selected:bg-surface-raised"
                  >
                    <FolderKanban className="h-3.5 w-3.5 text-accent" />
                    <span>{p.name}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {results.crawls.length > 0 ? (
              <Command.Group heading="Crawls" className="px-2 py-1 text-[11px] font-semibold text-text-muted">
                {results.crawls.map((c) => (
                  <Command.Item
                    key={c.id}
                    onSelect={() => go(`/crawls/${c.id}`)}
                    className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-text-primary aria-selected:bg-surface-raised"
                  >
                    <Play className="h-3.5 w-3.5 text-status-info-fg" />
                    <span>{c.projectName}</span>
                    <span className="ml-auto font-mono text-[11px] text-text-muted">{c.id}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {results.findings.length > 0 ? (
              <Command.Group heading="Findings" className="px-2 py-1 text-[11px] font-semibold text-text-muted">
                {results.findings.map((f) => (
                  <Command.Item
                    key={f.id}
                    onSelect={() => go(`/findings?detailKind=finding&detailId=${encodeURIComponent(f.id)}`)}
                    className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-text-primary aria-selected:bg-surface-raised"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 text-status-danger-fg" />
                    <span className="truncate">{f.title}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            {results.reports.length > 0 ? (
              <Command.Group heading="Reports" className="px-2 py-1 text-[11px] font-semibold text-text-muted">
                {results.reports.map((r) => (
                  <Command.Item
                    key={r.id}
                    onSelect={() => go("/reports")}
                    className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-text-primary aria-selected:bg-surface-raised"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>{r.title}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
