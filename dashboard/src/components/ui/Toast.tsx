import { useEffect, useState } from "react";
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from "lucide-react";
import { cn } from "@/utils/cn";
import { useUiStore } from "@/stores/ui-store";

export interface ToastProps {
  id: string;
  title: string;
  message: string;
  type: "info" | "success" | "warning" | "error";
  onClose: (id: string) => void;
  action?: { label: string; onClick: () => void };
}

const icons = {
  info: Info,
  success: CheckCircle,
  warning: AlertTriangle,
  error: AlertCircle,
};

const typeStyles = {
  info: "border-status-info-border bg-status-info-bg",
  success: "border-status-success-border bg-status-success-bg",
  warning: "border-status-warning-border bg-status-warning-bg",
  error: "border-status-danger-border bg-status-danger-bg",
};

const iconStyles = {
  info: "text-status-info-fg",
  success: "text-status-success-fg",
  warning: "text-status-warning-fg",
  error: "text-status-danger-fg",
};

export function Toast({
  id,
  title,
  message,
  type,
  onClose,
  action,
}: ToastProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(true);
    const timer = setTimeout(() => {
      setVisible(false);
      setTimeout(() => onClose(id), 300);
    }, 5000);
    return () => clearTimeout(timer);
  }, [id, onClose]);

  if (!visible) return null;

  const Icon = icons[type];

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-card border p-3 shadow-3 animate-in slide-in-from-right-full",
        "data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right-full",
        typeStyles[type],
      )}
      role="alert"
      aria-live="polite"
    >
      <Icon className={cn("h-5 w-5 flex-shrink-0 mt-0.5", iconStyles[type])} aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <div className="font-medium text-text-primary">{title}</div>
        <div className="mt-0.5 text-sm text-text-secondary">{message}</div>
        {action && (
          <button
            type="button"
            onClick={() => {
              action.onClick();
              onClose(id);
            }}
            className="mt-2 text-sm font-medium text-accent hover:underline"
          >
            {action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => onClose(id)}
        aria-label="Dismiss notification"
        className="flex-shrink-0 rounded-control p-1 text-text-muted hover:bg-surface-raised hover:text-text-primary"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export interface ToastContainerProps {
  toasts: Array<{
    id: string;
    title: string;
    message: string;
    type: "info" | "success" | "warning" | "error";
    action?: { label: string; onClick: () => void };
  }>;
  onClose: (id: string) => void;
}

export function ToastContainer({ toasts, onClose }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[var(--z-toast)] flex flex-col-reverse gap-2"
      aria-live="polite"
      aria-label="Notifications"
    >
      {toasts.map((toast) => (
        <Toast key={toast.id} {...toast} onClose={onClose} />
      ))}
    </div>
  );
}

export function ToastProvider() {
  const notifications = useUiStore((s) => s.notifications);
  const markRead = useUiStore((s) => s.markNotificationRead);

  const toasts = notifications.map((n) => {
    const action = n.action;
    return {
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type,
      action: action
        ? {
            label: action.label,
            onClick: () => {
              if (action.href.startsWith("/")) {
                window.location.href = action.href;
              } else {
                window.open(action.href, "_blank");
              }
            },
          }
        : undefined,
    };
  });

  return <ToastContainer toasts={toasts} onClose={markRead} />;
}