import { useEffect, useId, useState, type ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/utils';

type NumberFieldProps = Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'defaultValue' | 'type' | 'onChange'> & {
  value: number;
  onValueChange: (value: number) => void;
};

// Keep partial or invalid edits in the field while the model retains its last valid number.
export function NumberField({ value, onValueChange, className, 'aria-describedby': hint, ...props }: NumberFieldProps) {
  const errorId = useId();
  const [draft, setDraft] = useState<{ text: string; error: string } | null>(null);
  useEffect(() => setDraft(null), [value]);

  return (
    <>
      <input required {...props} type="number" className={cn('field', className)} value={draft?.text ?? value}
        aria-invalid={Boolean(draft)} aria-describedby={draft ? [hint, errorId].filter(Boolean).join(' ') : hint}
        onChange={event => {
          const input = event.currentTarget;
          if (input.validity.valid) {
            setDraft(null);
            onValueChange(input.valueAsNumber);
          } else {
            setDraft({ text: input.value, error: input.validationMessage });
          }
        }} />
      {draft && <span id={errorId} role="alert" className="mt-1 block text-xs text-destructive">{draft.error}</span>}
    </>
  );
}
