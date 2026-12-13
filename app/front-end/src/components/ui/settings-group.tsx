import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

type SettingsGroupProps = {
  title: string;
  summary: string;
  issue?: string;
  children: ReactNode;
} & ({ icon: LucideIcon; nestedId?: never } | { nestedId: string; icon?: never });

/** Keep drafts mounted while collapsed. Reveal a newly invalid group without
 * closing it again as soon as the user fixes a field. */
export function SettingsGroup({ title, icon: Icon, nestedId, summary, issue, children }: SettingsGroupProps) {
  const group = useRef<HTMLDetailsElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  // A toggle just above the fixed Run button can reveal its settings below the fold.
  // Preserve keyboard focus and avoid scrolling when loading a preset.
  useLayoutEffect(() => {
    if (nestedId && document.activeElement?.getAttribute('aria-controls') === nestedId) {
      group.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [nestedId]);
  useEffect(() => {
    if (issue && group.current) group.current.open = true;
  }, [issue]);

  return (
    <details ref={group} id={nestedId}
      className={nestedId ? `group/settings relative ml-7 mt-1 rounded-md bg-accent px-3
        before:absolute before:-left-[21px] before:-top-2 before:h-7 before:w-4
        before:rounded-bl-md before:border-b-2 before:border-l-2 before:border-primary/50` : 'group/settings'}
      onToggle={event => {
        if (nestedId && event.currentTarget.open && event.currentTarget.firstElementChild === document.activeElement) {
          fields.current?.firstElementChild?.scrollIntoView({ block: 'nearest' });
        }
      }}>
      <summary className={`flex min-h-11 list-none items-center gap-3 text-left hover:text-primary-hover [&::-webkit-details-marker]:hidden ${nestedId ? 'py-2' : 'py-3'}`}>
        {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className={`block font-medium ${nestedId ? 'text-label text-primary-hover' : 'text-sm'}`}>{title}</span>
          <span className={`mt-0.5 block text-xs tabular-nums ${issue ? 'text-warning' : 'text-muted-foreground group-open/settings:hidden'}`}>
            {issue || summary}
          </span>
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open/settings:rotate-180" />
      </summary>
      <div ref={fields} className="space-y-3 pb-4">{children}</div>
    </details>
  );
}
