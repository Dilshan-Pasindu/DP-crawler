import { Component, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { useUiStore } from "@/stores/ui-store";
import { LiveRegionProvider } from "@/components/ui/LiveRegion";
import { TooltipProvider } from "@/components/ui/Tooltip";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5000,
    },
  },
});

export class RouteErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="m-6 rounded-card border border-status-danger-border bg-status-danger-bg p-4 text-xs">
          <div className="font-semibold text-status-danger-fg">Unexpected UI Error</div>
          <p className="mt-1 text-text-primary">{this.state.message}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

export function Providers({ children }: { children: ReactNode }) {
  const density = useUiStore((s) => s.density);
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <LiveRegionProvider>
          <div data-density={density}>
            <RouteErrorBoundary>{children}</RouteErrorBoundary>
          </div>
        </LiveRegionProvider>
      </TooltipProvider>
      <Toaster richColors position="bottom-right" />
    </QueryClientProvider>
  );
}
