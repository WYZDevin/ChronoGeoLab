import { PanelsTopLeft } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { resetWorkflow, setCurrentStep } from '@/stores/workflow-slice';
import { toolRegistry } from '@/utils/tool-registry';
import ToolSelector from '../toolbox/tool-selector';
import { ToolIcon } from '../toolbox/tool-icon';
import UnifiedToolOptionsStep from './steps/unified-tool-options-step';
import VisualizationStep from './steps/visualization-step';
import WorkflowStepper from './workflow-stepper';
import WorkflowHistoryPanel from './workflow-history-panel';

interface WorkflowContainerProps {
  onUpload: () => void;
  onSettings: () => void;
  checking: boolean;
}

export default function WorkflowContainer({ onUpload, onSettings, checking }: WorkflowContainerProps) {
  const dispatch = useAppDispatch();
  const { currentStep, selectedToolId, runNumber } = useAppSelector(state => state.workflow);
  const tool = selectedToolId && toolRegistry.getTool(selectedToolId);

  return (
    <aside aria-label="Analysis tools" className="flex h-full flex-col">
      <h2 className="panel-heading">
        {tool ? <ToolIcon id={tool.id} className="size-5 shrink-0 text-primary" />
          : <PanelsTopLeft className="size-5 text-primary" />}
        {tool ? tool.name : 'Select Analysis Tool'}
      </h2>
      <WorkflowStepper currentStep={currentStep} onStepClick={step => {
        if (step === 'tool-selection') dispatch(resetWorkflow());
        else dispatch(setCurrentStep(step));
      }} />
      <WorkflowHistoryPanel />
      {currentStep === 'tool-selection' && <ToolSelector onUpload={onUpload} onSettings={onSettings} checking={checking} />}
      {currentStep === 'options' && <UnifiedToolOptionsStep key={selectedToolId} onUpload={onUpload} onSettings={onSettings} />}
      {currentStep === 'visualization' && <VisualizationStep key={runNumber} />}
    </aside>
  );
}
