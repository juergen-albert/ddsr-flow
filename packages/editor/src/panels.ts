// The side panels of the editor (palette and models on the left, inspector on the right): open or
// closed, their widths (drag the splitter), and the theme (light, dark). Kept in the browser
// (localStorage) for the next visit; without storage the defaults apply.
import { reactive, ref, watch } from 'vue';

export interface PanelState { open: boolean; width: number }
export type Theme = 'light' | 'dark';

const KEY = 'ddsr-flow.panels';
export const PANEL_MIN = 180;
export const PANEL_MAX = 640;

/** A width within the limits. */
export const clampWidth = (w: number): number => Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, w)));

function read(): { left?: Partial<PanelState>; right?: Partial<PanelState>; theme?: Theme } {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; }
}

const systemTheme = (): Theme => {
  try { return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch { return 'light'; }
};

export function usePanels() {
  const saved = read();
  const left = reactive<PanelState>({ open: saved.left?.open ?? true, width: clampWidth(saved.left?.width ?? 248) });
  const right = reactive<PanelState>({ open: saved.right?.open ?? true, width: clampWidth(saved.right?.width ?? 360) });
  const theme = ref<Theme>(saved.theme ?? systemTheme());
  const apply = () => document.documentElement.setAttribute('data-theme', theme.value);
  apply();
  watch([left, right, theme], () => {
    apply();
    try { localStorage.setItem(KEY, JSON.stringify({ left, right, theme: theme.value })); } catch { /* no storage: the defaults next time */ }
  }, { deep: true });

  /** Drag on a splitter: the left panel grows to the right, the right panel to the left. */
  function startResize(side: 'left' | 'right', e: MouseEvent) {
    const panel = side === 'left' ? left : right;
    const x0 = e.clientX, w0 = panel.width;
    const move = (m: MouseEvent) => { panel.width = clampWidth(w0 + (side === 'left' ? m.clientX - x0 : x0 - m.clientX)); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.classList.remove('resizing'); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    document.body.classList.add('resizing');
  }
  const toggleTheme = () => { theme.value = theme.value === 'dark' ? 'light' : 'dark'; };
  return { left, right, theme, startResize, toggleTheme };
}
