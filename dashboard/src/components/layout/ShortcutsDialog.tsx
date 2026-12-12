import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useUiStore } from "@/stores/ui-store";

const SHORTCUTS = [
  ["⌘K / Ctrl+K", "Open command palette"],
  ["?", "Toggle keyboard shortcuts"],
  ["/", "Focus search input"],
  ["Esc", "Close panel or dialog"],
  ["⌘T / Ctrl+T", "Toggle theme"],
  ["⌘D / Ctrl+D", "Toggle density"],
  ["] / [", "Next / Previous finding"],
  ["g then o", "Go to Overview"],
  ["g then p", "Go to Projects"],
  ["g then c", "Go to Crawl History"],
  ["g then e", "Go to Evidence Explorer"],
  ["g then f", "Go to Findings"],
  ["g then n", "Go to Network Inspector"],
  ["g then r", "Go to Reports"],
  ["g then b", "Go to Baselines"],
  ["g then s", "Go to Settings"],
];

export function ShortcutsDialog() {
  const open = useUiStore((s) => s.shortcutsOpen);
  const setOpen = useUiStore((s) => s.setShortcutsOpen);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-surface p-6 shadow-2xl">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-base font-semibold text-text-primary">Keyboard Shortcuts</Dialog.Title>
            <Dialog.Close className="rounded-control p-1 text-text-muted hover:bg-surface-raised hover:text-text-primary">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <div className="mt-4 divide-y divide-border-subtle text-xs">
            {SHORTCUTS.map(([keys, desc]) => (
              <div key={keys} className="flex items-center justify-between py-2">
                <span className="text-text-secondary">{desc}</span>
                <kbd className="rounded border border-border bg-sunken px-2 py-0.5 font-mono text-[11px] text-text-primary">
                  {keys}
                </kbd>
              </div>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
