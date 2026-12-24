import { expect, it } from 'vitest';
import { ahkKey, generateAhk } from '../src/devices/ahk/script';
import { CAPS_LAYER, OUTPUT_KEYS, TRIGGER_KEYS, type Macro } from '../src/devices/keyd/config';

const lines = (macros: Macro[]) => generateAhk(macros).split('\r\n');

it('has the whole Caps layer and blocks unused keys', () => {
  const out = lines([]);
  expect(out).toContain('*h::Send "{Blind}{Left}"');
  expect(out).toContain('*sc027::Send "{Blind}^{Backspace}"');
  expect(out).toContain('*sc034::return');
  expect(out).toContain('*t::return');
  const layer = out.slice(out.indexOf('#HotIf GetKeyState("CapsLock", "P")'), out.lastIndexOf('#HotIf'));
  expect(layer.filter((l) => l.startsWith('*'))).toHaveLength(TRIGGER_KEYS.length);
  expect(CAPS_LAYER.length).toBeLessThan(TRIGGER_KEYS.length);
});

it('writes macros once, in the right layer, with text escaped', () => {
  const out = lines([
    { layer: 'hyper', key: '1', steps: [{ type: 'combo', mods: ['C', 'S'], key: 'k' }, { type: 'delay', ms: 100 }, { type: 'text', text: 'a ;"`{x}\n' }] },
    { layer: 'main', key: 'f12', steps: [{ type: 'combo', mods: ['M'], key: 'slash' }] },
  ]);
  const i = out.indexOf('*1::');
  expect(out.slice(i, i + 7)).toEqual(['*1::', '{', '    Send "^+{k}"', '    Sleep 100', '    SendText "a `;`"``{x}`n"', '    KeyWait "1"', '}']);
  expect(out.filter((l) => l.startsWith('*1::'))).toHaveLength(1);
  expect(out.indexOf('*F12::')).toBeLessThan(out.indexOf('#HotIf GetKeyState("CapsLock", "P")'));
  expect(out).toContain('    Send "#{sc035}"');
});

it('names every key', () => {
  for (const k of OUTPUT_KEYS) expect(ahkKey(k)).toMatch(/^([a-z0-9]|F\d+|sc0[0-9A-F]{2}|[A-Z][A-Za-z_]+)$/);
});
