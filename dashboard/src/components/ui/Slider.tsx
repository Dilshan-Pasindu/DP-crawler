import * as SliderPrimitive from "@radix-ui/react-slider";
import { cn } from "@/utils/cn";

export interface SliderProps {
  label?: string;
  min?: number;
  max?: number;
  step?: number;
  value?: number[];
  onValueChange?: (value: number[]) => void;
  disabled?: boolean;
  className?: string;
}

export function Slider({
  label,
  min = 0,
  max = 100,
  step = 1,
  value = [0],
  onValueChange,
  disabled = false,
  className,
}: SliderProps) {
  return (
    <div className="w-full">
      {label && (
        <label className="block text-sm font-medium text-text-secondary mb-2">
          {label}
        </label>
      )}
      <SliderPrimitive.Root
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        className={cn(
          "relative flex h-4 w-full items-center touch-none select-none",
          disabled && "opacity-50 cursor-not-allowed",
          className,
        )}
      >
        <SliderPrimitive.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-border">
          <SliderPrimitive.Range className="absolute h-full bg-accent" />
        </SliderPrimitive.Track>
        {value.map((_, index) => (
          <SliderPrimitive.Thumb
            key={index}
            className={cn(
              "block h-4 w-4 rounded-full bg-[var(--paper)] border-2 border-accent shadow-2",
              "focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-canvas",
              "transition-colors duration-fast",
              "hover:border-accent-hover",
              "active:scale-110",
              disabled && "cursor-not-allowed",
            )}
          >
            <span className="flex h-full w-full items-center justify-center">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            </span>
          </SliderPrimitive.Thumb>
        ))}
      </SliderPrimitive.Root>
    </div>
  );
}

export interface SliderInputProps {
  label?: string;
  min?: number;
  max?: number;
  step?: number;
  value: number;
  onValueChange: (value: number) => void;
  disabled?: boolean;
  className?: string;
}

export function SliderInput({
  label,
  min = 0,
  max = 100,
  step = 1,
  value,
  onValueChange,
  disabled = false,
  className,
}: SliderInputProps) {
  return (
    <div className="w-full">
      {label && (
        <div className="flex items-center justify-between mb-2">
          <label className="text-sm font-medium text-text-secondary">{label}</label>
          <span className="text-sm font-mono tabular-nums text-text-primary">{value}</span>
        </div>
      )}
      <SliderPrimitive.Root
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={([v]: number[]) => onValueChange(v)}
        disabled={disabled}
        className={cn(
          "relative flex h-4 w-full items-center touch-none select-none",
          disabled && "opacity-50 cursor-not-allowed",
          className,
        )}
      >
        <SliderPrimitive.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-border">
          <SliderPrimitive.Range className="absolute h-full bg-accent" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          className={cn(
            "block h-4 w-4 rounded-full bg-[var(--paper)] border-2 border-accent shadow-2",
            "focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-canvas",
            "transition-colors duration-fast",
            "hover:border-accent-hover",
            "active:scale-110",
            disabled && "cursor-not-allowed",
          )}
        >
          <span className="flex h-full w-full items-center justify-center">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          </span>
        </SliderPrimitive.Thumb>
      </SliderPrimitive.Root>
    </div>
  );
}