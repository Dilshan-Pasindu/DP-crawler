import * as SheetPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/utils/cn";

export interface SheetProps extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Root> {}

export function Sheet({ children, ...props }: SheetProps) {
  return <SheetPrimitive.Root {...props}>{children}</SheetPrimitive.Root>;
}

export interface SheetTriggerProps extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Trigger> {
  children: React.ReactNode;
}

export function SheetTrigger({ children, ...props }: SheetTriggerProps) {
  return <SheetPrimitive.Trigger asChild {...props}>{children}</SheetPrimitive.Trigger>;
}

export interface SheetContentProps extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content> {
  children: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  size?: "sm" | "md" | "lg" | "full";
}

export function SheetContent({
  children,
  side = "right",
  size = "md",
  className,
  ...props
}: SheetContentProps) {
  const sizeStyles = {
    sm: "w-64",
    md: "w-80",
    lg: "w-[480px]",
    full: "w-full max-w-[calc(100vw-2rem)]",
  };

  const sideStyles = {
    top: "inset-x-0 top-0 max-h-screen w-full border-b",
    bottom: "inset-x-0 bottom-0 max-h-screen w-full border-t",
    left: "inset-y-0 left-0 h-full border-r",
    right: "inset-y-0 right-0 h-full border-l",
  };

  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay
        className={cn(
          "fixed inset-0 z-[var(--z-modal-backdrop)] bg-[var(--overlay)] backdrop-blur-sm",
          "animate-in fade-in-0",
          "data-[state=closed]:animate-out data-[state=closed]:fade-out-0",
        )}
      />
      <SheetPrimitive.Content
        className={cn(
          "fixed z-[var(--z-modal)] max-w-full bg-surface shadow-4 flex flex-col",
          "animate-in",
          "data-[state=closed]:animate-out",
          sideStyles[side],
          sizeStyles[size],
          "data-[side=top]:slide-in-from-bottom data-[side=bottom]:slide-in-from-top",
          "data-[side=left]:slide-in-from-right data-[side=right]:slide-in-from-left",
          "data-[state=closed]:slide-out-to-bottom data-[state=closed]:slide-out-to-top",
          "data-[state=closed]:slide-out-to-right data-[state=closed]:slide-out-to-left",
          className,
        )}
        {...props}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">{children}</div>
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

export interface SheetHeaderProps extends React.HTMLAttributes<HTMLDivElement> {}
export function SheetHeader({ className, children, ...props }: SheetHeaderProps) {
  return (
    <div className={cn("flex flex-col space-y-2 border-b border-border-subtle pb-4", className)} {...props}>
      {children}
    </div>
  );
}

export interface SheetTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {}
export function SheetTitle({ className, children, ...props }: SheetTitleProps) {
  return <SheetPrimitive.Title className={cn("text-lg font-semibold text-text-primary", className)} {...props}>{children}</SheetPrimitive.Title>;
}

export interface SheetDescriptionProps extends React.HTMLAttributes<HTMLParagraphElement> {}
export function SheetDescription({ className, children, ...props }: SheetDescriptionProps) {
  return <SheetPrimitive.Description className={cn("text-sm text-text-secondary", className)} {...props}>{children}</SheetPrimitive.Description>;
}

export interface SheetFooterProps extends React.HTMLAttributes<HTMLDivElement> {}
export function SheetFooter({ className, children, ...props }: SheetFooterProps) {
  return (
    <div className={cn("flex items-center justify-end gap-2 border-t border-border-subtle pt-4", className)} {...props}>
      {children}
    </div>
  );
}