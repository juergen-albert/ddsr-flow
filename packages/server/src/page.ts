// The HTML pages of the editor build (index.html, forms.html) with <base href> set to the prefix the
// server is served below (DDSR_FLOW_BASE_PATH, e.g. /api/flow/app behind the portal's gateway, which
// takes the prefix off before the call gets here). The build has relative assets (vite base './'),
// so they and the editor's calls (editor/src/base.ts) resolve against it. Without a prefix: "/".
import { readFileSync } from 'node:fs';
import type { Response } from 'express';

const PREFIX = /^(\/[A-Za-z0-9._~-]+)*$/;

/** The prefix without a trailing slash; '' at the root. Throws for anything but plain path segments. */
export function basePathOf(value: string | undefined): string {
  const base = (value ?? '').trim().replace(/\/+$/, '');
  if (!PREFIX.test(base)) throw new Error(`DDSR_FLOW_BASE_PATH: not a path of plain segments: ${value}`);
  return base;
}

/** The page with <base href="<prefix>/"> as the first element of its head. */
export function withBase(html: string, base: string): string {
  return html.replace(/<head([^>]*)>/i, `<head$1>\n    <base href="${base}/" />`);
}

const pages = new Map<string, string>();

/** Sends a page of the build with its base; read once per file. */
export function sendPage(res: Response, file: string, base: string): void {
  let html = pages.get(file);
  if (html === undefined) {
    html = withBase(readFileSync(file, 'utf8'), base);
    pages.set(file, html);
  }
  res.type('html').set('Cache-Control', 'no-cache').send(html);
}
