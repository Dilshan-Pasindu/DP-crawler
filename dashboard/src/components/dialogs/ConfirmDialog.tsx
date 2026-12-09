import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "@/utils/cn";

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
  requiredTypedText,
  onConfirm,
  loading = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  requiredTypedText?: string;
  onConfirm: () => void | Promise<void>;
  loading?: boolean;
}) {
  const [typed, setTyped] = useState("");
  const canConfirm = !requiredTypedText || typed.trim() === requiredTypedText;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setTyped("");
        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-surface p-6 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              {destructive ? <AlertTriangle className="h-5 w-5 text-status-danger-fg" /> : null}
              <Dialog.Title className="text-base font-semibold text-text-primary">{title}</Dialog.Title>
            </div>
            <Dialog.Close className="rounded-control p-1 text-text-muted hover:bg-surface-raised hover:text-text-primary">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-2 text-xs leading-relaxed text-text-secondary">
            {description}
          </Dialog.Description>

          {requiredTypedText ? (
            <div className="mt-4">
              <label className="block text-xs font-medium text-text-secondary">
                Type <span className="font-mono text-text-primary">{requiredTypedText}</span> to confirm:
              </label>
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="mt-1.5 w-full rounded-control border border-border bg-sunken px-3 py-1.5 font-mono text-xs text-text-primary"
                placeholder={requiredTypedText}
              />
            </div>
          ) : null}

          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close className="rounded-control border border-border bg-surface-raised px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-surface">
              Cancel
            </Dialog.Close>
            <button
              type="button"
              disabled={!canConfirm || loading}
              onClick={async () => {
                await onConfirm();
                setTyped("");
                onOpenChange(false);
              }}
              className={cn(
                "rounded-control px-3 py-1.5 text-xs font-medium text-[var(--on-accent)] disabled:opacity-40",
                destructive ? "bg-[var(--action-danger)] hover:bg-[var(--action-danger-hover)]" : "bg-accent hover:bg-accent-hover"
              )}
            >
              {loading ? "Working..." : confirmLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
