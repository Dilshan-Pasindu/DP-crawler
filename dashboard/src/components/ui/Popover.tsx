import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "@/utils/cn";

export interface PopoverProps extends React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Root> {
  children: React.ReactNode;
}

export function Popover({ children, ...props }: PopoverProps) {
  return <PopoverPrimitive.Root {...props}>{children}</PopoverPrimitive.Root>;
}

export interface PopoverTriggerProps extends React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Trigger> {
  children: React.ReactNode;
}

export function PopoverTrigger({ children, ...props }: PopoverTriggerProps) {
  return <PopoverPrimitive.Trigger asChild {...props}>{children}</PopoverPrimitive.Trigger>;
}

export interface PopoverContentProps extends React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> {
  children: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  sideOffset?: number;
}

export function PopoverContent({
  children,
  side = "bottom",
  align = "center",
  sideOffset = 4,
  className,
  ...props
}: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn(
          "z-[var(--z-popover)] w-72 rounded-card border border-border bg-surface shadow-3 p-2",
          "animate-in fade-in-0 zoom-in-95",
          "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          "data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2",
          "data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
          className,
        )}
        {...props}
      >
        {children}
        <PopoverPrimitive.Arrow className={cn("fill-surface stroke-border")} width={8} height={4} />
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}