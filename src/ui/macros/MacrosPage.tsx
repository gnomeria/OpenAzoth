import { useEffect, useState } from 'preact/hooks';
import { LAYOUT } from '../../devices/azoth/keys';
import {
  CAPS_LAYER, HYPER_PASSTHROUGH, MAX_DELAY, MODS, OUTPUT_KEYS, TRIGGER_KEYS, macroExpression, type Layer, type Mod, type Step,
} from '../../devices/keyd/config';
import { applyMacros, deleteMacro, findMacro, helperState, loadMacros, macros, saveMacro, savingMacros } from '../../state/macros';
import { generateAhk } from '../../devices/ahk/script';
import { t } from '../../i18n';
import { Card, ConfirmButton, Seg } from '../common/controls';

const KEY_UNIT = 46;
const GAP = 5;

/** key cap -> keyd name, where it isn't just the lower-case label */
const CAP_NAMES: Record<string, string> = {
  '`': 'grave', '-': 'minus', '=': 'equal', '[': 'leftbrace', ']': 'rightbrace', '\\': 'backslash', ';': 'semicolon', "'": 'apostrophe',
  ',': 'comma', '.': 'dot', '/': 'slash', Ins: 'insert', Del: 'delete', PgUp: 'pageup', PgDn: 'pagedown',
  '↑': 'up', '↓': 'down', '←': 'left', '→': 'right',
};
/** null for keys that can't start a macro (modifiers, Caps, Fn) */
function triggerName(cap: string): string | null {
  const name = CAP_NAMES[cap] ?? cap.toLowerCase();
  return TRIGGER_KEYS.includes(name) ? name : null;
}

/** KeyboardEvent.code -> keyd name */
const CODE_NAMES: Record<string, string> = {
  Minus: 'minus', Equal: 'equal', BracketLeft: 'leftbrace', BracketRight: 'rightbrace', Backslash: 'backslash', Semicolon: 'semicolon',
  Quote: 'apostrophe', Backquote: 'grave', Comma: 'comma', Period: 'dot', Slash: 'slash', Escape: 'esc', PrintScreen: 'sysrq',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  AudioVolumeMute: 'mute', AudioVolumeUp: 'volumeup', AudioVolumeDown: 'volumedown',
  MediaPlayPause: 'playpause', MediaTrackNext: 'nextsong', MediaTrackPrevious: 'previoussong',
};
function eventKey(e: KeyboardEvent): string | null {
  const name = CODE_NAMES[e.code] ?? e.code.replace(/^(Key|Digit)/, '').toLowerCase();
  return OUTPUT_KEYS.includes(name) ? name : null;
}

/** Adds a recorded key press: plain characters extend the last text step, everything else is a combo. */
function record(steps: Step[], e: KeyboardEvent): Step[] {
  const printable = !e.ctrlKey && !e.altKey && !e.metaKey && /^[ -~]$/.test(e.key);
  if (printable) {
    const last = steps.at(-1);
    if (last?.type === 'text') return [...steps.slice(0, -1), { type: 'text', text: last.text + e.key }];
    return [...steps, { type: 'text', text: e.key }];
  }
  const key = eventKey(e);
  if (!key) return steps;
  const held: [Mod, boolean][] = [['C', e.ctrlKey], ['S', e.shiftKey], ['A', e.altKey], ['M', e.metaKey]];
  return [...steps, { type: 'combo', mods: held.filter(([, on]) => on).map(([m]) => m), key }];
}

function StepEditor({ step, onChange }: { step: Step; onChange: (s: Step) => void }) {
  if (step.type === 'text')
    return (
      <textarea
        aria-label={t('macros.text')}
        placeholder={t('macros.textHint')}
        value={step.text}
        onInput={(e) => onChange({ type: 'text', text: e.currentTarget.value })}
      />
    );
  if (step.type === 'delay')
    return (
      <label>
        <input
          type="number"
          aria-label={t('macros.delay')}
          min={1}
          max={MAX_DELAY}
          value={step.ms}
          onInput={(e) => onChange({ type: 'delay', ms: Number(e.currentTarget.value) })}
        />{' '}
        ms
      </label>
    );
  return (
    <>
      {MODS.map(([m, label]) => (
        <label key={m} class="chk">
          <input
            type="checkbox"
            checked={step.mods.includes(m)}
            onChange={(e) => onChange({ ...step, mods: e.currentTarget.checked ? [...step.mods, m] : step.mods.filter((x) => x !== m) })}
          />
          {label}
        </label>
      ))}
      <select aria-label={t('macros.key')} value={step.key} onChange={(e) => onChange({ ...step, key: e.currentTarget.value })}>
        {OUTPUT_KEYS.map((k) => (
          <option key={k} value={k}>
            {k}
          </option>
        ))}
      </select>
    </>
  );
}

function MacroEditor({ layer, name, onClose }: { layer: Layer; name: string; onClose: () => void }) {
  const saved = findMacro(layer, name);
  const [steps, setSteps] = useState<Step[]>(saved?.steps ?? []);
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) setSteps((s) => record(s, e));
    };
    const stop = () => setRecording(false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', stop);
    };
  }, [recording]);

  let error = '';
  try {
    macroExpression(steps);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const replace = (i: number, s: Step) => setSteps(steps.map((x, j) => (j === i ? s : x)));
  const swap = (i: number) => setSteps(steps.map((x, j) => (j === i - 1 ? steps[i] : j === i ? steps[i - 1] : x)));

  return (
    <Card
      title={t('macros.editing', { key: layer === 'hyper' ? `Caps + ${name}` : name })}
      actions={
        <>
          {saved && (
            <ConfirmButton disabled={savingMacros.value} onConfirm={() => void deleteMacro(layer, name).then((ok) => ok && onClose())}>
              {t('macros.delete')}
            </ConfirmButton>
          )}
          <button onClick={onClose}>{t('macros.close')}</button>
          <button
            class="primary"
            disabled={!!error || recording || savingMacros.value || helperState.value !== 'ready'}
            onClick={() => void saveMacro(layer, name, steps)}
          >
            {t('macros.save')}
          </button>
        </>
      }
    >
      <ol class={`macro-steps ${recording ? 'blocked' : ''}`}>
        {steps.map((s, i) => (
          <li key={i}>
            <div class="row">
              <StepEditor step={s} onChange={(n) => replace(i, n)} />
              <span class="spacer" />
              <button disabled={i === 0} aria-label={t('macros.moveUp')} onClick={() => swap(i)}>
                ↑
              </button>
              <button aria-label={t('macros.removeStep')} onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div class="row">
        <button
          class={recording ? 'danger armed' : ''}
          onClick={(e) => {
            e.currentTarget.blur(); // so recorded Space / Enter can't press this button
            setRecording(!recording);
          }}
        >
          {t(recording ? 'macros.stop' : 'macros.record')}
        </button>
        <button disabled={recording} onClick={() => setSteps([...steps, { type: 'text', text: '' }])}>
          + {t('macros.text')}
        </button>
        <button disabled={recording} onClick={() => setSteps([...steps, { type: 'combo', mods: ['C'], key: 'c' }])}>
          + {t('macros.combo')}
        </button>
        <button disabled={recording} onClick={() => setSteps([...steps, { type: 'delay', ms: 100 }])}>
          + {t('macros.delay')}
        </button>
      </div>
      <p class="hint">{steps.length > 0 && error ? error : t('macros.recordHint')}</p>
    </Card>
  );
}

function TriggerMap({ layer, selected, onSelect }: { layer: Layer; selected: string | null; onSelect: (k: string) => void }) {
  return (
    <div class="kb">
      {LAYOUT.map((row, r) => (
        <div class="r" key={r}>
          {row.map(([cap, w]) => {
            const name = triggerName(cap);
            const fixed = layer === 'hyper' ? CAPS_LAYER.find(([k]) => k === name)?.[2] : undefined;
            const passthrough = layer === 'hyper' && !!name && HYPER_PASSTHROUGH.includes(name);
            const macro = name ? findMacro(layer, name) : undefined;
            const disabled = !name || fixed !== undefined || passthrough;
            return (
              <button
                key={cap}
                class={`k ${macro ? 'mapped' : ''} ${name && selected === name ? 'sel' : ''}`}
                style={{ width: `${w * KEY_UNIT + (w - 1) * GAP}px` }}
                disabled={disabled}
                title={passthrough ? t('macros.passthrough') : fixed !== undefined ? t('macros.fixed') : undefined}
                onClick={() => name && onSelect(name)}
              >
                <span>{cap}</span>
                {(fixed ?? (passthrough ? 'Hyprland' : macro && t('macros.badge'))) && (
                  <span class="to">{fixed ?? (passthrough ? 'Hyprland' : t('macros.badge'))}</span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function exportWindows(): void {
  const url = URL.createObjectURL(new Blob([generateAhk(macros.value)], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'better-azoth.ahk';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MacrosPage() {
  const [layer, setLayer] = useState<Layer>('hyper');
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => void loadMacros(), []);
  const state = helperState.value;

  return (
    <div class="page">
      <h2>{t('macros.title')}</h2>
      <p class="sub">{t('macros.sub')}</p>
      {(state === 'absent' || state === 'setup') && (
        <Card title={t(state === 'absent' ? 'macros.absent' : 'macros.setup')} actions={state === 'setup' && <button onClick={() => void loadMacros()}>{t('macros.recheck')}</button>}>
          <pre class="log macro-cmd">{state === 'absent' ? 'npm start' : 'sudo pacman -S keyd\nsudo ./server/install.sh'}</pre>
        </Card>
      )}
      {(state === 'ready' || state === 'setup') && (
        <>
          <Card
            title={t('macros.trigger')}
            actions={
              <>
                <button title={t('macros.exportHint')} onClick={exportWindows}>
                  {t('macros.export')}
                </button>
                <button disabled={state !== 'ready' || savingMacros.value} onClick={() => void applyMacros()}>
                  {t('macros.apply')}
                </button>
              </>
            }
          >
            <Seg
              options={[['hyper', t('macros.layer.hyper')], ['main', t('macros.layer.main')]]}
              value={layer}
              onChange={(l) => {
                setLayer(l);
                setSelected(null);
              }}
            />
            <TriggerMap layer={layer} selected={selected} onSelect={setSelected} />
            <p class="hint">{t(layer === 'hyper' ? 'macros.hint.hyper' : 'macros.hint.main')}</p>
          </Card>
          {selected && <MacroEditor key={`${layer}.${selected}`} layer={layer} name={selected} onClose={() => setSelected(null)} />}
        </>
      )}
    </div>
  );
}
