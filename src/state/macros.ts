/** Macros, saved through the local helper (server/helper.ts). The keyboard is not involved. */
import { signal } from '@preact/signals';
import { parseMacros, type Layer, type Macro, type Step } from '../devices/keyd/config';
import { t } from '../i18n';
import { attempt, toast } from './feedback';

/** absent: page not served by the helper; setup: install.sh hasn't been run */
export type HelperState = 'loading' | 'absent' | 'setup' | 'ready' | 'error';
export const helperState = signal<HelperState>('loading');
export const macros = signal<Macro[]>([]);
export const savingMacros = signal(false);

export async function loadMacros(): Promise<void> {
  let r: Response;
  try {
    r = await fetch('/api/macros');
  } catch {
    helperState.value = 'absent';
    return;
  }
  // a static host answers with its own 404 page
  if (!r.headers.get('content-type')?.includes('application/json')) {
    helperState.value = 'absent';
    return;
  }
  await attempt(async () => {
    const body = await r.json();
    if (!r.ok) {
      helperState.value = 'error';
      throw new Error(body.error);
    }
    macros.value = parseMacros(body.macros);
    helperState.value = body.ready ? 'ready' : 'setup';
  });
}

export const findMacro = (layer: Layer, key: string): Macro | undefined =>
  macros.value.find((m) => m.layer === layer && m.key === key);

/** Writes the whole list; the page only changes once keyd has accepted it. */
async function store(next: Macro[], okText: string): Promise<boolean> {
  savingMacros.value = true;
  try {
    const ok = await attempt(async () => {
      const r = await fetch('/api/macros', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(next),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error);
      macros.value = body.macros;
      if (body.warning) toast(body.warning, true);
      else toast(okText);
      return true;
    });
    return ok === true;
  } finally {
    savingMacros.value = false;
  }
}

const without = (layer: Layer, key: string): Macro[] => macros.value.filter((m) => m.layer !== layer || m.key !== key);

export const saveMacro = (layer: Layer, key: string, steps: Step[]): Promise<boolean> =>
  store([...without(layer, key), { layer, key, steps }], t('macros.saved'));

export const deleteMacro = (layer: Layer, key: string): Promise<boolean> => store(without(layer, key), t('macros.deleted'));

/** Writes the config again, e.g. right after setup, when only the Caps layer exists. */
export const applyMacros = (): Promise<boolean> => store(macros.value, t('macros.applied'));
