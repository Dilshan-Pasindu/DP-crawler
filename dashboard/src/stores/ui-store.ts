import { create } from "zustand";
import type { DashboardEventEnvelope } from "@shared/types";
import type { InputRequest } from "@/components/ui/InputRequestModal";

export type ThemeMode = "dark" | "light" | "system";
export type DensityMode = "comfortable" | "compact";

export interface DetailsSelection {
  readonly kind: "finding" | "evidence" | "network" | "event";
  readonly id: string;
  readonly payload?: unknown;
}

export interface Notification {
  id: string;
  title: string;
  message: string;
  type: "info" | "success" | "warning" | "error";
  timestamp: number;
  read: boolean;
  action?: { label: string; href: string };
}

export interface RecentItem {
  id: string;
  type: "project" | "crawl" | "finding" | "report" | "baseline";
  title: string;
  subtitle: string;
  href: string;
  timestamp: number;
}

export interface InputRequestState {
  requests: InputRequest[];
  addInputRequest: (request: InputRequest) => void;
  updateInputRequest: (requestId: string, patch: Partial<InputRequest>) => void;
  removeInputRequest: (requestId: string) => void;
  clearInputRequests: () => void;
}

export interface CrawlProfile {
  id: string;
  name: string;
  adapter: "playwright" | "electron" | "tauri";
  config: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface WebhookConfig {
  id: string;
  name: string;
  url: string;
  events: string[];
  secret?: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

interface UiState {
  theme: ThemeMode;
  density: DensityMode;
  sidebarCollapsed: boolean;
  commandPaletteOpen: boolean;
  shortcutsOpen: boolean;
  detailsOpen: boolean;
  detailsSelection: DetailsSelection | null;
  detailsPanelSize: number;
  wsStatus: "connected" | "reconnecting" | "disconnected";
  globalWsStatus: "connected" | "reconnecting" | "disconnected";
  liveEventsBySession: Record<string, DashboardEventEnvelope[]>;
  notifications: Notification[];
  recentItems: RecentItem[];
  profiles: CrawlProfile[];
  webhooks: WebhookConfig[];
  inputRequests: InputRequest[];
  activeInputRequestId: string | null;
  setTheme: (theme: ThemeMode) => void;
  setDensity: (density: DensityMode) => void;
  toggleSidebar: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  openDetails: (selection: DetailsSelection) => void;
  closeDetails: () => void;
  setDetailsPanelSize: (size: number) => void;
  setGlobalWsStatus: (status: "connected" | "reconnecting" | "disconnected") => void;
  setWsStatus: (status: "connected" | "reconnecting" | "disconnected") => void;
  appendLiveEvents: (sessionId: string, events: DashboardEventEnvelope[]) => void;
  clearLiveEvents: (sessionId: string) => void;
  addNotification: (notification: Omit<Notification, "id" | "timestamp" | "read">) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  clearNotifications: () => void;
  addRecentItem: (item: Omit<RecentItem, "id" | "timestamp">) => void;
  clearRecentItems: () => void;
  // Profiles
  addProfile: (profile: Omit<CrawlProfile, "id" | "createdAt" | "updatedAt">) => void;
  updateProfile: (id: string, profile: Partial<CrawlProfile>) => void;
  deleteProfile: (id: string) => void;
  // Webhooks
  addWebhook: (webhook: Omit<WebhookConfig, "id" | "createdAt" | "updatedAt">) => void;
  updateWebhook: (id: string, webhook: Partial<WebhookConfig>) => void;
  deleteWebhook: (id: string) => void;
  // Input Requests
  addInputRequest: (request: InputRequest) => void;
  updateInputRequest: (requestId: string, patch: Partial<InputRequest>) => void;
  removeInputRequest: (requestId: string) => void;
  clearInputRequests: () => void;
  setActiveInputRequestId: (requestId: string | null) => void;
}

const MAX_LIVE_EVENTS = 2500;

function applyThemeToDom(theme: ThemeMode) {
  try {
    localStorage.setItem("dp-crawler-theme", theme);
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    if (theme === "system") {
      const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      root.classList.add(dark ? "dark" : "light");
    } else {
      root.classList.add(theme);
    }
  } catch {
    // SSR / test fallback
  }
}

export const useUiStore = create<UiState>((set) => ({
  theme: (typeof localStorage !== "undefined" ? (localStorage.getItem("dp-crawler-theme") as ThemeMode | null) : null) ?? "dark",
  density: (typeof localStorage !== "undefined" ? (localStorage.getItem("dp-crawler-density") as DensityMode | null) : null) ?? "comfortable",
  sidebarCollapsed: typeof localStorage !== "undefined" && localStorage.getItem("dp-crawler-sidebar") === "1",
  commandPaletteOpen: false,
  shortcutsOpen: false,
  detailsOpen: false,
  detailsSelection: null,
  detailsPanelSize: 384,
  wsStatus: "disconnected",
  globalWsStatus: "disconnected",
  liveEventsBySession: {},
  notifications: [],
  recentItems: [],
  profiles: [],
  webhooks: [],
  inputRequests: [],
  activeInputRequestId: null,

  setTheme: (theme) => {
    applyThemeToDom(theme);
    set({ theme });
  },
  setDensity: (density) => {
    try {
      localStorage.setItem("dp-crawler-density", density);
      document.documentElement.setAttribute("data-density", density);
    } catch {
      // Ignore in test env
    }
    set({ density });
  },
  toggleSidebar: () =>
    set((s) => {
      const next = !s.sidebarCollapsed;
      try {
        localStorage.setItem("dp-crawler-sidebar", next ? "1" : "0");
      } catch {}
      return { sidebarCollapsed: next };
    }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  openDetails: (selection) => set({ detailsOpen: true, detailsSelection: selection }),
  closeDetails: () => set({ detailsOpen: false, detailsSelection: null }),
  setDetailsPanelSize: (size) => set({ detailsPanelSize: Math.max(240, Math.min(600, size)) }),
  setWsStatus: (wsStatus) => set({ wsStatus }),
  setGlobalWsStatus: (globalWsStatus) => set({ globalWsStatus }),
  appendLiveEvents: (sessionId, incoming) =>
    set((s) => {
      const current = s.liveEventsBySession[sessionId] ?? [];
      const seen = new Set(current.map((e) => e.eventId));
      const merged = [...current];
      for (const evt of incoming) {
        if (!seen.has(evt.eventId)) {
          seen.add(evt.eventId);
          merged.push(evt);
        }
      }
      if (merged.length > MAX_LIVE_EVENTS) {
        merged.splice(0, merged.length - MAX_LIVE_EVENTS);
      }
      return {
        liveEventsBySession: {
          ...s.liveEventsBySession,
          [sessionId]: merged,
        },
      };
    }),
  clearLiveEvents: (sessionId) =>
    set((s) => {
      const next = { ...s.liveEventsBySession };
      delete next[sessionId];
      return { liveEventsBySession: next };
    }),
  addNotification: (notification) =>
    set((s) => ({
      notifications: [
        { ...notification, id: crypto.randomUUID(), timestamp: Date.now(), read: false },
        ...s.notifications.slice(0, 99),
      ],
    })),
  markNotificationRead: (id) =>
    set((s) => ({
      notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
    })),
  markAllNotificationsRead: () =>
    set((s) => ({
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    })),
  clearNotifications: () => set({ notifications: [] }),
  addRecentItem: (item) =>
    set((s) => {
      const existing = s.recentItems.filter((r) => r.type !== item.type || r.title !== item.title);
      return {
        recentItems: [
          { ...item, id: crypto.randomUUID(), timestamp: Date.now() },
          ...existing.slice(0, 19),
        ],
      };
    }),
  clearRecentItems: () => set({ recentItems: [] }),
  // Profiles
  addProfile: (profile) =>
    set((s) => ({
      profiles: [
        { ...profile, id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() },
        ...s.profiles,
      ],
    })),
  updateProfile: (id, profile) =>
    set((s) => ({
      profiles: s.profiles.map((p) => (p.id === id ? { ...p, ...profile, updatedAt: Date.now() } : p)),
    })),
  deleteProfile: (id) =>
    set((s) => ({
      profiles: s.profiles.filter((p) => p.id !== id),
    })),
  // Webhooks
  addWebhook: (webhook) =>
    set((s) => ({
      webhooks: [
        { ...webhook, id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() },
        ...s.webhooks,
      ],
    })),
  updateWebhook: (id, webhook) =>
    set((s) => ({
      webhooks: s.webhooks.map((w) => (w.id === id ? { ...w, ...webhook, updatedAt: Date.now() } : w)),
    })),
  deleteWebhook: (id) =>
    set((s) => ({
      webhooks: s.webhooks.filter((w) => w.id !== id),
    })),

  // Input Requests
  addInputRequest: (request: InputRequest) =>
    set((s) => ({
      inputRequests: [...s.inputRequests.filter((r) => r.requestId !== request.requestId), request],
    })),
  updateInputRequest: (requestId: string, patch: Partial<InputRequest>) =>
    set((s) => ({
      inputRequests: s.inputRequests.map((r: InputRequest) => (r.requestId === requestId ? { ...r, ...patch } : r)),
      activeInputRequestId:
        patch.status && patch.status !== "pending" && s.activeInputRequestId === requestId
          ? null
          : s.activeInputRequestId,
    })),
  removeInputRequest: (requestId: string) =>
    set((s) => ({
      inputRequests: s.inputRequests.filter((r: InputRequest) => r.requestId !== requestId),
      activeInputRequestId: s.activeInputRequestId === requestId ? null : s.activeInputRequestId,
    })),
  clearInputRequests: () => set({ inputRequests: [], activeInputRequestId: null }),
  setActiveInputRequestId: (requestId: string | null) => set({ activeInputRequestId: requestId }),
}));
