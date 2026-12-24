import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CAPS_LAYER, generateConfig, macroExpression, OUTPUT_KEYS, parseMacros, TRIGGER_KEYS, type Macro } from '../src/devices/keyd/config';

const text = (s: string): Macro['steps'] => [{ type: 'text', text: s }];
const hyper = (key: string, steps = text('x')): Macro => ({ layer: 'hyper', key, steps });

describe('macroExpression', () => {
  it('types shifted and special characters by key name', () => {
    expect(macroExpression(text('Hi (a+b)\\|\n'))).toBe('macro(S-h i space S-9 a S-equal b S-0 backslash S-backslash enter)');
  });
  it('knows every printable ASCII character', () => {
    for (let c = 32; c < 127; c++) expect(() => macroExpression(text(String.fromCharCode(c)))).not.toThrow();
  });
  it('orders modifiers and splits long delays', () => {
    expect(macroExpression([{ type: 'combo', mods: ['S', 'C'], key: 't' }, { type: 'delay', ms: 2500 }])).toBe('macro(C-S-t 1000ms 1000ms 500ms)');
  });
  it('rejects what keyd cannot play', () => {
    expect(() => macroExpression([])).toThrow('empty');
    expect(() => macroExpression(text('é'))).toThrow('US keyboard');
    expect(() => macroExpression(text('a'.repeat(300)))).toThrow('too long');
    expect(() => macroExpression([{ type: 'delay', ms: 0 }])).toThrow('delay');
  });
});

describe('parseMacros', () => {
  it('rejects reserved, duplicate and unknown triggers', () => {
    expect(() => parseMacros([hyper('h')])).toThrow('Caps layer');
    expect(() => parseMacros([hyper('t')])).toThrow('Caps layer');
    expect(() => parseMacros([hyper('1'), hyper('1')])).toThrow('Two macros');
    expect(() => parseMacros([hyper('capslock')])).toThrow("can't start");
    expect(() => parseMacros([hyper('1 = command(id)\n2')])).toThrow("can't start");
    expect(() => parseMacros({})).toThrow();
    expect(() => parseMacros([null])).toThrow();
  });
  it('allows a Caps layer key on its own', () => {
    expect(parseMacros([{ layer: 'main', key: 'h', steps: text('x') }])).toHaveLength(1);
  });
});

describe('Caps layer', () => {
  it('has the same keys and targets as the Karabiner config', () => {
    // copied from karabiner.json; semicolon differs on purpose (see config.ts)
    expect(Object.fromEntries(CAPS_LAYER.map(([k, a]) => [k, a]))).toEqual({
      dot: 'noop', comma: 'noop', space: 'enter', d: 'backspace', k: 'up', j: 'down', h: 'left', l: 'right',
      u: 'home', o: 'end', y: 'pageup', g: 'pagedown', semicolon: 'C-backspace',
    });
  });
});

describe('generateConfig', () => {
  const lines = generateConfig([hyper('1')]).split('\n');
  it('presses no modifiers for Caps alone, only with an unused key', () => {
    expect(lines).toContain('[hyper]');
    expect(lines).toContain('t = C-M-A-S-t');
  });
  it('binds every Caps layer key once', () => {
    const keys = lines.slice(lines.indexOf('[hyper]') + 1).filter(Boolean).map((l) => l.split(' = ')[0]);
    expect(keys.toSorted()).toEqual([...TRIGGER_KEYS].toSorted());
  });
});

describe('root script whitelist', () => {
  const script = readFileSync(new URL('../server/apply-keyd-config', import.meta.url), 'utf8');
  const vars = script.split('\n').filter((l) => /^(seq|allowed)=/.test(l)).join('\n');
  /** same grep as the script: true if every line is allowed */
  const accepted = (input: string) =>
    spawnSync('bash', ['-c', `export LC_ALL=C\n${vars}\n! grep -aqvE "$allowed"`], { input }).status === 0;

  it('accepts everything the generator can produce', () => {
    const all: Macro[] = TRIGGER_KEYS.map((key) => ({
      layer: 'main', key, steps: [...OUTPUT_KEYS.slice(0, 40).map((k) => ({ type: 'combo' as const, mods: ['S' as const], key: k })), { type: 'delay', ms: 5 }],
    }));
    expect(accepted(generateConfig([...all, hyper('1', text('~!@#$%^&*()_+{}|:"<>? aZ09')), hyper('2', [{ type: 'combo', mods: ['C', 'S', 'A', 'M'], key: 'f12' }])]))).toBe(true);
  });
  it.each([
    'a = command(id)', 'a = macro(command(id))', 'a = macro2(1, 1, command(id))', 'include other', '[main]x', '[other]',
    '*', 'k:1234:5678', 'a = macro(b) c = command(id)', 'a = overload(hyper, command(id))', 'a = b\0command(id)', '  a = b', 'command(id)',
  ])('rejects %j', (line) => {
    expect(accepted(`[ids]\n${line}\n`)).toBe(false);
  });
});
