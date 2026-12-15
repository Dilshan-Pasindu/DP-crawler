import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { BrandMark } from "@/components/common/BrandMark";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderKanban,
  GitCompare,
  History,
  Image,
  LayoutDashboard,
  Menu,
  Network,
  PlusCircle,
  Search,
  Settings,
  Server,
  ShieldAlert,
  User,
  ChevronsUpDown,
  X,
  Bell,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { dashboardApi } from "@/services/api/client";
import { useUiStore } from "@/stores/ui-store";
import { cn } from "@/utils/cn";
import { CommandPalette } from "./CommandPalette";
import { DetailsPanel } from "./DetailsPanel";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { NotificationCenter } from "./NotificationCenter";
import { ToastProvider } from "@/components/ui/Toast";
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { useLiveRegion } from "@/components/ui/LiveRegion";
import { InputRequestIndicator } from "@/components/ui/InputRequestIndicator";
import { InputCenter } from "@/components/layout/InputCenter";
import { toast } from "sonner";
import { useCrawlEvents } from "@/hooks/useCrawlEvents";
import { InputRequestModal, type InputRequest } from "@/components/ui/InputRequestModal";
import { StatusBadge } from "@/components/common/Badges";

const NAV_GROUPS = [
  {
    label: "Workspace",
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
      { to: "/projects", label: "Projects", icon: FolderKanban },
      { to: "/crawls", label: "Crawl History", icon: History, end: true },
      { to: "/crawls/new", label: "New Crawl", icon: PlusCircle },
    ],
  },
  {
    label: "Analysis",
    items: [
      { to: "/evidence", label: "Evidence Explorer", icon: Image },
      { to: "/findings", label: "Findings", icon: ShieldAlert },
      { to: "/network", label: "Network Inspector", icon: Network },
    ],
  },
  {
    label: "Manage",
    items: [
      { to: "/reports", label: "Reports", icon: FileText },
      { to: "/baselines", label: "Baselines", icon: GitCompare },
      { to: "/workers", label: "Workers", icon: Server },
      { to: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

export function AppShell() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setShortcutsOpen = useUiStore((s) => s.setShortcutsOpen);
  const closeDetails = useUiStore((s) => s.closeDetails);
  const setTheme = useUiStore((s) => s.setTheme);
  const setDensity = useUiStore((s) => s.setDensity);
  const theme = useUiStore((s) => s.theme);
  const density = useUiStore((s) => s.density);
  const addInputRequest = useUiStore((s) => s.addInputRequest);
  const updateInputRequest = useUiStore((s) => s.updateInputRequest);
  const removeInputRequest = useUiStore((s) => s.removeInputRequest);
  const inputRequests = useUiStore((s) => s.inputRequests);
  const activeInputRequestId = useUiStore((s) => s.activeInputRequestId);
  const setActiveInputRequestId = useUiStore((s) => s.setActiveInputRequestId);
  const { announceConnectionLost, announceConnectionRestored, announce } = useLiveRegion();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [prevHealthError, setPrevHealthError] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const mainContentRef = useRef<HTMLDivElement>(null);

  // Subscribe to WebSocket crawl events for input requests
  useCrawlEvents({
    onInputRequested: (event) => {
      const payload = event.payload as { request?: InputRequest };
      if (payload?.request) {
        addInputRequest(payload.request);
        announce(`Input requested: ${payload.request.prompt}`);
        if (payload.request.status === "pending") {
          setActiveInputRequestId(payload.request.requestId);
          toast.info(`Human input required: ${payload.request.prompt}`);
        }
      }
    },
    onInputResponded: (event) => {
      const payload = event.payload as { requestId?: string; values?: Record<string, string> };
      if (payload?.requestId) {
        updateInputRequest(payload.requestId, {
          status: "submitted",
          respondedAt: new Date().toISOString(),
          ...(payload.values ? { values: payload.values } : {}),
        });
      }
    },
    onInputSkipped: (event) => {
      const payload = event.payload as { requestId: string };
      if (payload?.requestId) {
        updateInputRequest(payload.requestId, {
          status: "skipped",
          respondedAt: new Date().toISOString(),
        });
      }
    },
    onInputTimeout: (event) => {
      const payload = event.payload as { requestId: string };
      if (payload?.requestId) {
        updateInputRequest(payload.requestId, {
          status: "timeout",
          respondedAt: new Date().toISOString(),
        });
      }
    },
  });

  const location = useLocation();
  const navigate = useNavigate();
  const gPressedRef = useRef(false);

  // Input Center state and handlers
  const [inputCenterOpen, setInputCenterOpen] = useState(false);
  const [inputCenterLoading, setInputCenterLoading] = useState(false);

  const handleInputSubmit = async (requestId: string, values: Record<string, string>) => {
    setInputCenterLoading(true);
    try {
      const request = inputRequests.find((r) => r.requestId === requestId);
      if (!request) throw new Error("Input request not found");
      await dashboardApi.respondInputRequest(request.sessionId, requestId, { values });
      updateInputRequest(requestId, { status: "submitted", respondedAt: new Date().toISOString() });
      setActiveInputRequestId(null);
      toast.success("Input submitted to crawler");
      announce(`Input submitted for request ${requestId}`);
    } catch (err) {
      console.error("Failed to submit input:", err);
      toast.error(err instanceof Error ? err.message : "Failed to submit input");
      announce("Failed to submit input");
      throw err;
    } finally {
      setInputCenterLoading(false);
    }
  };

  const handleInputSkip = async (requestId: string) => {
    setInputCenterLoading(true);
    try {
      const request = inputRequests.find((r) => r.requestId === requestId);
      if (!request) throw new Error("Input request not found");
      await dashboardApi.skipInputRequest(request.sessionId, requestId);
      updateInputRequest(requestId, { status: "skipped", respondedAt: new Date().toISOString() });
      setActiveInputRequestId(null);
      toast.info("Skipped input request");
      announce(`Input skipped for request ${requestId}`);
    } catch (err) {
      console.error("Failed to skip input:", err);
      toast.error(err instanceof Error ? err.message : "Failed to skip input");
      announce("Failed to skip input");
      throw err;
    } finally {
      setInputCenterLoading(false);
    }
  };

  const activePopupRequest =
    (activeInputRequestId
      ? inputRequests.find((r) => r.requestId === activeInputRequestId && r.status === "pending")
      : null) ?? null;

  const handleOpenInputCenter = () => {
    setInputCenterOpen(true);
  };

  const handleCloseInputCenter = () => {
    setInputCenterOpen(false);
  };

  const { data: health, isError: healthError } = useQuery({
    queryKey: ["health"],
    queryFn: dashboardApi.getHealth,
    refetchInterval: 10000,
  });

  // Announce connection status changes
  useEffect(() => {
    if (healthError && !prevHealthError) {
      announceConnectionLost();
    } else if (!healthError && prevHealthError) {
      announceConnectionRestored();
    }
    setPrevHealthError(healthError);
  }, [healthError, prevHealthError, announceConnectionLost, announceConnectionRestored]);

  const { data: crawlsData } = useQuery({
    queryKey: ["crawls-running"],
    queryFn: () => dashboardApi.listCrawls(),
    refetchInterval: 5000,
  });

  const runningCrawls = (crawlsData?.items ?? []).filter((c) =>
    ["queued", "starting", "running", "cancelling"].includes(c.state)
  );

  useEffect(() => {
    const mainContent = mainContentRef.current;
    if (!mainContent) return;
    const onScroll = () => {
      setHeaderScrolled(mainContent.scrollTop > 0);
    };
    mainContent.addEventListener("scroll", onScroll, { passive: true });
    return () => mainContent.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }

      if (e.key === "Escape") {
        closeDetails();
        setCommandPaletteOpen(false);
        setShortcutsOpen(false);
        return;
      }

      if (isInput) return;

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      if (e.key === "/") {
        const searchInput = document.querySelector<HTMLInputElement>("[data-page-search]");
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
        }
        return;
      }

      if (e.key.toLowerCase() === "g") {
        gPressedRef.current = true;
        setTimeout(() => {
          gPressedRef.current = false;
        }, 800);
        return;
      }

      if (gPressedRef.current) {
        gPressedRef.current = false;
        const routes: Record<string, string> = {
          o: "/",
          p: "/projects",
          c: "/crawls",
          e: "/evidence",
          f: "/findings",
          n: "/network",
          r: "/reports",
          b: "/baselines",
          s: "/settings",
        };
        const dest = routes[e.key.toLowerCase()];
        if (dest) {
          e.preventDefault();
          navigate(dest);
        }
      }

      // Direct shortcuts (not in g-chord)
      if (!isInput && !gPressedRef.current) {
        if (e.key.toLowerCase() === "t" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          setTheme(theme === "dark" ? "light" : "dark");
          return;
        }
        if (e.key.toLowerCase() === "d" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          setDensity(density === "comfortable" ? "compact" : "comfortable");
          return;
        }
        if (e.key.toLowerCase() === "i" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          handleOpenInputCenter();
          return;
        }
        if (e.key === "]") {
          // Next finding - handled by findings page
          return;
        }
        if (e.key === "[") {
          // Previous finding - handled by findings page
          return;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeDetails, navigate, setCommandPaletteOpen, setShortcutsOpen]);

  useEffect(() => {
    const routeNames: Record<string, string> = { "/": "Overview", "/projects": "Projects", "/crawls/new": "New Crawl", "/crawls": "Crawl History", "/evidence": "Evidence Explorer", "/findings": "Findings", "/network": "Network Inspector", "/reports": "Reports", "/baselines": "Baselines", "/settings": "Settings", "/workers": "Workers" };
    const name = routeNames[location.pathname] ?? (location.pathname.startsWith("/crawls/") ? "Live Monitor" : "Project Details");
    document.title = `${name} · DP Crawler`;
  }, [location.pathname]);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-canvas text-text-primary">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      {/* Sidebar */}
      <aside
        aria-label="Primary navigation"
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex flex-col border-r border-border-subtle bg-surface transition-all lg:static",
          collapsed ? "w-16" : "w-60",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        <div className={cn("flex h-14 items-center justify-between border-b border-border-subtle", collapsed ? "px-1" : "px-3")}>
          <Link to="/" aria-label="DP Crawler home" className="flex items-center gap-2 font-semibold text-text-primary">
            <BrandMark className={collapsed ? "h-6 w-6" : undefined} />
            {!collapsed ? <span className="text-sm tracking-tight">DP Crawler <span className="ml-1 rounded border border-border px-1 py-0.5 font-mono text-[10px] text-text-muted">V5</span></span> : null}
          </Link>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden rounded-control p-1 text-text-muted hover:bg-surface-raised hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface lg:inline-flex"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <div className="p-2.5">
          <Link
            to="/crawls/new"
            className={cn(
              "flex items-center justify-center gap-2 rounded-control bg-accent px-3 py-2 text-xs font-semibold text-[var(--on-accent)] hover:bg-accent-hover",
              collapsed ? "px-0" : ""
            )}
          >
            <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed ? <span>New Crawl</span> : null}
          </Link>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-1">
          {NAV_GROUPS.map((group, groupIdx) => (
            <div key={group.label}>
              {!collapsed && (
                <div className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted mt-2 first:mt-0">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5 mt-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      title={collapsed ? item.label : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          "relative flex items-center gap-2.5 rounded-control px-2.5 py-2 text-xs font-medium transition-colors",
                          isActive
                            ? "bg-accent-muted text-text-primary before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:h-6 before:w-0.5 before:bg-accent before:rounded-r-full"
                            : "text-text-secondary hover:bg-surface-raised/60 hover:text-text-primary"
                          )
                      }
                      aria-label={collapsed ? item.label : undefined}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!collapsed ? <span>{item.label}</span> : null}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}

          {runningCrawls.length > 0 && !collapsed ? (
            <div className="mt-4 border-t border-border-subtle pt-3">
              <div className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                Running now
              </div>
              <div className="mt-1 space-y-1">
                {runningCrawls.map((c) => (
                  <Link
                    key={c.id}
                    to={`/crawls/${c.id}`}
                    className="flex items-center gap-2 rounded-control px-2.5 py-1.5 text-xs text-text-primary hover:bg-surface-raised"
                  >
                    <span className="h-2 w-2 rounded-full bg-status-info-fg animate-pulse" aria-hidden="true" />
                    <span className="truncate">{c.projectName}</span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </nav>

        <div className="border-t border-border-subtle p-3">
          {!collapsed ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-[11px] text-text-muted">
                <span>v{health?.version ?? "0.1.0"}</span>
                <span className={cn("flex items-center gap-1", healthError ? "text-status-danger-fg" : "text-status-success-fg")}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", healthError ? "bg-status-danger-fg" : "bg-status-success-fg")} />
                  {healthError ? "Offline" : "API Ready"}
                </span>
              </div>
              <SegmentedControl label="Theme" value={theme} options={["light", "dark", "system"]} onChange={setTheme} />
              <SegmentedControl label="Density" value={density} options={["comfortable", "compact"]} onChange={setDensity} />
            </div>
          ) : (
            <div className="flex justify-center">
              <span
                className={cn("h-2 w-2 rounded-full", healthError ? "bg-status-danger-fg" : "bg-status-success-fg")}
                title={healthError ? "Backend offline" : "Backend connected"}
              />
            </div>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className={cn(
          "flex h-14 shrink-0 items-center justify-between bg-surface backdrop-blur-sm px-6 z-[var(--z-sticky)] transition-all",
          headerScrolled
            ? "border-b border-border-subtle shadow-1"
            : "border-b border-transparent"
        )}>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              aria-label="Toggle navigation menu"
              className="rounded-control p-1.5 text-text-secondary hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-text-secondary">
              <Link to="/" className="flex items-center gap-2 hover:text-text-primary font-medium">
                <BrandMark className="h-6 w-6" />
                DP Crawler
              </Link>

            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="inline-flex items-center gap-2 rounded-control border border-border bg-sunken px-2.5 py-1.5 text-xs text-text-muted hover:border-border-default hover:text-text-primary"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Search...</span>
              <kbd className="rounded border border-border px-1 font-mono text-[10px]">⌘K</kbd>
            </button>

            <InputCenter
              requests={inputRequests}
              open={inputCenterOpen}
              onOpenChange={setInputCenterOpen}
              onSubmit={handleInputSubmit}
              onSkip={handleInputSkip}
              onClose={handleCloseInputCenter}
              isLoading={inputCenterLoading}
            />

            {/* Input Request Indicator */}
            <InputRequestIndicator
              pendingRequests={inputRequests}
              onOpenRequest={(request) => {
                setActiveInputRequestId(request.requestId);
              }}
            />

            {/* Direct Auto-Popup Modal for Pending Input Requests */}
            <InputRequestModal
              request={activePopupRequest}
              open={Boolean(activePopupRequest)}
              onClose={() => setActiveInputRequestId(null)}
              onSubmit={async (values) => {
                if (activePopupRequest) {
                  await handleInputSubmit(activePopupRequest.requestId, values);
                }
              }}
              onSkip={async () => {
                if (activePopupRequest) {
                  await handleInputSkip(activePopupRequest.requestId);
                }
              }}
              isLoading={inputCenterLoading}
            />

            <span
              className={cn(
                "hidden items-center gap-1.5 rounded-control border px-2 py-1 text-[11px] font-medium sm:inline-flex",
                healthError
                  ? "border-status-danger-border bg-status-danger-bg text-status-danger-fg"
                  : "border-status-success-border bg-status-success-bg text-status-success-fg"
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", healthError ? "bg-status-danger-fg" : "bg-status-success-fg")} />
              <span>{healthError ? "Disconnected" : "Connected"}</span>
            </span>

            <NotificationCenter />
          </div>
        </header>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main id="main-content" tabIndex={-1} ref={mainContentRef} className="min-w-0 flex-1 overflow-y-auto scroll-pt-4">
            <div className="workspace-content"><Outlet /></div>
          </main>
          <DetailsPanel />
        </div>
      </div>

      <CommandPalette />
      <ShortcutsDialog />
      <ToastProvider />

    </div>
  );
}
