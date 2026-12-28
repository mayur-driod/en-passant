'use client';

import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from './cn';

export function Switch({
  checked,
  onCheckedChange,
  ariaLabel,
  disabled,
  id,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <SwitchPrimitive.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={ariaLabel}
      disabled={disabled}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-border-strong bg-surface-3 transition-colors duration-150 data-[state=checked]:border-accent data-[state=checked]:bg-accent disabled:opacity-50',
      )}
    >
      <SwitchPrimitive.Thumb className="block size-4 translate-x-1 rounded-full bg-text shadow transition-transform duration-150 data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-accent-ink" />
    </SwitchPrimitive.Root>
  );
}
