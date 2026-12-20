import { useExercise } from './useExercise';
import { useLayoutEffect, useMemo, useState } from 'react';
import type { Action } from '@asl/engine';
import type { Statics } from '@asl/rules';
import { BoardView } from '../board/BoardView';
import {
  actor,
  advance,
  describe,
  examples,
  finished,
  names,
  hasOrder,
  orderLabels,
  opening,
  options,
  passTrace,
  sides,
  step,
  steps,
  take,
  type Example,
  type Orders,
  type Turn,
} from './rally';
import './prototype.css';
import './rally.css';

const placements = [{ board: 'y', x: 0, y: 0 }];
const hints: Record<string, string> = {
  Reinforcements:
    'Choose a south edge setup for the arriving squads. Placement must be confirmed before either side recovers weapons.',
  Recovery:
    'Choose who attempts recovery. A recovered weapon stays with its new holder for this phase.',
  Repair: 'A repair roll of 6 destroys the weapon.',
  Transfer: 'Choose a new holder in the same location. You can finish without transferring.',
  'Self-rally':
    'Try the leader first to give the squad a chance to rally with help. Only the attacker gets an extra MMC self-rally.',
  'Unit rallies': 'Choose a leader and a broken unit in the same location.',
  'DM removal':
    'Eligible units keep DM by default. Select removals, then finish to apply them at phase end.',
};
export default function RallyPrototype() {
  type Snapshot = {
    example: Example;
    orders: Orders;
    automatic: boolean;
    override: boolean;
    turn?: Omit<Turn, 'engine' | 'state' | 'orders'>;
  };
  const exercise = useExercise(
    'rally',
    useMemo(() => opening('mixed').engine.ruleset.versionHash, []),
    (raw) => {
      const x = raw as Snapshot;
      if (
        !Object.hasOwn(examples, x.example) ||
        !sides.every(
          (side) =>
            Array.isArray(x.orders[side]) &&
            x.orders[side].every((k) => Object.hasOwn(orderLabels, k)),
        ) ||
        typeof x.automatic !== 'boolean' ||
        typeof x.override !== 'boolean'
      )
        throw Error('Invalid Rally exercise');
      if (x.turn) {
        const base = opening(x.example);
        x.turn.actions.reduce((state, a) => base.engine.submit(state, a).state, base.state);
        if (
          !Number.isInteger(x.turn.index) ||
          x.turn.index < -1 ||
          x.turn.index > steps.length * 2 ||
          !x.turn.log.every((l) => typeof l === 'string')
        )
          throw Error('Invalid Rally step');
      }
      return x;
    },
  );
  const saved = exercise.saved;
  const [example, choose] = useState<Example>(saved?.example ?? 'mixed');
  const initial = useMemo(() => opening(example), [example]);
  const [orders, setOrders] = useState<Orders>(saved?.orders ?? { am: [], ge: [] });
  const [turn, setTurn] = useState<Turn | undefined>(() =>
    saved?.turn
      ? {
          ...saved.turn,
          orders,
          engine: initial.engine,
          state: saved.turn.actions.reduce(
            (state, a) => initial.engine.submit(state, a).state,
            initial.state,
          ),
        }
      : undefined,
  );
  const [automatic, setAutomatic] = useState(saved?.automatic ?? false);
  const [override, setOverride] = useState(saved?.override ?? false);
  const [confirm, setConfirm] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  useLayoutEffect(() => {
    const data: Snapshot = { example, orders, automatic, override };
    if (turn) {
      const { index, acted, actions, log, last, handoffs } = turn;
      data.turn = { index, acted, actions, log, last, handoffs };
    }
    exercise.save(data);
  }, [turn, example, orders, automatic, override]);
  const t = turn ?? initial;
  const complete = finished(t);
  const side = actor(t);
  const current = step(t);
  const choices = turn && !complete ? options(t) : [];
  const pending = hasOrder(t) && !override;
  const comparison = useMemo(
    () => [passTrace(initial).handoffs, passTrace({ ...initial, orders }).handoffs],
    [initial, orders],
  );
  const log = t.log.filter((s) => !s.endsWith(' · Empty'));
  const selectedPieces = new Set<string>();
  for (const a of choices) {
    for (const key of ['unit', 'leader', 'to', 'sw']) {
      const p = t.state.pieces[String(a[key])];
      if (p) selectedPieces.add(p.loc.kind === 'held' ? p.loc.by : p.id);
    }
  }
  function update(next: Turn) {
    setTurn(advance(next, automatic));
    setOverride(false);
    setFocus(null);
    setConfirm(false);
  }
  function act(a: Action | 'Done' | 'Standing pass') {
    update(take(t, a));
  }
  function reset() {
    setTurn(undefined);
    setConfirm(false);
    setOverride(false);
    setFocus(null);
  }
  const recent = log.at(-1);
  return (
    <main className="correspondence rally-demo">
      <section style={{ position: 'relative' }}>
        <BoardView
          state={t.state}
          statics={t.engine.statics as Statics}
          placements={placements}
          overlay={{ selectedPieces, selectedHex: focus }}
          animate={false}
          onHexClick={setFocus}
        />
      </section>
      <aside>
        <small>DEMO CROSSROADS · LOCAL EXERCISE</small>
        <p role="status">{exercise.notice}</p>
        {!turn ? (
          <>
            <h2>Rally Phase</h2>
            <label>
              Starting position
              <select
                value={example}
                onChange={(e) => {
                  choose(e.target.value as Example);
                  setConfirm(false);
                  setFocus(null);
                }}
              >
                {Object.entries(examples).map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Americans attack. Both sides act in step order.{' '}
              {example === 'entry'
                ? 'Choose an entry formation before recovery.'
                : 'No reinforcements due.'}
            </p>
            <article>
              <strong>Standing orders · this phase</strong>
              <p>Leave a box clear to decide during play.</p>
              <table>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>US</th>
                    <th>German</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(orderLabels).map(([key, label]) => (
                    <tr key={key}>
                      <th scope="row">{label}</th>
                      {sides.map((s) => (
                        <td key={s}>
                          <label>
                            <input
                              type="checkbox"
                              aria-label={names[s] + ' ' + label}
                              checked={orders[s].includes(key)}
                              onChange={(e) => {
                                setOrders({
                                  ...orders,
                                  [s]: e.target.checked
                                    ? [...orders[s], key]
                                    : orders[s].filter((k) => k !== key),
                                });
                                setConfirm(false);
                              }}
                            />
                          </label>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <label className="run-orders">
                <input
                  type="checkbox"
                  checked={automatic}
                  onChange={(e) => {
                    setAutomatic(e.target.checked);
                    setConfirm(false);
                  }}
                />{' '}
                Apply orders without review
              </label>
            </article>
            <strong>Handoffs if everyone passes</strong>
            <p>
              {comparison[0]} manual · {comparison[1]} with unattended orders. Empty steps skip
              automatically.
            </p>
            {confirm ? (
              <>
                <p role="alert">
                  These orders will commit before you see the next position. You cannot revise them
                  afterward.
                </p>
                <button onClick={() => setConfirm(false)}>Cancel</button>
                <button className="primary" onClick={() => update({ ...initial, orders })}>
                  Confirm orders
                </button>
              </>
            ) : (
              <button
                className="primary"
                onClick={() =>
                  automatic && (orders.ge.length || orders.am.length)
                    ? setConfirm(true)
                    : update({ ...initial, orders })
                }
              >
                Begin Rally
              </button>
            )}
          </>
        ) : (
          <>
            <h2>{complete ? 'Prep Fire ready' : current.title}</h2>
            {!complete && (
              <>
                <strong>
                  {names[side]} · {side === 'am' ? 'Attacker' : 'Defender'}
                </strong>
                <p>
                  {t.index < 0
                    ? 'Setup'
                    : 'Step ' + (Math.floor(t.index / 2) + 1) + ' of ' + steps.length}{' '}
                  · {choices.length} {choices.length === 1 ? 'option' : 'options'}
                </p>
              </>
            )}
            {recent && (
              <article aria-live="polite">
                <small>LAST DECISION</small>
                <p>{recent}</p>
              </article>
            )}
            {complete ? (
              <p>Rally complete. The American player has the next decision.</p>
            ) : pending ? (
              <article>
                <strong>Standing order · {orderLabels[current.title]}</strong>
                <p>Continue to commit this order or revise it before seeing the next step.</p>
                {choices.map((a, i) => (
                  <p key={i}>{describe(t.state, a)}</p>
                ))}
                <button className="primary" onClick={() => act('Standing pass')}>
                  Continue
                </button>
                <button onClick={() => setOverride(true)}>Override</button>
              </article>
            ) : (
              <>
                <p>{hints[current.title]}</p>
                {choices.map((a, i) => (
                  <button className="rally-option" key={i} onClick={() => act(a)}>
                    {describe(t.state, a)}
                  </button>
                ))}
                {t.index >= 0 && (
                  <button className="primary" onClick={() => act('Done')}>
                    Finish {current.title}
                  </button>
                )}
              </>
            )}
            <hr />
            <p>
              {t.handoffs} manual handoffs · {t.log.length - log.length} empty steps skipped
            </p>
            <details open={complete}>
              <summary>Rally log ({t.log.length})</summary>
              {t.log.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </details>
            <button className="ghost" onClick={reset}>
              Reset exercise
            </button>
          </>
        )}
      </aside>
    </main>
  );
}
