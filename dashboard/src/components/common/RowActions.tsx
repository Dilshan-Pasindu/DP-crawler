import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";
import { Link } from "react-router-dom";

export function RowActions({ label, actions }: { label: string; actions: { label: string; to: string }[] }) {
  return <span onClick={event => event.stopPropagation()}>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><button type="button" aria-label={`Actions for ${label}`} className="inline-flex h-8 w-8 items-center justify-center rounded-control text-text-muted hover:bg-surface-raised"><MoreHorizontal className="h-4 w-4" /></button></DropdownMenu.Trigger>
      <DropdownMenu.Portal><DropdownMenu.Content sideOffset={4} align="end" className="z-popover min-w-40 rounded-card border border-border bg-surface p-1 shadow-2">
        {actions.map(action => <DropdownMenu.Item key={action.to} asChild><Link to={action.to} className="block rounded-control px-3 py-2 text-sm outline-none focus:bg-surface-raised">{action.label}</Link></DropdownMenu.Item>)}
      </DropdownMenu.Content></DropdownMenu.Portal>
    </DropdownMenu.Root>
  </span>;
}
