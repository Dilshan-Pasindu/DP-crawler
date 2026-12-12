import { useState } from "react";
import { X, Check, Bell, BellOff, CheckCheck } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/utils/cn";
import { useUiStore } from "@/stores/ui-store";
import { dashboardApi } from "@/services/api/client";
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";

interface ServerNotification {
  id: string;
  title: string;
  message: string;
  type: "info" | "success" | "warning" | "error";
  read: boolean;
  createdAt: string;
  timestamp: number;
}

const typeIcons = {
  info: Bell,
  success: CheckCheck,
  warning: BellOff,
  error: Bell,
};

const typeStyles = {
  info: "border-status-info-border bg-status-info-bg/50",
  success: "border-status-success-border bg-status-success-bg/50",
  warning: "border-status-warning-border bg-status-warning-bg/50",
  error: "border-status-danger-border bg-status-danger-bg/50",
};

export function NotificationCenter() {
  const notifications = useUiStore((s) => s.notifications);
  const markRead = useUiStore((s) => s.markNotificationRead);
  const markAllRead = useUiStore((s) => s.markAllNotificationsRead);
  const clearAll = useUiStore((s) => s.clearNotifications);
  const [open, setOpen] = useState(false);
  const [serverNotifs, setServerNotifs] = useState<ServerNotification[]>([]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleMarkRead = async (id: string, isLocal = true) => {
    if (isLocal) {
      markRead(id);
    } else {
      try {
        await dashboardApi.markNotificationRead(id);
        setServerNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      } catch {
        // Ignore
      }
    }
  };

  const handleMarkAllRead = async () => {
    markAllRead();
    // Also mark server notifications as read
    try {
      const unreadServer = serverNotifs.filter((n) => !n.read);
      await Promise.all(unreadServer.map((n) => dashboardApi.markNotificationRead(n.id)));
      setServerNotifs((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      // Ignore
    }
  };

  const allNotifications = [
    ...notifications.map((n) => ({ ...n, isLocal: true as const, timestamp: n.timestamp })),
    ...serverNotifs.map((n) => ({ ...n, isLocal: false as const })),
  ].sort((a, b) => b.timestamp - a.timestamp);

  return (
    <>
      {/* Trigger in header */}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
            className="relative rounded-control p-1.5 text-text-secondary hover:bg-surface-raised hover:text-text-primary"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />
            )}
          </button>
        </SheetTrigger>

        <SheetContent side="right" size="lg" className="p-0">
          <SheetHeader className="px-4 py-3">
            <div className="flex items-center justify-between">
              <SheetTitle>Notifications</SheetTitle>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <Button variant="ghost" size="sm" onClick={handleMarkAllRead}>
                    <Check className="h-3.5 w-3.5 mr-1.5" />
                    Mark all read
                  </Button>
                )}
                <SheetTrigger asChild>
                  <Button variant="ghost" size="sm" onClick={() => { clearAll(); setOpen(false); }}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </SheetTrigger>
              </div>
            </div>
          </SheetHeader>

          <div className="max-h-[60vh] overflow-y-auto">
            {allNotifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                <Bell className="h-12 w-12 text-text-muted mb-3" />
                <p className="text-text-secondary">No notifications yet</p>
                <p className="text-sm text-text-muted mt-1">You'll see crawl events, completions, and alerts here.</p>
              </div>
            ) : (
              <div className="divide-y divide-border-subtle">
                {allNotifications.map((n) => {
                  const Icon = typeIcons[n.type];
                  const timestamp = n.timestamp;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleMarkRead(n.id, n.isLocal)}
                      className={cn(
                        "w-full p-4 text-left transition-colors",
                        n.read
                          ? "bg-canvas hover:bg-surface-raised"
                          : "bg-surface-raised/50 hover:bg-surface-raised",
                        typeStyles[n.type],
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <Icon className={cn("h-5 w-5 flex-shrink-0 mt-0.5", n.read ? "text-text-muted" : "text-accent")} aria-hidden="true" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <h4 className={cn("font-medium", n.read ? "text-text-secondary" : "text-text-primary")}>
                              {n.title}
                            </h4>
                            <span className="flex-shrink-0 text-xs text-text-muted whitespace-nowrap">
                              {formatDistanceToNow(timestamp, { addSuffix: true })}
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-text-secondary line-clamp-2">{n.message}</p>
                          {!n.read && (
                            <span className="inline-block mt-1.5 text-[10px] font-medium text-accent">New</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <SheetFooter className="px-4 py-3 border-t border-border-subtle">
            <div className="flex items-center justify-between text-xs text-text-muted">
              <span>{allNotifications.length} total</span>
              <span>{unreadCount} unread</span>
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}