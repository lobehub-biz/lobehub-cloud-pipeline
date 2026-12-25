import { createSignal } from 'solid-js';
import { toast } from './components/Toast';

/**
 * System, light or dark, remembered per browser under the key the previous viewer used. Colours
 * are `light-dark()` tokens, so a manual choice only pins `color-scheme` on <html>; the shell's
 * inline script does the same before first paint.
 */
export type Appearance = 'system' | 'light' | 'dark';
const KEY = 'ci-viewer-appearance';
export const APPEARANCE_NAMES: Record<Appearance, string> = { system: '跟随系统', light: '亮', dark: '暗' };
const NEXT: Record<Appearance, Appearance> = { system: 'light', light: 'dark', dark: 'system' };

function stored(): Appearance {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

const [appearance, setAppearance] = createSignal<Appearance>(stored());
export { appearance };

export function applyAppearance(value = appearance()) {
  document.documentElement.style.colorScheme = value === 'system' ? '' : value;
}

export function cycleAppearance() {
  const next = NEXT[appearance()];
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  setAppearance(next);
  applyAppearance(next);
  toast(`已切换外观：${APPEARANCE_NAMES[next]}`);
}
