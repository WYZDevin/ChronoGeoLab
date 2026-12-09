import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { backendApiService } from '@/services/backend-api-service';
import { destination, keyEntryIssue, settingsIssue, type AssistantSettings } from '@/services/assistant/configuration';
import { isOpenRouterKey, saveOpenRouterKey } from '@/services/assistant/key-storage';

interface Props {
  settings: AssistantSettings;
  busy: boolean;
  focusOpenRouter: boolean;
  onKeyFocused: () => void;
  onChange: (settings: AssistantSettings) => void;
  onRefresh: () => void;
}

const input = 'block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal focus:outline-indigo-500';
const link = 'inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline';

export function AIConfiguration({ settings, busy, onChange, onRefresh, focusOpenRouter, onKeyFocused }: Props) {
  const { server, openRouter, personal, apiKey, modelId, accessToken } = settings;
  const model = destination(settings);
  const issue = settingsIssue(settings);
  const blocked = keyEntryIssue(settings);
  const [expanded, setExpanded] = useState(true);
  const [storageError, setStorageError] = useState(
    settings.keyReadFailed ? 'Could not read the saved OpenRouter key.' : '',
  );
  const saveRequest = useRef(0);
  const keyInput = useRef<HTMLInputElement>(null);
  const guidance = useRef<HTMLParagraphElement>(null);
  const update = (next: Partial<AssistantSettings>) => onChange({ ...settings, ...next });
  const backend = backendApiService.assistantOrigin;

  function updateKey(value: string) {
    const key = value.trim();
    update({ apiKey: key });
    if (key && !isOpenRouterKey(key)) return;
    const request = ++saveRequest.current;
    void saveOpenRouterKey(key).then(() => {
      if (saveRequest.current === request) setStorageError('');
    }, () => {
      if (saveRequest.current === request) {
        setStorageError(key ? 'Could not save the key. You can still use it in this session.'
          : 'Could not remove the saved key. Try clearing it again.');
      }
    });
  }

  useEffect(() => {
    if (!focusOpenRouter || busy) return;
    if (!expanded) {
      setExpanded(true);
      return;
    }
    if (openRouter && !personal) {
      onChange({ ...settings, personal: true, accessToken: '' });
      return;
    }
    const control = blocked ? guidance.current : keyInput.current;
    control?.scrollIntoView({ block: 'center' });
    control?.focus({ preventScroll: true });
    onKeyFocused();
  }, [focusOpenRouter, busy, expanded, openRouter, personal, blocked, settings, onChange, onKeyFocused]);

  return (
    <section className="rounded-xl border bg-white shadow-sm" aria-label="AI configuration">
      <div className="flex items-center gap-2 px-4 py-3">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={expanded}
          aria-controls="ai-settings" onClick={() => setExpanded(!expanded)}>
          <SlidersHorizontal size={16} className="shrink-0 text-indigo-600" />
          <span className="shrink-0 font-semibold">AI configuration</span>
          {model && <span className="truncate text-xs text-slate-500">
            {personal ? 'OpenRouter' : 'Server · ' + model.provider}
            {!expanded && ' · ' + model.model}
          </span>}
          <ChevronDown size={16} className={'ml-auto shrink-0 ' + (expanded ? 'rotate-180' : '')} />
        </button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onRefresh}
          title="Refresh available model settings" aria-label="Refresh model">
          <RefreshCw size={14} />
        </Button>
      </div>
      <fieldset id="ai-settings" disabled={busy} hidden={!expanded} className="min-w-0 space-y-3 border-t p-4">
        {server && openRouter && <div className="space-y-1">
          <label htmlFor="ai-connection">Connection</label>
          <select id="ai-connection" className={input} value={personal ? 'personal' : 'server'}
            onChange={e => update({ personal: e.target.value === 'personal', accessToken: '' })}>
            <option value="server">Server configuration · {server.provider}</option>
            <option value="personal">My OpenRouter key</option>
          </select>
        </div>}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor="openrouter-key" className="font-medium">OpenRouter API key</label>
            <a className={link} href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer">
              Get a key <ExternalLink size={12} />
            </a>
          </div>
          <div className="flex items-center gap-2">
            <input ref={keyInput} id="openrouter-key" type="password" autoComplete="off" spellCheck={false}
              className={input + ' min-w-0 disabled:bg-slate-50 disabled:text-slate-500'}
              disabled={!!blocked || !personal} aria-describedby={blocked ? 'key-guidance' : undefined}
              placeholder={blocked ? 'Key entry unavailable' : personal ? 'sk-or-v1-…' : 'Select My OpenRouter key above'}
              value={personal && !blocked ? apiKey : ''} onChange={e => updateKey(e.target.value)} />
            {(apiKey || storageError) && backend && <Button variant="outline" size="sm" onClick={() => updateKey('')}>Clear key</Button>}
          </div>
          {blocked && <p id="key-guidance" ref={guidance} tabIndex={-1} role="status"
            className="mt-2 rounded-md bg-amber-50 p-2 text-xs leading-5 text-amber-900">{blocked}</p>}
          {storageError && <p role="status" className="text-xs text-amber-900">{storageError}</p>}
        </div>
        {personal && !blocked && <>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="openrouter-model" className="font-medium">OpenRouter model ID</label>
              <a className={link} href="https://openrouter.ai/models?supported_parameters=tools" target="_blank" rel="noopener noreferrer">
                Browse models <ExternalLink size={12} />
              </a>
            </div>
            <input id="openrouter-model" className={input} type="text" autoComplete="off" spellCheck={false}
              placeholder="provider/model" value={modelId} maxLength={160} onChange={e => update({ modelId: e.target.value })} />
            <p className="text-xs text-slate-500">Choose a model that supports tool calling.</p>
          </div>
          <p className="text-xs leading-5 text-slate-600 break-words">
            Each approved question sends your key through <strong>{backend}</strong> to OpenRouter and may incur charges.
            A complete key is saved on this device. Use Clear key to remove it.
          </p>
        </>}
        {!personal && server && <p className="break-words text-sm text-slate-600">Server model · {server.model}</p>}
        {model?.requiresToken && <label className="block space-y-1">
          <span>Assistant access token</span>
          <input className={input} type="password" autoComplete="off" value={accessToken}
            placeholder="Issued by your GIS server" onChange={e => update({ accessToken: e.target.value })} />
        </label>}
        {issue && !blocked && <p role="status" className="text-xs text-slate-600">{issue}</p>}
        {!issue && <Button variant="outline" size="sm" onClick={() => setExpanded(false)}>Done</Button>}
      </fieldset>
      {!expanded && issue && <p className="px-4 pb-3 text-xs text-amber-800">{issue}</p>}
    </section>
  );
}
