export function SegmentedControl<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly T[]; onChange: (value: T) => void }) {
  return <div role="group" aria-label={label} className="flex rounded-control border border-border-subtle bg-sunken p-1 gap-1">
    {options.map(option => <button key={option} type="button" aria-label={`${label}: ${option}`} aria-pressed={value === option} onClick={() => onChange(option)} className={`flex-1 rounded-sm px-2 py-1 text-xs capitalize ${value === option ? "bg-surface-raised text-text-primary shadow-1" : "text-text-secondary hover:bg-surface"}`}>{option}</button>)}
  </div>;
}
