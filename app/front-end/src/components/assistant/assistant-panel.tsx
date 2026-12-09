import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Database, Loader2, Sparkles, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import store, { useAppSelector } from '@/stores/store';
import { selectActiveResearchArea } from '@/stores/research-area-slice';
import { backendApiService } from '@/services/backend-api-service';
import {
  makeRequest, preset, readReply, TRAJECTORY, describeDataset, type Action,
} from '@/services/assistant/contracts';
import { destination, discoverSettings, settingsIssue, type AssistantSettings } from '@/services/assistant/configuration';
import { bindContext, checkContext, CommandDispatcher, listTools, type Context, type Receipt } from '@/services/assistant/dispatcher';
import { PlanReview } from './plan-review';
import { AIConfiguration } from './ai-configuration';

interface Props {
  active: boolean;
  focusOpenRouter: boolean;
  onKeyFocused: () => void;
  onBack: () => void;
  onUpload: () => void;
}

type Review = { context: Context; action: Action };
const message = (error: unknown) => error instanceof Error ? error.message : 'Could not prepare this analysis.';

export function AssistantPanel({ active, focusOpenRouter, onKeyFocused, onBack, onUpload }: Props) {
  const byId = useAppSelector(state => state.data.dataSources);
  const sources = useMemo(() => Object.values(byId), [byId]);
  const [selected, select] = useState('');
  const source = byId[selected] ?? (sources.length === 1 ? sources[0] : undefined);
  const area = useAppSelector(selectActiveResearchArea);
  const backendSettings = useAppSelector(state => state.settings);
  const analysisTools = listTools({ settings: backendSettings });
  const hasTrajectory = analysisTools.some(tool => tool.id === TRAJECTORY);
  const [commands] = useState(() => new CommandDispatcher(store));
  const [review, setReview] = useState<Review>();
  const [last, setLast] = useState<Receipt>();
  const [undoable, setUndoable] = useState(false);
  const [question, setQuestion] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [settings, setSettings] = useState<AssistantSettings>();
  const model = settings && destination(settings);
  const offered = analysisTools.filter(tool => model?.availableTools.includes(tool.id));
  const ready = settings && !settingsIssue(settings) && offered.length > 0;
  const [refresh, setRefresh] = useState(0);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState('');
  const task = useRef<AbortController>();
  const fields = useMemo(() => source ? describeDataset(source) : [], [source]);

  useEffect(() => {
    setConsent(false);
    setSettings(undefined);
    if (!active) return;
    let stale = false;
    void discoverSettings().then(next => {
      if (!stale) setSettings(next);
    });
    return () => { stale = true; };
  }, [active, refresh]);

  function stop() {
    task.current?.abort();
    task.current = undefined;
    setBusy('');
  }

  const reset = useCallback(() => {
    stop();
    commands.reset();
    setLast(undefined);
    setReview(undefined);
    setConsent(false);
    setUndoable(false);
    setQuestion('');
    setNotice('');
    setError('');
  }, [commands]);

  useEffect(() => {
    reset();
    return stop;
  }, [source, area, reset]);

  useEffect(() => {
    if (!active) stop();
  }, [active]);

  // A single in-flight operation. The identity guard also rejects late replies after cancellation.
  async function perform(label: string, work: (signal: AbortSignal) => Promise<void>) {
    if (task.current || !active) return;
    const controller = new AbortController();
    task.current = controller;
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await work(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e));
    } finally {
      if (task.current === controller) {
        task.current = undefined;
        setBusy('');
      }
    }
  }

  function propose() {
    if (!source || !model || !settings || !ready || !consent) return;
    setConsent(false);
    void perform('Preparing settings', async signal => {
      const context = bindContext(store.getState(), source);
      const available = context.tools.filter(tool => model.availableTools.includes(tool.id)).map(tool => tool.id);
      const req = makeRequest(question, context.fields, commands.previousAction(), available);
      const response = await backendApiService.proposeAnalysis(
        req, model.target, settings.accessToken.trim(), signal, settings.personal ? settings.apiKey.trim() : '',
      );
      signal.throwIfAborted();
      checkContext(store.getState(), context);
      if ('error' in response) throw new Error(response.error);
      const reply = readReply(response.data, req.requestId, context.fields, req.availableTools);
      if (reply.kind === 'plan') {
        setReview({ context, action: reply.action });
      } else {
        setNotice(reply.message);
      }
    });
  }

  function localPlan(stays?: boolean) {
    if (!source || task.current) return;
    setError('');
    setNotice('');
    setQuestion('');
    setConsent(false);
    try {
      const context = bindContext(store.getState(), source);
      const previous = commands.previousAction();
      const action = stays === undefined && previous ? previous : preset(context.fields, !!stays);
      setReview({ context, action });
    } catch (e) {
      setError(message(e));
    }
  }

  function run() {
    if (!review) return;
    void perform('Running on the GIS backend', async signal => {
      const receipt = await commands.run(review.action, review.context, signal);
      signal.throwIfAborted();
      setLast(receipt);
      setUndoable(true);
      setQuestion('');
      setReview(undefined);
    });
  }

  function locate() {
    try {
      commands.locateLast();
      setError('');
    } catch (e) {
      setError(message(e));
    }
  }

  function undo() {
    try {
      setLast(commands.undoLast());
      setConsent(false);
      setUndoable(false);
      setError('');
      setNotice('Last map change undone.');
    } catch (e) {
      setError(message(e));
    }
  }

  if (!active) return null;
  const disabled = !!busy || !analysisTools.length;
  return (
    <aside aria-label="AI Assistant" className="flex h-full flex-col bg-slate-50 text-sm text-slate-800 accent-indigo-600">
      <div className="flex items-center justify-between gap-1 sm:gap-4 border-b bg-white px-3 sm:px-5 py-4">
        <h2 className="flex items-center gap-2 font-semibold text-base text-indigo-950">
          <Sparkles size={18} className="text-indigo-600" /> AI Assistant
          <span className="hidden sm:inline rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">Preview</span>
        </h2>
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-2" size={14} /> Analysis tools</Button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 sm:px-5 pt-5 pb-14">
        {settings ? <AIConfiguration settings={settings} busy={!!busy}
          focusOpenRouter={focusOpenRouter} onKeyFocused={onKeyFocused}
          onChange={next => { setSettings(next); setConsent(false); setError(''); }}
          onRefresh={() => { setRefresh(n => n + 1); setError(''); }} /> :
          <p role="status">Checking model availability…</p>}
        {!sources.length ? <div className="rounded-xl border border-dashed border-slate-300 bg-white p-7 text-center">
          <Database className="mx-auto mb-3 text-indigo-500" size={26} />
          <h3 className="font-semibold text-base">Add point data to get started</h3>
          <p className="mt-1 mb-4 text-slate-600">Use a CSV or GeoJSON file with GPS points and timestamps.</p>
          <Button onClick={onUpload}>Open data sources</Button>
        </div> : <label className="block font-medium">
          Analysis dataset
          <select value={source?.id ?? ''} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 font-normal"
            onChange={e => select(e.target.value)}>
            {!source && <option value="">Choose a dataset</option>}
            {sources.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.name} · {s.featureCount.toLocaleString()} points</option>)}
          </select>
        </label>}
        {!analysisTools.length && <p role="status" className="text-amber-800">Analysis needs the GIS backend. Check Settings for the connection status.</p>}
        {source && last && <section className="rounded-xl border border-teal-200 bg-teal-50 p-4">
          <h3 className="flex items-center gap-2 font-semibold text-teal-900"><CheckCircle2 size={16} /> Last map result</h3>
          <p role="status" className="my-2 font-medium text-teal-950">
            {last.summary.gridCells === null
              ? `${last.summary.tracks} ${last.summary.tracks === 1 ? 'track' : 'tracks'} · ${last.summary.points.toLocaleString()} trajectory points`
              : `${last.summary.gridCells.toLocaleString()} cells across time slices`}
            {last.action.toolId === TRAJECTORY && last.summary.stays !== null &&
              ' · ' + last.summary.stays + ' stays (≥ ' + last.action.options.minStayMinutes + ' min)'}
          </p>
          {last.summary.stays === 0 && last.action.toolId === TRAJECTORY && <p className="mb-2 text-xs">
            No stay met the current settings.
            {!last.action.options.stayField && !last.action.options.includeLastStay &&
              ' GPS stays require a recorded departure. Enable Include last stay to check the end of each track.'}
          </p>}
          {last.summary.warnings.map((w, i) => <p className="text-amber-900" key={i}>{w}</p>)}
          {!review && <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => localPlan()}>Edit last settings</Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={locate}>Locate</Button>
            {undoable && <Button size="sm" variant="ghost" disabled={!!busy} onClick={undo}><Undo2 size={14} className="mr-1" /> Undo last run</Button>}
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={reset} title="Keep current layers and clear the previous undo step">Start new analysis</Button>
          </div>}
        </section>}
        {source && !review && <>
          {model && <section className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
            <h3 className="font-semibold">{last ? 'Adjust the last run' : 'Describe the map you want'}</h3>
            <textarea aria-label="Analysis question" maxLength={2000} rows={3} disabled={disabled}
              className="block w-full resize-y rounded-lg border border-slate-300 p-3 text-sm focus:outline-indigo-500"
              placeholder={last ? 'What would you like to change?' : 'Visualize the data in 3D.'}
              value={question} onChange={e => { setQuestion(e.target.value); setConsent(false); }} />
            {offered.length > 0 ? <p className="text-xs text-slate-600">
              Available tools · {offered.map(tool => tool.name).join(' · ')}
            </p> : <p role="status" className="text-xs text-slate-600">No analysis tools are available for this connection.</p>}
            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer">What the model receives</summary>
              <p className="my-2">Your question as written, anonymous column roles and the last confirmed settings. Keep personal details out of the question.</p>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-50 p-2">
                {JSON.stringify({ question: question.trim(), fields: fields.map(({ ref, kind, role }) => ({ ref, kind, role })), previous: last?.action ?? null }, null, 2)}
              </pre>
            </details>
            <label className="flex items-start gap-2 text-xs leading-5 text-slate-700">
              <input type="checkbox" className="mt-1" checked={consent} disabled={disabled || !ready} onChange={e => setConsent(e.target.checked)} />
              <span className="break-words">Send this question and context to {model.model} at {model.provider}. The file and its rows stay out of the model request.</span>
            </label>
            <Button disabled={disabled || !question.trim() || !consent || !ready}
              onClick={propose}
              className="bg-indigo-600 hover:bg-indigo-700">Prepare plan</Button>
          </section>}
          {hasTrajectory && <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Local presets · No model call</h3>
            <div className="flex gap-2">
              <Button variant="outline" disabled={disabled} onClick={() => localPlan(false)}>3D path</Button>
              <Button variant="outline" disabled={disabled} onClick={() => localPlan(true)}>Path + stays</Button>
            </div>
          </section>}
        </>}
        {notice && <p role="status" className="rounded-lg border bg-white p-3 break-words">{notice}</p>}
        {review && <PlanReview context={review.context} action={review.action} previous={last?.action}
          busy={disabled} onChange={action => setReview({ ...review, action })} onRun={run}
          onDiscard={() => { setReview(undefined); setError(''); }} />}
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 break-words">{error}</p>}
        {busy && <div className="sticky bottom-0 flex items-center justify-between gap-2 rounded-lg border bg-white p-3 shadow">
          <span role="status" className="flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> {busy}…</span>
          <Button variant="outline" size="sm" onClick={stop}>Cancel</Button>
        </div>}
      </div>
    </aside>
  );
}
