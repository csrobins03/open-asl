import { useEffect, useMemo, useRef, useState } from 'react';
import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  inMemoryPersistence,
  initializeAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { GameState } from '@asl/engine';
import { DEMO_SCENARIO, staticsFor } from '@asl/content';
import { BoardView } from '../board/BoardView';
import { openDraft } from './drafts';
import { crossroads } from './exchange';
import './prototype.css';

type Group = { id: string; units: string[]; from: string; path: string[]; doubleTime: boolean };
type Position = {
  side: string;
  runtime: string;
  revision: number;
  count: number;
  decisionId: string;
  stage: 'idle' | 'waiting' | 'unopened' | 'defend' | 'review';
  turn: boolean;
  withdrawal?: 'pending' | 'refused';
  reviewStarted?: boolean;
  canReveal?: boolean;
  groups?: Group[];
  prompt?: string;
  responses?: string[];
  snapshot?: { state: GameState };
  confirmedBoard?: GameState;
  options?: {
    index: number;
    type: string;
    decl?: { units: string[]; sw: string[]; directors?: string[] };
    sw?: string;
  }[];
  steps?: {
    events: { type: string; payload: { label?: string; dice?: number[]; outcome?: string } }[];
  }[];
};
const params = new URLSearchParams(location.search);
const matchId = params.get('match') ?? '',
  seat = params.get('seat') ?? '';
const statics = staticsFor(DEMO_SCENARIO);
const placements = [{ board: 'y', x: 0, y: 0 }];

// Isolate the two test seats from the normal app's persistent Auth session.
async function connect() {
  if (
    !import.meta.env.DEV ||
    import.meta.env.VITE_USE_EMULATORS === 'false' ||
    !/^queue-[a-f0-9-]{36}$/.test(matchId) ||
    !['am', 'ge'].includes(seat)
  )
    throw Error('Open a seeded emulator seat link.');
  const app = initializeApp(
    { projectId: 'demo-asl-web', apiKey: 'demo-key' },
    'queue-' + crypto.randomUUID(),
  );
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, location.origin, { disableWarnings: true });
  const { user } = await signInWithEmailAndPassword(
    auth,
    seat + '-' + matchId + '@example.test',
    'demo-only',
  );
  const fn = getFunctions(app, location.origin + '/__fn/demo-asl-web/us-central1');
  return {
    uid: user.uid,
    call: httpsCallable<Record<string, unknown>, Position>(fn, 'correspondenceMovement'),
  };
}
let connection: ReturnType<typeof connect> | undefined;
function draft(uid: string, v: Position) {
  return openDraft(
    {
      uid,
      matchId,
      side: v.side,
      kind: 'movement',
      count: v.count,
      runtime: v.runtime,
      decisionId: v.decisionId,
      revision: v.revision,
    },
    (raw) => {
      if (
        !Array.isArray(raw) ||
        raw.some(
          (g) => typeof g?.id !== 'string' || !Array.isArray(g.units) || !Array.isArray(g.path),
        )
      )
        throw Error();
      return raw as Group[];
    },
  );
}
const describe = (g: Group) =>
  g.id + ' · ' + [g.from, ...g.path].map((h) => h.slice(1)).join(' → ');
export default function OnlineExercise() {
  const [view, show] = useState<Position>();
  const [groups, setGroups] = useState<Group[]>([]);
  const [message, notify] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const slot = useRef<ReturnType<typeof draft> | undefined>(undefined);
  async function run(kind = 'read', fields: Record<string, unknown> = {}) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      if (kind === 'submit' && !slot.current?.current())
        throw Error('A different tab edited this draft. Refresh before sending.');
      const { uid, call } = await (connection ??= connect());
      const { data: v } = await call({
        matchId,
        kind,
        id: crypto.randomUUID(),
        count: view?.count,
        revision: view?.revision,
        ...fields,
      });
      if (v.side !== seat) throw Error('Seat mismatch');
      notify('');
      if (v.side === 'am') {
        const local = draft(uid, v);
        slot.current = local;
        if (local.issue === 'conflict') throw Error('A newer draft exists. Refresh this seat.');
        if (local.issue) {
          local.clear();
          if (kind === 'read') notify('The server position changed. The previous draft expired.');
        }
        setGroups(v.stage === 'idle' ? (local.value ?? v.groups ?? []) : (v.groups ?? []));
      }
      show(v);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    const refresh = () => void run();
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  function edit(next: Group[]) {
    const status = slot.current?.save(next);
    if (status !== 'saved') {
      notify('Draft changed or unavailable. Refresh this seat.');
      return;
    }
    setGroups(next);
  }
  const board = view?.snapshot?.state ?? view?.confirmedBoard;
  const mover = seat === 'am';
  const sample = useMemo(() => (mover ? crossroads().routes : []), [mover]);
  const atStart = sample.every((g) =>
    g.units.every((id) => {
      const loc = board?.pieces[id]?.loc;
      return loc?.kind === 'hex' && loc.hex === g.from;
    }),
  );
  const paused = view?.withdrawal === 'pending';
  const idle = view?.stage === 'idle' && view.turn;
  return (
    <main className="correspondence">
      <section style={{ position: 'relative' }}>
        {board && (
          <BoardView
            state={board}
            statics={statics}
            placements={placements}
            overlay={{}}
            animate={false}
            onHexClick={() => {}}
          />
        )}
      </section>
      <aside>
        <small>Crossroads · Firebase emulators</small>
        <h2>{mover ? 'American mover' : 'German defender'}</h2>
        <details className="movement-guide" open>
          <summary>Two-player guide</summary>
          <div>
            {mover
              ? 'Load the sample and send. Try withdrawing before review or requesting consent after opening.'
              : 'Open review and pass to O7. Try the P5 squad and finish fire. Refresh after the other player acts.'}
          </div>
        </details>
        <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
          <button onClick={() => run()}>Refresh seat</button>
          {view && (
            <>
              <strong>
                {paused ? 'Paused' : view.stage} {view.prompt?.slice(1)}
              </strong>
              {paused ? (
                mover ? (
                  <button onClick={() => run('cancelWithdrawal')}>Cancel request</button>
                ) : (
                  <>
                    <button onClick={() => run('approveWithdrawal')}>Approve withdrawal</button>
                    <button onClick={() => run('refuseWithdrawal')}>Refuse withdrawal</button>
                  </>
                )
              ) : (
                <>
                  {idle && mover && (
                    <>
                      {atStart && (
                        <button
                          onClick={() =>
                            edit(
                              sample.map(({ name, units, from, path }) => ({
                                id: name,
                                units,
                                from,
                                path,
                                doubleTime: true,
                              })),
                            )
                          }
                        >
                          Load sample
                        </button>
                      )}
                      <button
                        className="primary"
                        disabled={!groups.length}
                        onClick={() => run('submit', { groups })}
                      >
                        Send queue
                      </button>
                    </>
                  )}
                  {view.stage === 'unopened' && (
                    <button onClick={() => run('open')}>Open review</button>
                  )}
                  {mover &&
                    view.stage === 'waiting' &&
                    (view.reviewStarted ? (
                      view.withdrawal === 'refused' ? (
                        <p>Withdrawal refused.</p>
                      ) : (
                        <button
                          onClick={() => {
                            if (
                              window.confirm(
                                'Ask your opponent to withdraw this queue?\n' +
                                  groups.map(describe).join('\n'),
                              )
                            )
                              void run('requestWithdrawal', { confirmed: true });
                          }}
                        >
                          Request withdrawal
                        </button>
                      )
                    ) : (
                      <button onClick={() => run('withdraw')}>Withdraw queue</button>
                    ))}
                  {view.options?.map((o) => {
                    const ids = [
                      ...(o.decl?.units ?? []),
                      ...(o.decl?.sw ?? []),
                      ...(o.decl?.directors ?? []),
                    ];
                    const label = ids
                      .map((id) => {
                        const p = board?.pieces[id];
                        return (
                          (p?.loc.kind === 'hex' ? p.loc.hex.slice(1) + ' ' : '') + (p?.defId ?? id)
                        );
                      })
                      .join(' + ');
                    return (
                      <button key={o.index} onClick={() => run('answer', { option: o.index })}>
                        {o.type === 'defPass'
                          ? 'Pass'
                          : o.type === 'defRofDecline'
                            ? 'Give up ROF · ' + o.sw
                            : 'Fire · ' + label}
                      </button>
                    );
                  })}
                  {view.stage === 'review' && (
                    <>
                      {view.canReveal && <button onClick={() => run('reveal')}>Reveal next</button>}
                      {!!view.responses?.length && (
                        <button onClick={() => run('commit')}>
                          {view.canReveal ? 'Resume here' : 'Accept exchange'}
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
              {mover &&
                groups.map((g, i) => (
                  <article key={g.id}>
                    {describe(g)}
                    {idle && (
                      <button
                        className="mini"
                        onClick={() => edit(groups.filter((_, j) => j !== i))}
                      >
                        Remove
                      </button>
                    )}
                  </article>
                ))}
            </>
          )}
        </fieldset>
        <p role="status">{busy ? 'Updating…' : message}</p>
        {view?.responses?.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
        {view?.steps
          ?.flatMap((s) => s.events)
          .filter((e) => e.type === 'dice.rolled' || e.type === 'sk1.check')
          .map(({ payload: p }, i) => (
            <p key={i}>
              {p.label} {p.dice?.join('+')} {p.outcome}
            </p>
          ))}
      </aside>
    </main>
  );
}
