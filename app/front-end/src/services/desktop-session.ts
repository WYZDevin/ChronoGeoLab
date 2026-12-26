const storageKey = 'chronogeolab.desktop-session';

function readDesktopSession(): string {
  if (typeof window === 'undefined' || window.location.protocol !== 'http:' ||
      window.location.hostname !== '127.0.0.1') return '';
  const launch = new URLSearchParams(window.location.hash.slice(1)).get('desktop-session');
  if (launch) {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }
  try {
    if (launch) window.sessionStorage.setItem(storageKey, launch);
    return launch || window.sessionStorage.getItem(storageKey) || '';
  } catch {
    return launch || '';
  }
}

export const desktopSession = readDesktopSession();
