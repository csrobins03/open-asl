import { localDraft } from '../game/localDraft';
import { defaultHandoff, parseHandoff, type Handoff } from '@asl/content';
import { useState } from 'react';
const labels = {
  reveal: 'Hidden information is revealed',
  break: 'A moving unit breaks',
  pin: 'A moving unit pins',
  elimination: 'A moving unit is eliminated',
  fire: 'Any unit fires',
  residual: 'Before entering new or increased residual fire',
};
const key = (owner: string) => 'asl.handoff.v1.' + owner;
export function preferences(owner: string, fallback = defaultHandoff) {
  try {
    return parseHandoff(JSON.parse(localStorage.getItem(key(owner)) ?? 'null'));
  } catch {
    return { ...fallback };
  }
}
export function HandoffPanel({
  owner,
  value,
  change,
}: {
  owner: string;
  value: Handoff;
  change: (v: Handoff) => void;
}) {
  const [defaults, setDefaults] = useState(() => localDraft(key(owner)));
  const [note, setNote] = useState('');
  function update(v: Handoff) {
    change(v);
    setNote('For this queue');
  }
  return (
    <details className="handoff-settings">
      <summary>When to return movement</summary>
      <p>
        Finish all fire at this expenditure, then return control if any selected condition applies.
        Sending the queue accepts residual fire already on the board.
      </p>
      {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={value[k]}
            onChange={(e) => update({ ...value, [k]: e.target.checked })}
          />
          {labels[k]}
        </label>
      ))}
      <label>
        Minimum FP{' '}
        <select
          disabled={!value.residual}
          value={value.minimumFP}
          onChange={(e) => update({ ...value, minimumFP: Number(e.target.value) })}
        >
          {[1, 2, 4, 6, 8, 12, 16, 20, 24, 30, 36].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <p>
        Stopped counters stay behind. Mobile units continue where legal. A required choice or
        invalid path always returns control.
      </p>
      <button
        className="mini"
        onClick={() => {
          const status = defaults.key === key(owner) ? defaults.write(value) : 'conflict';
          setNote(
            status === 'saved'
              ? 'Saved on this device'
              : status === 'conflict'
                ? 'Defaults changed. Use my defaults to reload.'
                : 'Storage unavailable',
          );
        }}
      >
        Save as my defaults
      </button>
      <button
        className="mini"
        onClick={() => {
          setDefaults(localDraft(key(owner)));
          update(preferences(owner));
        }}
      >
        Use my defaults
      </button>
      <small role="status">{note}</small>
    </details>
  );
}
