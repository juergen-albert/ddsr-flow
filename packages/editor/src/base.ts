// The path the editor is served below: '' on its own server (:1890), the prefix of the route behind
// a gateway, e.g. /api/flow/app in the portal. The server writes it into the page as <base href>
// (DDSR_FLOW_BASE_PATH); assets are built relative (vite base './') and resolve against it.

const fromDocument = (): string => {
  if (typeof document === 'undefined' || !document.querySelector('base[href]')) return '';
  return new URL(document.baseURI).pathname.replace(/\/+$/, '');
};

/** The prefix without a trailing slash; '' when the editor is served at the root. */
export const BASE: string = fromDocument();

/** A path of this server ('/api/…', '/forms/…') as the browser must call it; other URLs unchanged. */
export function at(path: string): string {
  return path.startsWith('/') && !path.startsWith('//') ? BASE + path : path;
}

/** The path of the page below the prefix (the routes of the form page). */
export function pagePath(path = typeof location === 'undefined' ? '/' : location.pathname): string {
  return BASE && path.startsWith(BASE) ? path.slice(BASE.length) || '/' : path;
}
