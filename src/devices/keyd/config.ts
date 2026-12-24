/**
 * Software macros for Linux, played by keyd (the Azoth firmware has no macro support).
 * Pure functions: macro list -> keyd 2.6 config text. Shared by the page and server/helper.ts, so this
 * file must stay free of imports and of TypeScript syntax that Node can't strip.
 *
 * The generated text only uses key names ("S-9" rather than "("), which keeps it inside the strict
 * whitelist of server/apply-keyd-config. Keep the two in step.
 */

export type Mod = 'C' | 'S' | 'A' | 'M';
export const MODS: readonly (readonly [Mod, string])[] = [['C', 'Ctrl'], ['S', 'Shift'], ['A', 'Alt'], ['M', 'Super']];

export type Step =
  | { type: 'text'; text: string }
  | { type: 'combo'; mods: Mod[]; key: string }
  | { type: 'delay'; ms: number };

/** hyper = Caps held + key, main = the key on its own */
export type Layer = 'hyper' | 'main';
export interface Macro {
  layer: Layer;
  /** keyd key name of the trigger */
  key: string;
  steps: Step[];
}

export class MacroError extends Error {}

/** Caps layer, matching the Karabiner config used on the Mac. */
export const CAPS_LAYER: readonly (readonly [key: string, action: string, label: string])[] = [
  ['space', 'enter', 'Enter'],
  ['d', 'backspace', '⌫'],
  ['h', 'left', '←'],
  ['j', 'down', '↓'],
  ['k', 'up', '↑'],
  ['l', 'right', '→'],
  ['u', 'home', 'Home'],
  ['o', 'end', 'End'],
  ['y', 'pageup', 'PgUp'],
  ['g', 'pagedown', 'PgDn'],
  // Karabiner sends Ctrl+Shift+Left, Backspace. On Linux kitty maps Ctrl+Shift+Left to "previous tab".
  ['semicolon', 'C-backspace', 'Ctrl ⌫'],
  ['dot', 'noop', '—'],
  ['comma', 'noop', '—'],
];

/** Hyper + key that must reach Hyprland untouched (keymaps.lua: terminal overlay). */
export const HYPER_PASSTHROUGH: readonly string[] = ['t'];

export const reservedKeys = (layer: Layer): string[] =>
  layer === 'hyper' ? [...CAPS_LAYER.map(([k]) => k), ...HYPER_PASSTHROUGH] : [];

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');
const DIGITS = '1234567890'.split('');
const NAMED = [
  'minus', 'equal', 'leftbrace', 'rightbrace', 'backslash', 'semicolon', 'apostrophe', 'grave', 'comma', 'dot', 'slash',
  'space', 'enter', 'tab', 'esc', 'backspace', 'insert', 'delete', 'home', 'end', 'pageup', 'pagedown', 'up', 'down', 'left', 'right',
  'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12',
];
/** keys that can start a macro */
export const TRIGGER_KEYS: readonly string[] = [...LETTERS, ...DIGITS, ...NAMED];
/** keys a macro can press */
export const OUTPUT_KEYS: readonly string[] = [
  ...TRIGGER_KEYS, 'sysrq', 'mute', 'volumedown', 'volumeup', 'playpause', 'nextsong', 'previoussong',
];

/** US layout: character -> keyd key sequence */
const CHAR: Record<string, string> = { ' ': 'space', '\n': 'enter', '\t': 'tab' };
for (const c of LETTERS) {
  CHAR[c] = c;
  CHAR[c.toUpperCase()] = `S-${c}`;
}
DIGITS.forEach((d, i) => {
  CHAR[d] = d;
  CHAR['!@#$%^&*()'[i]] = `S-${d}`;
});
NAMED.slice(0, 11).forEach((name, i) => {
  CHAR["-=[]\\;'`,./"[i]] = name;
  CHAR['_+{}|:"~<>?'[i]] = `S-${name}`;
});

/** keyd truncates expressions at 512 bytes, including "layer.key = ". */
export const MAX_EXPRESSION = 480;
export const MAX_DELAY = 5000;
export const MAX_MACROS = 100;

function stepTokens(step: Step): string[] {
  if (step.type === 'text')
    return Array.from(step.text.replace(/\r\n?/g, '\n'), (c) => {
      const seq = Object.hasOwn(CHAR, c) ? CHAR[c] : undefined;
      if (!seq) throw new MacroError(`Can't type "${c}": only US keyboard characters are supported`);
      return seq;
    });
  if (step.type === 'combo') {
    if (!OUTPUT_KEYS.includes(step.key)) throw new MacroError(`Unknown key "${step.key}"`);
    if (!Array.isArray(step.mods)) throw new MacroError('Invalid modifiers');
    if (step.mods.some((m) => !MODS.some(([id]) => id === m))) throw new MacroError('Unknown modifier');
    return [MODS.filter(([m]) => step.mods.includes(m)).map(([m]) => `${m}-`).join('') + step.key];
  }
  if (step.type === 'delay') {
    if (!Number.isInteger(step.ms) || step.ms < 1 || step.ms > MAX_DELAY)
      throw new MacroError(`A delay must be 1 to ${MAX_DELAY} ms`);
    // keyd takes at most 1023 ms per token
    const out = Array<string>(Math.floor(step.ms / 1000)).fill('1000ms');
    if (step.ms % 1000) out.push(`${step.ms % 1000}ms`);
    return out;
  }
  throw new MacroError('Unknown step');
}

/** "macro(...)" for a list of steps; throws MacroError if keyd couldn't take it. */
export function macroExpression(steps: readonly Step[]): string {
  const tokens = steps.flatMap(stepTokens);
  if (!tokens.length) throw new MacroError('The macro is empty');
  const s = `macro(${tokens.join(' ')})`;
  if (s.length > MAX_EXPRESSION)
    throw new MacroError(`The macro is too long for keyd (${s.length} of ${MAX_EXPRESSION} bytes)`);
  return s;
}

/** Validates untrusted JSON and returns a clean list. */
export function parseMacros(value: unknown): Macro[] {
  if (!Array.isArray(value)) throw new MacroError('Expected a list of macros');
  if (value.length > MAX_MACROS) throw new MacroError(`At most ${MAX_MACROS} macros`);
  const seen = new Set<string>();
  return value.map((m) => {
    if (!m || typeof m !== 'object' || !Array.isArray(m.steps)) throw new MacroError('Invalid macro');
    const { layer, key, steps } = m as Macro;
    if (layer !== 'hyper' && layer !== 'main') throw new MacroError('Unknown layer');
    if (!TRIGGER_KEYS.includes(key)) throw new MacroError(`"${key}" can't start a macro`);
    if (reservedKeys(layer).includes(key)) throw new MacroError(`Caps + ${key} is already used by the Caps layer`);
    const id = `${layer}.${key}`;
    if (seen.has(id)) throw new MacroError(`Two macros use ${id}`);
    seen.add(id);
    for (const s of steps) if (!s || typeof s !== 'object' || (s.type === 'text' && typeof s.text !== 'string')) throw new MacroError('Invalid step');
    macroExpression(steps);
    return { layer, key, steps };
  });
}

export function generateConfig(macros: readonly Macro[]): string {
  const used = new Set([...CAPS_LAYER.map(([k]) => k), ...macros.filter((m) => m.layer === 'hyper').map((m) => m.key)]);
  const lines = (layer: Layer) => macros.filter((m) => m.layer === layer).map((m) => `${m.key} = ${macroExpression(m.steps)}`);
  return [
    '# Generated by better_azoth. Changes made here are overwritten.',
    '[ids]',
    'k:0b05:1a83',
    'k:0b05:1a85',
    '',
    '[global]',
    '# a Caps tap longer than this does nothing (Karabiner to_if_alone_timeout)',
    'overload_tap_timeout = 300',
    '# play macros once, even while the key is held',
    'macro_timeout = 3600000',
    '',
    '[main]',
    'capslock = overload(hyper, capslock)',
    ...lines('main'),
    '',
    // Not [hyper:C-M-A-S]: that presses the modifiers as soon as Caps goes down, and a lone Alt can
    // take the focus away from a text field. Unused keys send the whole Hyper combination instead.
    '[hyper]',
    ...CAPS_LAYER.map(([key, action]) => `${key} = ${action}`),
    ...lines('hyper'),
    ...TRIGGER_KEYS.filter((k) => !used.has(k)).map((k) => `${k} = C-M-A-S-${k}`),
    '',
  ].join('\n');
}
