'use client';

type PrefSwitchProps = {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (next: boolean) => void;
  labelledBy?: string;
};

/** Android-style on/off switch (accessible `role="switch"`). */
export function PrefSwitch(props: PrefSwitchProps) {
  const { checked, disabled, onCheckedChange, labelledBy } = props;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-neutral-900' : 'bg-neutral-300'}`}
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute top-0.5 left-0.5 size-[18px] rounded-full bg-white shadow-sm transition-transform duration-150 ease-out ${checked ? 'translate-x-4' : 'translate-x-0'}`}
      />
    </button>
  );
}
