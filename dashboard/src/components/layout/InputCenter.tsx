import { toast } from "sonner";
import { useState } from "react";
import { X, AlertCircle, Loader2, Check, SkipForward, Clock, Filter, ChevronDown } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetTrigger } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SeverityBadge } from "@/components/common/Badges";
import { cn } from "@/utils/cn";
import type { InputRequest } from "@/components/ui/InputRequestModal";
import { InputRequestModal } from "@/components/ui/InputRequestModal";

interface InputCenterProps {
  requests: InputRequest[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (requestId: string, values: Record<string, string>) => Promise<void>;
  onSkip: (requestId: string) => Promise<void>;
  onClose: () => void;
  isLoading?: boolean;
}

function getGateColor(type: InputRequest["gateType"]) {
  switch (type) {
    case "login":
      return "bg-status-info-bg text-status-info-fg ";
    case "otp":
      return "bg-status-info-bg text-status-info-fg ";
    case "captcha":
      return "bg-status-warning-bg text-status-warning-fg ";
    case "consent":
      return "bg-status-success-bg text-status-success-fg ";
    case "payment":
      return "bg-status-warning-bg text-status-warning-fg ";
    default:
      return "bg-status-neutral-bg text-status-neutral-fg ";
  }
}

function getGateLabel(type: InputRequest["gateType"]) {
  switch (type) {
    case "login":
      return "Login";
    case "otp":
      return "OTP";
    case "captcha":
      return "CAPTCHA";
    case "consent":
      return "Consent";
    case "payment":
      return "Payment";
    default:
      return "Input";
  }
}

function getStatusColor(status: InputRequest["status"]) {
  switch (status) {
    case "pending":
      return "bg-status-warning-bg text-status-warning-fg ";
    case "submitted":
      return "bg-status-success-bg text-status-success-fg ";
    case "skipped":
      return "bg-status-neutral-bg text-status-neutral-fg ";
    case "timeout":
      return "bg-status-danger-bg text-status-danger-fg ";
    case "cancelled":
      return "bg-status-neutral-bg text-status-neutral-fg ";
  }
}

function formatTimeRemaining(ms: number) {
  if (ms <= 0) return "Expired";
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function InputCenter({
  requests,
  open,
  onOpenChange,
  onSubmit,
  onSkip,
  onClose,
  isLoading,
}: InputCenterProps) {
  const [filter, setFilter] = useState<"all" | "pending" | "completed">("all");
  const [selectedRequest, setSelectedRequest] = useState<InputRequest | null>(null);
  const [modalSubmitting, setModalSubmitting] = useState(false);

  const filteredRequests = requests.filter((r) => {
    if (filter === "all") return true;
    if (filter === "pending") return r.status === "pending";
    return r.status !== "pending";
  });

  const pendingCount = requests.filter((r) => r.status === "pending").length;

  const handleModalSubmit = async (values: Record<string, string>) => {
    if (!selectedRequest) return;
    setModalSubmitting(true);
    try {
      await onSubmit(selectedRequest.requestId, values);
      setSelectedRequest(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Input request failed");
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleModalSkip = async () => {
    if (!selectedRequest) return;
    setModalSubmitting(true);
    try {
      await onSkip(selectedRequest.requestId);
      setSelectedRequest(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Input request failed");
    } finally {
      setModalSubmitting(false);
    }
  };

  return (
    <>
      {/* Sheet with trigger button - SheetTrigger must be direct child of Sheet */}
      <Sheet open={open && !selectedRequest} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={cn(
              "gap-2",
              pendingCount > 0 &&
                "bg-status-warning-bg text-status-warning-fg border-status-warning-border "
            )}
            disabled={isLoading}
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-medium">Input Center</span>
            {pendingCount > 0 && (
              <span className="ml-1 inline-flex items-center justify-center w-5 h-5 rounded-full bg-status-danger-bg text-status-danger-fg text-[11px] font-medium">
                {pendingCount}
              </span>
            )}
          </Button>
        </SheetTrigger>

        {/* Sheet Content */}
        <SheetContent side="right" size="lg" className="flex flex-col h-full max-w-2xl">
          <SheetHeader className="flex-shrink-0 border-b p-4 pb-2">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-status-warning-bg text-status-warning-fg shrink-0">
                  <AlertCircle className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <SheetTitle className="text-lg font-semibold">Input Center</SheetTitle>
                  <SheetDescription className="text-sm">
                    {pendingCount} pending, {requests.length - pendingCount} completed
                  </SheetDescription>
                </div>
              </div>
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close Input Center">
                <X className="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>

            {/* Filter tabs */}
            <div className="flex gap-1 mt-3" role="tablist" aria-label="Filter requests">
              {(["all", "pending", "completed"] as const).map((f) => (
                <Button
                  key={f}
                  variant={filter === f ? "primary" : "ghost"}
                  size="sm"
                  className="flex-1"
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </Button>
              ))}
            </div>
          </SheetHeader>

          {/* Request list */}
          <div className="flex-1 overflow-y-auto p-4">
            {filteredRequests.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center text-text-muted py-12">
                <AlertCircle className="w-12 h-12 opacity-30 mb-3" aria-hidden="true" />
                <p className="text-sm">
                  {filter === "pending"
                    ? "No pending input requests"
                    : filter === "completed"
                    ? "No completed requests yet"
                    : "No input requests"}
                </p>
              </div>
            ) : (
              <div className="space-y-3" role="list" aria-label="Input requests">
                {filteredRequests.map((request) => {
                  const timeRemaining =
                    request.timeoutMs - (Date.now() - new Date(request.createdAt).getTime());
                  const isUrgent = timeRemaining > 0 && timeRemaining < 60000;
                  const isExpired = timeRemaining <= 0 && request.status === "pending";

                  return (
                    <article
                      key={request.requestId}
                      className={cn(
                        "p-3 rounded-lg border transition-all",
                        request.status === "pending"
                          ? "bg-status-warning-bg border-status-warning-border "
                          : "bg-surface-raised border-border"
                      )}
                      role="listitem"
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={cn(
                            "w-9 h-9 rounded-lg flex items-center justify-center shrink-0 flex-shrink-0",
                            getGateColor(request.gateType)
                          )}
                        >
                          <AlertCircle className="w-4.5 h-4.5" aria-hidden="true" />
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <span className={cn("inline-flex items-center px-2 py-0.5 rounded text-xs font-medium", getGateColor(request.gateType))}>
                                {getGateLabel(request.gateType)}
                              </span>
                              <span className={cn("inline-flex items-center px-2 py-0.5 rounded text-xs font-medium", getStatusColor(request.status))}>
                                {request.status.charAt(0).toUpperCase() + request.status.slice(1)}
                              </span>
                            </div>
                            {request.status === "pending" && (
                              <span
                                className={cn(
                                  "text-xs font-mono font-medium px-2 py-0.5 rounded shrink-0",
                                  isUrgent
                                    ? "bg-status-danger-bg text-status-danger-fg animate-pulse"
                                    : isExpired
                                    ? "bg-status-danger-bg text-status-danger-fg "
                                    : "bg-surface-raised text-text-muted"
                                )}
                              >
                                {isExpired ? "Expired" : formatTimeRemaining(timeRemaining)}
                              </span>
                            )}
                          </div>

                          <p className="text-sm font-medium text-text-primary mb-1 truncate">
                            {request.prompt}
                          </p>
                          <p className="text-xs text-text-muted font-mono truncate mb-2">
                            Element: {request.elementKey}
                          </p>

                          {request.fields.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mb-2">
                              {request.fields.slice(0, 3).map((field) => (
                                <span
                                  key={field.name}
                                  className="text-xs px-1.5 py-0.5 bg-surface-raised rounded text-text-muted"
                                >
                                  {field.label}
                                </span>
                              ))}
                              {request.fields.length > 3 && (
                                <span className="text-xs px-1.5 py-0.5 bg-surface-raised rounded text-text-muted">
                                  +{request.fields.length - 3} more
                                </span>
                              )}
                            </div>
                          )}

                          <div className="flex items-center gap-2">
                            <Button
                              variant={request.status === "pending" ? "primary" : "outline"}
                              size="sm"
                              onClick={() => setSelectedRequest(request)}
                              disabled={request.status !== "pending" || isLoading}
                              className="flex-1 sm:flex-none"
                            >
                              {request.status === "pending"
                                ? "Address Request"
                                : request.status === "submitted"
                                ? "View Response"
                                : "View Details"}
                            </Button>

                            {request.status === "pending" && request.allowSkip && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedRequest(request)}
                                disabled={isLoading}
                                className="sm:flex-none"
                              >
                                <SkipForward className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                                Skip
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Modal for selected request - rendered as sibling, not inside Sheet */}
      <InputRequestModal
        request={selectedRequest}
        open={!!selectedRequest}
        onClose={() => setSelectedRequest(null)}
        onSubmit={handleModalSubmit}
        onSkip={handleModalSkip}
        isLoading={modalSubmitting || isLoading}
      />
    </>
  );
}