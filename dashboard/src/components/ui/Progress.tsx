import { cn } from "@/utils/cn";

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number;
  max?: number;
  showLabel?: boolean;
  variant?: "default" | "success" | "warning" | "danger" | "info";
  size?: "sm" | "md" | "lg";
}

export function Progress({
  value,
  max = 100,
  showLabel = false,
  variant = "default",
  size = "md",
  className,
  ...props
}: ProgressProps) {
  const percentage = Math.min(Math.max((value / max) * 100, 0), 100);

  const variantStyles = {
    default: "bg-accent",
    success: "bg-status-success-fg",
    warning: "bg-status-warning-fg",
    danger: "bg-status-danger-fg",
    info: "bg-status-info-fg",
  };

  const sizeStyles = {
    sm: "h-1.5",
    md: "h-2",
    lg: "h-3",
  };

  return (
    <div className={cn("w-full", className)} {...props}>
      <div className={cn("relative overflow-hidden rounded-full bg-border", sizeStyles[size])}>
        <div
          className={cn(
            "h-full rounded-full transition-all duration-normal ease-out",
            variantStyles[variant],
          )}
          style={{ width: `${percentage}%` }}
          role="progressbar"
          aria-valuenow={value}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-label={showLabel ? `${Math.round(percentage)}%` : undefined}
        />
      </div>
      {showLabel && (
        <div className="mt-1.5 text-xs font-medium text-text-secondary tabular-nums">
          {Math.round(percentage)}%
        </div>
      )}
    </div>
  );
}

export interface CircularProgressProps extends React.SVGAttributes<SVGSVGElement> {
  value: number;
  max?: number;
  size?: number;
  strokeWidth?: number;
  variant?: "default" | "success" | "warning" | "danger" | "info";
  showLabel?: boolean;
}

export function CircularProgress({
  value,
  max = 100,
  size = 48,
  strokeWidth = 4,
  variant = "default",
  showLabel = false,
  className,
  ...props
}: CircularProgressProps) {
  const percentage = Math.min(Math.max((value / max) * 100, 0), 100);
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - percentage / 100);

  const variantStyles = {
    default: "stroke-accent",
    success: "stroke-status-success-fg",
    warning: "stroke-status-warning-fg",
    danger: "stroke-status-danger-fg",
    info: "stroke-status-info-fg",
  };

  return (
    <svg
      width={size}
      height={size}
      className={cn("transform -rotate-90", className)}
      role="progressbar"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-label={showLabel ? `${Math.round(percentage)}%` : undefined}
      {...props}
    >
      <circle
        className="fill-none stroke-border"
        strokeWidth={strokeWidth}
        cx={size / 2}
        cy={size / 2}
        r={radius}
      />
      <circle
        className={cn(
          "fill-none transition-all duration-normal ease-out",
          variantStyles[variant],
        )}
        strokeWidth={strokeWidth}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
        cx={size / 2}
        cy={size / 2}
        r={radius}
      />
      {showLabel && (
        <text
          x={size / 2}
          y={size / 2}
          dominantBaseline="middle"
          textAnchor="middle"
          className="text-text-primary"
          fontSize={size / 3.5}
          fontWeight="600"
        >
          {Math.round(percentage)}%
        </text>
      )}
    </svg>
  );
}