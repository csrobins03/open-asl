import { useMemo, useEffect, useState, useRef } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  parseRally,
  rallyHex,
  type RallyPlan,
  type RallyType,
  type SavedRally,
} from '@asl/content';
import type { Engine, GameState } from '@asl/engine';
import type { ScenarioDef } from '@asl/rules';
import { functions, errorOf } from '../firebase';
import { GameScreen } from '../GameScreen';
import { hexNamer, pieceLabel } from '../game/describe';
import { defenderRallyView, rallyPlanningSession } from './rallyPlanning';
import { openDraft } from './drafts';

const labels: Record<RallyType, string> = {
  'rally.recover': 'Recover weapon',
  'rally.repair': 'Repair weapon',
  'rally.transfer': 'Transfer weapon',
  'rally.rally': 'Leader rally',
  'rally.selfRally': 'Self-rally',
  'rally.dmKeep': 'Keep DM',
  'rally.dmRemove': 'Remove DM',
  'rally.deploy': 'Deploy Marines',
  'rally.recombine': 'Recombine Marines',
  'vehicle.repair': 'Repair vehicle weapon',
};
interface Props {
  uid: string;
  matchId: string;
  side: string;
  engine: Engine;
  state: GameState;
  count: number;
  target: string;
  scenario: ScenarioDef;
}
export function RallyOrders({
  scenario,
  uid,
  matchId,
  side,
  engine,
  state,
  count,
  target,
  close,
  announce,
}: Props & { close: () => void; announce: (message: string) => void }) {
  const [saved, setSaved] = useState<SavedRally>();
  const [plan, setPlan] = useState<RallyPlan>({ orders: [], finish: true });
  const [error, report] = useState('');
  const [busy, setBusy] = useState(false);
  const slot = useRef<ReturnType<typeof openDraft<RallyPlan>> | null>(null);
  const unsaved = useRef(false);
  const call = httpsCallable<Record<string, unknown>, SavedRally>(functions, 'correspondenceRally');
  useEffect(() => {
    let cancelled = false;
    call({ matchId, count, kind: 'read' })
      .then(({ data }) => {
        if (cancelled) return;
        const local = openDraft(
          {
            uid,
            matchId,
            side,
            kind: 'orders',
            count: Number(target),
            runtime: data.runtime,
            decisionId: target,
            revision: data.revision,
          },
          parseRally,
        );
        slot.current = local;
        setSaved(data);
        const restored = local.value ?? parseRally(data);
        setPlan({ ...restored, finish: !!restored.finish });
        if (local.issue)
          report('The previous local draft could not be restored. Showing server orders.');
      })
      .catch((e) => {
        if (!cancelled) report(errorOf(e).message);
      });
    return () => {
      cancelled = true;
    };
  }, [uid, matchId, side, target]);
  function edit(next: RallyPlan) {
    const status = slot.current?.save(next);
    unsaved.current = status !== 'saved';
    report(
      status === 'conflict'
        ? 'Another tab changed this draft. Reopen before submitting.'
        : unsaved.current
          ? 'Storage unavailable. Edits are in memory only.'
          : '',
    );
    setPlan(next);
  }
  async function submit(withdraw = false) {
    const next: RallyPlan = withdraw
      ? { orders: [], finish: true }
      : {
          orders: plan.orders,
          finish: !plan.finish ? false : plan.orders.length ? 'afterOrders' : 'done',
        };
    if (!slot.current?.current()) {
      report('Reopen to load the current draft.');
      return;
    }
    setBusy(true);
    try {
      await call({
        matchId,
        count,
        kind: 'save',
        revision: saved?.revision,
        target,
        plan: next,
      });
      slot.current.clear();
      announce(
        withdraw
          ? 'Rally orders withdrawn.'
          : next.finish === 'done'
            ? 'End Rally submitted.'
            : 'Rally orders submitted.',
      );
      close();
    } catch (e) {
      report(errorOf(e).message);
      setBusy(false);
    }
  }
  const preview = useMemo(() => defenderRallyView(state, side, target), [state, side, target]);
  const session = rallyPlanningSession(engine, preview, plan.orders, (orders) => {
    if (!saved || busy) return 'Wait for Rally orders to load.';
    edit({ ...plan, orders });
    return null;
  });
  function back() {
    if (!busy && (!unsaved.current || window.confirm('Discard unsaved edits?'))) close();
  }
  const env = engine.env(preview);
  const hexLabel = hexNamer(env);
  const name = (id: string) =>
    id === 'ma'
      ? 'Main armament'
      : state.pieces[id]
        ? pieceLabel(env, state.pieces[id])
        : 'Missing counter';
  const invalid = plan.orders.some((g) =>
    g.ids.some((id) => id !== 'ma' && rallyHex(state, id) !== g.hex),
  );
  const panel = (
    <div>
      <h2>Defender Rally · Turn {target}</h2>
      <p className="hint">
        Right-click a hex or counter to queue a Rally action. No rolls or counter changes occur
        here. Submitted orders run in order after the attacker finishes Rally.
      </p>
      {!saved && !error && <p role="status">Loading orders…</p>}
      {error && (
        <p role="alert" className="warn">
          {error}
        </p>
      )}
      {saved && (
        <fieldset disabled={busy} style={{ minWidth: 0, border: 0, padding: 0 }}>
          <p>
            {saved.finish === 'done' ? 'End Rally submitted' : saved.orders.length + ' submitted'} ·
            Edits stay on this device until submitted.
          </p>
          <p role="status">{plan.orders.length} / 16 queued</p>
          <ol>
            {plan.orders.map((g, i) => (
              <li key={i} style={{ overflowWrap: 'anywhere' }}>
                {hexLabel(g.hex)} · {labels[g.type]} · {g.ids.map(name).join(' → ')}
                <div className="buttons">
                  {i > 0 && (
                    <button
                      onClick={() => {
                        const orders = plan.orders.slice();
                        orders.splice(i - 1, 0, ...orders.splice(i, 1));
                        edit({ ...plan, orders });
                      }}
                    >
                      Earlier
                    </button>
                  )}
                  <button
                    onClick={() => edit({ ...plan, orders: plan.orders.filter((_, j) => i !== j) })}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ol>
          {invalid && <p className="warn">Remove orders for missing or moved counters.</p>}
          <label>
            <input
              type="checkbox"
              checked={!!plan.finish}
              onChange={(e) => edit({ ...plan, finish: e.target.checked })}
            />{' '}
            End Rally after queued orders
          </label>
          <p className="hint">
            {plan.finish
              ? 'Skip remaining optional actions. A required decision or invalid order still pauses play.'
              : plan.orders.length
                ? 'Return control to me after these orders.'
                : 'Queue an action or check End Rally to submit.'}
          </p>
          <div className="buttons">
            <button
              className="primary"
              disabled={invalid || (!plan.orders.length && !plan.finish)}
              onClick={() => submit()}
            >
              {plan.orders.length ? 'Submit orders' : 'Submit End Rally'}
            </button>
            {(!!saved.orders.length || saved.finish === 'done') && (
              <button onClick={() => submit(true)}>Withdraw orders</button>
            )}
          </div>
        </fieldset>
      )}
    </div>
  );
  return (
    <GameScreen
      scenario={scenario}
      session={session}
      viewKey={matchId}
      quitLabel="Back to match"
      onQuit={back}
      rallyPlanner={panel}
    />
  );
}
