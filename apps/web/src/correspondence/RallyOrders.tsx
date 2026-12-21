import { useEffect, useState, useRef } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  parseRally,
  rallyFields,
  rallyHex,
  type RallyPlan,
  type RallyType,
  type SavedRally,
} from '@asl/content';
import type { Engine, GameState } from '@asl/engine';
import { defOf, isWeaponDef } from '@asl/rules';
import { functions, errorOf } from '../firebase';
import { Modal } from '../ui/Modal';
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
}
export function RallyOrders(props: Props) {
  const [open, setOpen] = useState(false);
  const [notice, announce] = useState('');
  return (
    <>
      <button onClick={() => setOpen(true)}>Prepare defender Rally</button>
      {notice && <small role="status">{notice}</small>}
      {open && <Editor {...props} close={() => setOpen(false)} announce={announce} />}
    </>
  );
}
function Editor({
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
  const [hex, pick] = useState('');
  const [type, choose] = useState<RallyType>('rally.rally');
  const [ids, select] = useState<string[]>([]);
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
        setPlan(local.value ?? parseRally(data));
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
  async function submit(next: RallyPlan) {
    if (!slot.current?.current()) {
      report('Reopen to load the current draft.');
      return;
    }
    setBusy(true);
    try {
      await call({ matchId, count, kind: 'save', revision: saved?.revision, target, plan: next });
      slot.current.clear();
      announce(next.orders.length ? 'Rally orders submitted.' : 'Rally orders withdrawn.');
      close();
    } catch (e) {
      report(errorOf(e).message);
      setBusy(false);
    }
  }
  const own = Object.values(state.pieces).filter((p) => p.side === side && rallyHex(state, p.id));
  const hexes = [...new Set(own.map((p) => rallyHex(state, p.id)!))].sort();
  const fields = rallyFields[type];
  const name = (id: string) =>
    id === 'ma'
      ? 'Main armament'
      : (state.pieces[id]?.defId ?? 'Missing counter') + ' (' + id + ')';
  const complete = fields.every((_, i) => ids[i]) && new Set(ids).size === fields.length;
  const invalid = plan.orders.some((g) =>
    g.ids.some((id) => id !== 'ma' && rallyHex(state, id) !== g.hex),
  );
  const types = (Object.keys(labels) as RallyType[]).filter((t) =>
    t === 'vehicle.repair'
      ? ['asl-sk3', 'asl-sk4'].includes(state.rulesetId)
      : !['rally.deploy', 'rally.recombine'].includes(t) || state.rulesetId === 'asl-sk4',
  );
  return (
    <Modal
      title={'Defender Rally · Turn ' + target}
      onClose={
        busy
          ? undefined
          : () => {
              if (!unsaved.current || window.confirm('Discard unsaved edits?')) close();
            }
      }
    >
      <div style={{ overflowY: 'auto', maxHeight: '65vh', padding: '1rem' }}>
        <p>
          Private orders run after the attacker finishes Rally. Each order must still be legal in
          its original hex. Orders for eliminated counters and tasks already completed are skipped.
          Check your private log for reasons. Moved counters or unresolved decisions require manual play.
        </p>
        {error && (
          <p role="alert" className="warn">
            {error}
          </p>
        )}
        {saved && (
          <fieldset disabled={busy} style={{ minWidth: 0, border: 0, padding: 0 }}>
            <p>{saved.orders.length} submitted · Edits stay on this device until submitted.</p>
            <div className="buttons">
              <select
                aria-label="Rally hex"
                value={hex}
                onChange={(e) => {
                  pick(e.target.value);
                  select([]);
                }}
              >
                <option value="">Choose hex</option>
                {hexes.map((h) => (
                  <option key={h}>{h}</option>
                ))}
              </select>
              <select
                aria-label="Order"
                value={type}
                onChange={(e) => {
                  choose(e.target.value as RallyType);
                  select([]);
                }}
              >
                {types.map((t) => (
                  <option key={t} value={t}>
                    {labels[t]}
                  </option>
                ))}
              </select>
            </div>
            {hex &&
              fields.map((field, i) => {
                const weapons = field === 'sw' || field === 'weapon';
                const candidates = Object.values(state.pieces).filter((p) => {
                  if (
                    rallyHex(state, p.id) !== hex ||
                    (p.side !== side &&
                      !(type === 'rally.recover' && weapons && p.loc.kind === 'hex'))
                  )
                    return false;
                  const def = defOf(engine, p);
                  if (weapons)
                    return (
                      isWeaponDef(def) &&
                      (type === 'rally.recover' ? p.loc.kind === 'hex' : p.loc.kind === 'held')
                    );
                  return field === 'vehicle'
                    ? def.kind === 'vehicle'
                    : field === 'leader'
                      ? def.kind === 'leader'
                      : ['squad', 'hs', 'crew', 'leader'].includes(def.kind);
                });
                return (
                  <label key={field} style={{ display: 'block', marginTop: 8 }}>
                    {field === 'sw' ? 'Weapon' : field === 'to' ? 'Recipient' : field}
                    <select
                      style={{ width: '100%' }}
                      value={ids[i] ?? ''}
                      onChange={(e) => {
                        const copy = ids.slice();
                        copy[i] = e.target.value;
                        select(copy);
                      }}
                    >
                      <option value="">Choose counter</option>
                      {field === 'weapon' && <option value="ma">Main armament</option>}
                      {candidates.map((p) => (
                        <option key={p.id} value={p.id}>
                          {name(p.id)}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            <button
              disabled={!hex || !complete || plan.orders.length >= 16}
              onClick={() => {
                edit({ ...plan, orders: [...plan.orders, { type, ids, hex }] });
                select([]);
              }}
            >
              Add order
            </button>
            <ol>
              {plan.orders.map((g, i) => (
                <li key={i} style={{ overflowWrap: 'anywhere' }}>
                  {g.hex} · {labels[g.type]} · {g.ids.map(name).join(' → ')}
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
                      onClick={() =>
                        edit({ ...plan, orders: plan.orders.filter((_, j) => i !== j) })
                      }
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
                checked={plan.finish}
                onChange={(e) => edit({ ...plan, finish: e.target.checked })}
              />{' '}
              Finish if no decisions remain
            </label>
            <div className="buttons">
              <button
                className="primary"
                disabled={invalid || !plan.orders.length}
                onClick={() => submit(plan)}
              >
                Submit orders
              </button>
              {!!saved.orders.length && (
                <button onClick={() => submit({ orders: [], finish: true })}>
                  Withdraw orders
                </button>
              )}
            </div>
          </fieldset>
        )}
      </div>
    </Modal>
  );
}
