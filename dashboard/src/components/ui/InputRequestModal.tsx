import { useEffect, useState, type FormEvent } from "react";
import { X, AlertCircle, Loader2, Check, SkipForward, Clock } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/Select";
import { cn } from "@/utils/cn";
import { useLiveRegion } from "@/components/ui/LiveRegion";

export interface InputField {
  name: string;
  label: string;
  type: "text" | "password" | "email" | "tel" | "select" | "checkbox" | "hidden" | "date" | "number" | "url" | "textarea" | string;
  required: boolean;
  placeholder?: string;
  options?: readonly { value: string; label: string }[];
  sensitive: boolean;
  autocomplete?: string;
}

export interface InputRequest {
  requestId: string;
  sessionId: string;
  elementKey: string;
  gateType: "login" | "otp" | "captcha" | "consent" | "payment" | "custom";
  prompt: string;
  fields: readonly InputField[];
  timeoutMs: number;
  allowSkip: boolean;
  createdAt: string;
  status: "pending" | "submitted" | "skipped" | "timeout" | "cancelled";
  respondedAt?: string;
  values?: Record<string, string>;
}

interface InputRequestModalProps {
  request: InputRequest | null;
  open: boolean;
  onClose: () => void;
  onSubmit: (values: Record<string, string>) => Promise<void>;
  onSkip: () => Promise<void>;
  isLoading?: boolean;
}

function buildInitialValues(request: InputRequest | null): Record<string, string> {
  if (!request) return {};
  const defaults: Record<string, string> = {};
  for (const field of request.fields) {
    const existing = request.values?.[field.name];
    if (field.type === "checkbox") {
      defaults[field.name] = existing === "true" ? "true" : "false";
    } else {
      defaults[field.name] = existing ?? "";
    }
  }
  return defaults;
}

function getGateIcon(type: InputRequest["gateType"]) {
  switch (type) {
    case "login":
      return AlertCircle;
    case "otp":
      return AlertCircle;
    case "captcha":
      return AlertCircle;
    case "consent":
      return AlertCircle;
    case "payment":
      return AlertCircle;
    default:
      return AlertCircle;
  }
}

function getGateLabel(type: InputRequest["gateType"]) {
  switch (type) {
    case "login":
      return "Login Required";
    case "otp":
      return "OTP Verification";
    case "captcha":
      return "CAPTCHA Challenge";
    case "consent":
      return "Consent Required";
    case "payment":
      return "Payment Step";
    default:
      return "Human Input Required";
  }
}

export function InputRequestModal({
  request,
  open,
  onClose,
  onSubmit,
  onSkip,
  isLoading,
}: InputRequestModalProps) {
  const { announce } = useLiveRegion();
  const [timeRemaining, setTimeRemaining] = useState(request?.timeoutMs ?? 0);
  const [showSkipConfirm, setShowSkipConfirm] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() => buildInitialValues(request));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const GateIcon = request ? getGateIcon(request.gateType) : AlertCircle;

  // Reset form defaults when the active request changes
  useEffect(() => {
    setValues(buildInitialValues(request));
    setFieldErrors({});
    setSubmitError(null);
    setShowSkipConfirm(false);
  }, [request?.requestId]);

  // Countdown timer
  useEffect(() => {
    if (!request || request.status !== "pending") return;

    const startTime = new Date(request.createdAt).getTime();
    const timeoutMs = request.timeoutMs;
    const elapsed = Date.now() - startTime;
    const remaining = Math.max(0, timeoutMs - elapsed);

    setTimeRemaining(remaining);

    if (remaining <= 0) return;

    const interval = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const remaining = Math.max(0, timeoutMs - elapsed);
      setTimeRemaining(remaining);
      if (remaining <= 0) {
        clearInterval(interval);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [request]);

  // Announce when modal opens
  useEffect(() => {
    if (open && request) {
      announce(`${getGateLabel(request.gateType)}: ${request.prompt}`);
    }
  }, [open, request, announce]);

  const setFieldValue = (fieldName: string, nextValue: string) => {
    setValues((prev) => ({ ...prev, [fieldName]: nextValue }));
    setFieldErrors((prev) => {
      if (!prev[fieldName]) return prev;
      const copy = { ...prev };
      delete copy[fieldName];
      return copy;
    });
    setSubmitError(null);
  };

  const onFormSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!request || isSubmitting || isLoading) return;

    const nextErrors: Record<string, string> = {};
    const stringValues: Record<string, string> = {};

    for (const field of request.fields) {
      const raw = values[field.name] ?? (field.type === "checkbox" ? "false" : "");
      if (field.type === "checkbox") {
        const checked = raw === "true";
        if (field.required && !checked) {
          nextErrors[field.name] = `${field.label} is required`;
        }
        stringValues[field.name] = checked ? "true" : "false";
      } else {
        if (field.required && raw.trim().length === 0) {
          nextErrors[field.name] = `${field.label} is required`;
        }
        stringValues[field.name] = raw;
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setSubmitError("Please fill in all required fields.");
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit(stringValues);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to submit input");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSkip = async () => {
    if (request?.allowSkip) {
      setShowSkipConfirm(true);
    }
  };

  const confirmSkip = async () => {
    setShowSkipConfirm(false);
    await onSkip();
  };

  if (!request || !open) return null;

  const minutes = Math.floor(timeRemaining / 60000);
  const seconds = Math.floor((timeRemaining % 60000) / 1000);
  const isTimeout = timeRemaining <= 0;

  return (
    <Sheet open={open} onOpenChange={onClose}>
      <SheetContent className="flex flex-col h-full max-w-lg">
        <SheetHeader className="flex-shrink-0 border-b p-4 pb-2">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div
                className={cn(
                  "flex items-center justify-center w-10 h-10 rounded-lg shrink-0",
                  "bg-status-warning-bg text-status-warning-fg "
                )}
              >
                <GateIcon className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <SheetTitle className="text-lg font-semibold truncate">{getGateLabel(request.gateType)}</SheetTitle>
                <SheetDescription className="text-sm truncate">{request.prompt}</SheetDescription>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              disabled={isLoading || isSubmitting}
              aria-label="Close input request"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          </div>

          {/* Timeout indicator */}
          <div
            className={cn(
              "mt-3 flex items-center gap-2 text-sm px-2 py-1.5 rounded-lg",
              isTimeout
                ? "bg-status-danger-bg text-status-danger-fg "
                : "bg-status-warning-bg text-status-warning-fg "
            )}
            role="timer"
            aria-live="polite"
            aria-label={`Time remaining: ${minutes}m ${seconds}s`}
          >
            <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-mono font-medium">
              {isTimeout ? "Timed out" : `${minutes}:${seconds.toString().padStart(2, "0")} remaining`}
            </span>
            {isTimeout && (
              <span className="text-xs">Request has expired</span>
            )}
          </div>
        </SheetHeader>

        <form id={`input-request-${request.requestId}`} noValidate onSubmit={onFormSubmit} className="flex flex-1 min-h-0 flex-col">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {submitError && (
              <div className="rounded-lg border border-status-danger-border bg-status-danger-bg px-3 py-2 text-xs text-status-danger-fg" role="alert">
                {submitError}
              </div>
            )}
            {/* Fields */}
            {request.fields.length > 0 ? (
              request.fields.map((field) => {
                const errorMsg = fieldErrors[field.name];
                const isPassword = field.type === "password" || field.sensitive;
                const currentVal = values[field.name] ?? "";

                return (
                  <div key={field.name} className="space-y-1.5">
                    <label
                      htmlFor={field.name}
                      className="text-sm font-medium"
                    >
                      {field.label}
                      {field.required && <span className="text-status-danger-fg ml-1" aria-hidden="true">*</span>}
                    </label>
                    {field.type === "checkbox" ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id={field.name}
                          checked={currentVal === "true"}
                          onChange={(ev) => setFieldValue(field.name, ev.target.checked ? "true" : "false")}
                          aria-invalid={!!errorMsg}
                          aria-describedby={errorMsg ? `${field.name}-error` : undefined}
                          className="rounded border-border bg-sunken h-4 w-4"
                          disabled={isLoading || isSubmitting}
                        />
                        <label htmlFor={field.name} className="mb-0 cursor-pointer text-sm">
                          {field.label}
                        </label>
                      </div>
                    ) : field.type === "select" ? (
                      <Select
                        value={currentVal}
                        onValueChange={(v: string) => setFieldValue(field.name, v)}
                      >
                        <SelectTrigger
                          id={field.name}
                          aria-invalid={!!errorMsg}
                          aria-describedby={errorMsg ? `${field.name}-error` : undefined}
                        >
                          {request.fields.find((f) => f.name === field.name)?.options?.find((o) => o.value === currentVal)?.label ??
                            field.placeholder ??
                            "Select..."}
                        </SelectTrigger>
                        <SelectContent>
                          {field.options?.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : field.type === "textarea" ? (
                      <Textarea
                        id={field.name}
                        placeholder={field.placeholder}
                        value={currentVal}
                        onChange={(ev) => setFieldValue(field.name, ev.target.value)}
                        aria-invalid={!!errorMsg}
                        aria-describedby={errorMsg ? `${field.name}-error` : undefined}
                        disabled={isLoading || isSubmitting}
                      />
                    ) : (
                      <Input
                        id={field.name}
                        type={isPassword ? "password" : field.type}
                        placeholder={field.placeholder}
                        autoComplete={field.autocomplete}
                        value={currentVal}
                        onChange={(ev) => setFieldValue(field.name, ev.target.value)}
                        aria-invalid={!!errorMsg}
                        aria-describedby={errorMsg ? `${field.name}-error` : undefined}
                        className="px-3 py-2 text-sm bg-sunken text-text-primary [color-scheme:dark]"
                        disabled={isLoading || isSubmitting}
                      />
                    )}
                    {errorMsg && (
                      <p id={`${field.name}-error`} className="text-sm text-status-danger-fg " role="alert">
                        {errorMsg}
                      </p>
                    )}
                  </div>
                );
              })
            ) : (
              <p className="text-sm text-text-muted text-center py-4">
                No input fields defined for this request.
              </p>
            )}

            {/* Element context */}
            <div className="pt-2 border-t">
              <p className="text-xs text-text-muted font-mono">
                Element: {request.elementKey} • Gate: {request.gateType}
              </p>
            </div>
          </div>

          {/* Actions */}
          <div
            className={cn(
              "flex items-center justify-end gap-3 border-t p-4 flex-shrink-0",
              showSkipConfirm && "bg-status-warning-bg "
            )}
          >
            {showSkipConfirm ? (
              <>
                <span className="text-sm text-status-warning-fg mr-auto">
                  Skip this element? The crawler will continue without interacting with it.
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowSkipConfirm(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={confirmSkip}
                  disabled={isLoading || isSubmitting}
                >
                  <SkipForward className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                  Confirm Skip
                </Button>
              </>
            ) : (
              <>
                {request.allowSkip && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSkip}
                    disabled={isLoading || isSubmitting}
                  >
                    <SkipForward className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Skip
                  </Button>
                )}
                <Button
                  type="submit"
                  size="sm"
                  disabled={isLoading || isSubmitting || isTimeout}
                  className="ml-auto"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                      Submit
                    </>
                  )}
                </Button>
              </>
            )}
          </div>
        </form>

        {/* Skip confirmation dialog */}
        {showSkipConfirm && (
          <div
            className="fixed inset-0 bg-[var(--overlay-soft)] z-50 flex items-center justify-center"
            onClick={() => setShowSkipConfirm(false)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="skip-confirm-title"
          >
            <div
              className="bg-surface border border-border rounded-lg p-6 w-full max-w-md mx-4 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 id="skip-confirm-title" className="text-lg font-semibold mb-2">
                Confirm Skip
              </h3>
              <p className="text-sm text-text-muted mb-4">
                Are you sure you want to skip this element? The crawler will continue without
                interacting with it, and this element will be marked as "SKIPPED" in the report.
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setShowSkipConfirm(false)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={confirmSkip}
                  disabled={isLoading || isSubmitting}
                >
                  Confirm Skip
                </Button>
              </div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}