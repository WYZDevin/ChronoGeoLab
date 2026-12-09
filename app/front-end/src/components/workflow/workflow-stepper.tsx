import { Check, ChevronRight } from 'lucide-react';

const steps = [
  { id: 'tool-selection', label: 'Select Tool' },
  { id: 'options', label: 'Configure' },
  { id: 'visualization', label: 'Results' },
] as const;

type Step = typeof steps[number]['id'];

export default function WorkflowStepper({ currentStep, onStepClick }: {
  currentStep: Step; onStepClick: (step: Step) => void;
}) {
  const current = steps.findIndex(step => step.id === currentStep);
  return (
    <nav aria-label="Analysis steps" className="shrink-0 border-b bg-sidebar px-3 py-1.5">
      <ol className="flex items-center justify-between">
        {steps.map(({ id, label }, index) => (
          <li key={id} className="flex items-center">
            {index > 0 && <ChevronRight aria-hidden="true" className="mr-1 size-3 text-muted-foreground" />}
            <button type="button" disabled={index >= current} onClick={() => onStepClick(id)}
              aria-current={index === current ? 'step' : undefined}
              className="flex min-h-8 items-center gap-1.5 rounded-md px-1 text-xs font-medium text-muted-foreground enabled:hover:bg-accent aria-[current=step]:font-semibold aria-[current=step]:text-primary-hover">
              {index < current ? <Check className="size-4 text-success" aria-label="Completed" /> :
                <span className={`grid size-5 place-items-center rounded-sm tabular-nums ${index === current ? 'bg-primary text-white' : 'bg-muted'}`}>
                  {index + 1}
                </span>}
              {label}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
