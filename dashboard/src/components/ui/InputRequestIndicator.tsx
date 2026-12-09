import { useState } from "react";
import { AlertCircle, Bell, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/Popover";
import { cn } from "@/utils/cn";
import type { InputRequest } from "@/components/ui/InputRequestModal";

interface InputRequestIndicatorProps {
  pendingRequests: InputRequest[];
  onOpenRequest: (request: InputRequest) => void;
  onDismissAll?: () => void;
}

function getGateColor(type: InputRequest["gateType"]) {
  switch (type) {
    case "login":
      return "bg-status-info-bg";
    case "otp":
      return "bg-status-info-bg";
    case "captcha":
      return "bg-status-warning-bg";
    case "consent":
      return "bg-status-success-bg";
    case "payment":
      return "bg-status-warning-bg";
    default:
      return "bg-status-neutral-bg";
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

function formatTimeRemaining(ms: number) {
  if (ms <= 0) return "Expired";
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function InputRequestIndicator({
  pendingRequests,
  onOpenRequest,
  onDismissAll,
}: InputRequestIndicatorProps) {
  const [isOpen, setIsOpen] = useState(false);

  const activeRequests = pendingRequests.filter((r) => r.status === "pending");
  const count = activeRequests.length;

  if (count === 0) return null;

  // Calculate time remaining for the most urgent request
  const mostUrgent = activeRequests.reduce((prev, curr) => {
    const prevTime = prev.timeoutMs - (Date.now() - new Date(prev.createdAt).getTime());
    const currTime = curr.timeoutMs - (Date.now() - new Date(curr.createdAt).getTime());
    return currTime < prevTime ? curr : prev;
  });

  const timeRemaining = mostUrgent.timeoutMs - (Date.now() - new Date(mostUrgent.createdAt).getTime());
  const isUrgent = timeRemaining < 60000; // Less than 1 minute

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "relative gap-2 pr-8",
            "bg-status-warning-bg text-status-warning-fg border-status-warning-border ",
            isUrgent && "animate-pulse"
          )}
          aria-label={`Pending input requests: ${count}`}
          aria-expanded={isOpen}
          aria-haspopup="dialog"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="font-medium">{count}</span>
          <span className="text-xs text-text-muted">Input Request{count !== 1 ? "s" : ""}</span>
          {onDismissAll && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-1 top-1/2 -translate-y-1/2 h-5 w-5 p-0"
              onClick={(e) => {
                e.stopPropagation();
                onDismissAll();
              }}
              aria-label="Dismiss all input requests"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent
        side="bottom"
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)] p-0"
      >
        <div className="p-3 border-b flex items-center justify-between">
          <h3 className="font-semibold text-sm">Pending Input Requests</h3>
          {onDismissAll && count > 1 && (
            <Button variant="ghost" size="icon" onClick={onDismissAll} aria-label="Dismiss all">
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          )}
        </div>

        <div className="max-h-96 overflow-y-auto">
          {activeRequests.length === 0 ? (
            <div className="p-4 text-center text-sm text-text-muted">
              No pending input requests
            </div>
          ) : (
            <ul className="divide-y" role="list" aria-label="Pending input requests">
              {activeRequests.map((request) => {
                const requestTimeRemaining =
                  request.timeoutMs - (Date.now() - new Date(request.createdAt).getTime());
                const isRequestUrgent = requestTimeRemaining < 60000;

                return (
                  <li key={request.requestId} className="p-3 hover:bg-accent transition-colors">
                    <button
                      onClick={() => { setIsOpen(false); onOpenRequest(request); }}
                      className="w-full text-left flex items-start gap-3"
                      aria-label={`Open ${getGateLabel(request.gateType)} request for ${request.elementKey}`}
                    >
                      <div
                        className={cn(
                          "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                          getGateColor(request.gateType)
                        )}
                      >
                        <AlertCircle className="w-4 h-4 text-text-primary" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{getGateLabel(request.gateType)}</p>
                        <p className="text-xs text-text-muted truncate font-mono">
                          {request.elementKey}
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                          <span
                            className={cn(
                              "text-xs font-mono font-medium px-1.5 py-0.5 rounded",
                              isRequestUrgent
                                ? "bg-status-danger-bg text-status-danger-fg animate-pulse"
                                : "bg-surface-raised text-text-muted"
                            )}
                          >
                            {formatTimeRemaining(requestTimeRemaining)}
                          </span>
                          {isRequestUrgent && (
                            <span className="text-xs text-status-danger-fg ">Urgent</span>
                          )}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {count > 0 && (
          <div className="p-3 border-t bg-surface-raised">
            <Button
              className="w-full"
              variant="outline"
              size="sm"
              onClick={() => {
                // Focus the first request
                if (activeRequests[0]) {
                  onOpenRequest(activeRequests[0]);
                }
              }}
            >
              <Loader2 className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              Address Next Request
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}