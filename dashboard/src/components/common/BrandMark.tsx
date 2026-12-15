import { cn } from "@/utils/cn";

/** Decorative when accompanied by the product name or a labelled link. */
export function BrandMark({ className }: { className?: string }) {
  return <img src="/brand/icon.png" alt="" aria-hidden="true" width={32} height={32} className={cn("h-8 w-8 shrink-0 rounded", className)} />;
}
