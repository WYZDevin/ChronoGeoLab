import { backendApiService } from '../backend-api-service';

const storageKey = 'chronogeolab.openrouter-key';
const desktopSessionKey = 'chronogeolab.desktop-session';

function readDesktopSession(): string {
  if (window.location.protocol !== 'http:' || window.location.hostname !== '127.0.0.1') return '';
  const launch = new URLSearchParams(window.location.hash.slice(1)).get('desktop-session');
  if (launch) {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }
  try {
    if (launch) window.sessionStorage.setItem(desktopSessionKey, launch);
    return launch || window.sessionStorage.getItem(desktopSessionKey) || '';
  } catch {
    return launch || '';
  }
}

const desktopSession = readDesktopSession();
let pending = Promise.resolve();

export function isOpenRouterKey(key: string): boolean {
  return /^sk-or-v1-[a-f0-9]{64}$/.test(key);
}

export async function readOpenRouterKey(): Promise<string> {
  await pending;
  const key = desktopSession
    ? await backendApiService.desktopOpenRouterKey(desktopSession)
    : window.localStorage.getItem(storageKey) ?? '';
  if (key === null) throw new Error('Could not read the saved key.');
  return isOpenRouterKey(key) ? key : '';
}

export function saveOpenRouterKey(key: string): Promise<void> {
  // Save and clear in input order, including when the native request is still in flight.
  const write = pending.then(async () => {
    if (desktopSession) {
      if (await backendApiService.desktopOpenRouterKey(desktopSession, key) === null) {
        throw new Error('Could not update the saved key.');
      }
    } else if (key) {
      window.localStorage.setItem(storageKey, key);
    } else {
      window.localStorage.removeItem(storageKey);
    }
  });
  pending = write.catch(() => {});
  return write;
}
