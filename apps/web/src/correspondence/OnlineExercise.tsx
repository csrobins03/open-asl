import { HandoffPanel, preferences } from './HandoffPanel';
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
import { pauseBefore, queueExercise, type Handoff, parseHandoff, staticsFor } from '@asl/content';
import { BoardView } from '../board/BoardView';
import { openDraft } from './drafts';
import { crossroads } from './exchange';
import './prototype.css';

const actionNames: Record<string, string> = {
  'defFire.ordnance': 'Ordnance',
  'defFire.pf': 'Panzerfaust',
  reactionFire: 'Reaction fire',
  defSmoke: 'Smoke',
  defMotion: 'Attempt Motion',
  'defMotion.turn': 'Turn hull',
  'defMotion.turret': 'Turn turret',
  'defMotion.done': 'Finish facing',
  'conceal.drop': 'Drop concealment',
};
function defenseLabel(type: string, details: Record<string, unknown>, board?: GameState) {
  const parts = [actionNames[type] ?? type];
  for (const [key, v] of Object.entries(details)) {
    for (const value of Array.isArray(v) ? v : [v]) {
      const p = typeof value === 'string' ? board?.pieces[value] : undefined;
      if (p) {
        const loc = p.loc.kind === 'held' ? board?.pieces[p.loc.by]?.loc : p.loc;
        parts.push((loc?.kind === 'hex' ? loc.hex.slice(1) + ' ' : '') + p.defId);
      } else if (typeof value === 'boolean') {
        if (value) parts.push(key);
      } else
        parts.push(typeof value === 'number' ? key.toUpperCase() + ' ' + value : String(value));
    }
  }
  return parts.join(' · ');
}
type Group = { id: string; units: string[]; from: string; path: string[]; doubleTime: boolean };
type Position = {
  handoff?: Handoff;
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
    details?: Record<string, unknown>;
  }[];
  steps?: {
    events: { type: string; payload: { label?: string; dice?: number[]; outcome?: string } }[];
  }[];
};
const params = new URLSearchParams(location.search);
const matchId = params.get('match') ?? '',
  seat = params.get('seat') ?? '';
const kit = params.get('kit') ?? 'sk1';
const exercise = queueExercise(kit);
const statics = staticsFor(exercise.scenario);
const placements = [{ board: exercise.scenario.boards[0]!.board, x: 0, y: 0 }];

// Isolate the two test seats from the normal app's persistent Auth session.
async function connect() {
  if (
    !import.meta.env.DEV ||
    import.meta.env.VITE_USE_EMULATORS === 'false' ||
    !/^queue-[a-f0-9-]{36}$/.test(matchId) ||
    !['am', 'ge', 'ja'].includes(seat)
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
    (data) => {
      const saved = data as { groups: Group[]; handoff: Handoff };
      const raw = Array.isArray(data) ? data : saved.groups;
      if (
        !Array.isArray(raw) ||
        raw.length > 12 ||
        raw.some(
          (g) =>
            typeof g?.id !== 'string' ||
            !g.id ||
            typeof g.from !== 'string' ||
            typeof g.doubleTime !== 'boolean' ||
            !Array.isArray(g.units) ||
            !g.units.length ||
            g.units.length > 12 ||
            !Array.isArray(g.path) ||
            g.path.length > 24 ||
            ![...g.units, ...g.path].every(
              (id) => typeof id === 'string' && id.length > 0 && id.length <= 100,
            ),
        )
      )
        throw Error();
      return {
        groups: raw as Group[],
        handoff: Array.isArray(data) ? preferences(uid) : parseHandoff(saved.handoff),
      };
    },
  );
}
const describe = (g: Group) =>
  (g.id.length === 36 ? g.units.map((u) => u.split('.').slice(-2, -1)[0]).join(' + ') : g.id) +
  ' · ' +
  [g.from, ...g.path].map((h) => h.slice(1)).join(' → ');
export default function OnlineExercise() {
  const [view, show] = useState<Position>();
  const [groups, setGroups] = useState<Group[]>([]);
  const [owner, setOwner] = useState('');
  const [handoff, setHandoff] = useState(() => preferences('demo'));
  const [message, notify] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const unsaved = useRef<string | undefined>(undefined);
  const unavailable = 'Browser storage unavailable. Keep this tab open until you send the queue.';
  const positionKey = (v: Position) =>
    JSON.stringify([v.runtime, v.decisionId, v.revision, v.count, v.side]);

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
        if (v.stage === 'idle' && unsaved.current === positionKey(v) && slot.current?.current()) {
          notify(unavailable);
          show(v);
          return;
        }
        unsaved.current = undefined;
        const local = draft(uid, v);
        slot.current = local;
        if (local.issue === 'conflict') throw Error('A newer draft exists. Refresh this seat.');
        if (local.issue) {
          local.clear();
          if (kind === 'read') notify('The server position changed. The previous draft expired.');
        }
        setOwner(uid);
        setHandoff(local.value?.handoff ?? v.handoff ?? preferences(uid));
        setGroups(v.stage === 'idle' ? (local.value?.groups ?? v.groups ?? []) : (v.groups ?? []));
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
  function edit(next: Group[], policy = handoff) {
    const status = slot.current?.save({ groups: next, handoff: policy });
    if (!status || status === 'conflict') {
      notify('Draft changed or unavailable. Refresh this seat.');
      return;
    }
    unsaved.current = status === 'unavailable' && view ? positionKey(view) : undefined;
    notify(unsaved.current ? unavailable : '');
    setHandoff(policy);
    setGroups(next);
  }
  const board = view?.snapshot?.state ?? view?.confirmedBoard;
  const mover = seat === 'am';
  const sample = useMemo(
    () => (mover && board ? (kit === 'sk1' ? crossroads().routes : exercise.sample(board)) : []),
    [mover, board],
  );
  const atStart =
    sample.length > 0 &&
    sample.every((g) =>
      g.units.every((id) => {
        const loc = board?.pieces[id]?.loc;
        return loc?.kind === 'hex' && loc.hex === g.from;
      }),
    );
  const [source, choose] = useState('');
  const [editing, select] = useState('');
  const selected = groups.find((g) => g.id === editing);
  const candidates = Object.values(board?.pieces ?? {}).filter(
    (p) =>
      p.side === seat &&
      p.loc.kind === 'hex' &&
      p.loc.hex === source &&
      !groups.some((g) => g.units.includes(p.id)),
  );
  function add(units: string[]) {
    const id = crypto.randomUUID();
    edit([...groups, { id, from: source, path: [], units, doubleTime: true }]);
    select(id);
    choose('');
  }
  const blocked = !!(board && groups[0]?.path[0] && pauseBefore(board, groups[0].path[0], handoff));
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
            overlay={
              idle && mover && selected
                ? {
                    selectedHex: selected.from,
                    selectedPieces: new Set(selected.units),
                    arrows: selected.path.map((to, i) => ({
                      from: selected.path[i - 1] ?? selected.from,
                      to,
                    })),
                  }
                : {}
            }
            animate={false}
            onHexClick={(hex) => {
              if (!idle || !mover || busy) return;
              if (!selected) choose(hex);
              else edit(groups.map((g) => (g === selected ? { ...g, path: [...g.path, hex] } : g)));
            }}
          />
        )}
      </section>
      <aside>
        <small>{exercise.scenario.title} · Firebase emulators</small>
        <h2>
          {mover ? 'American mover' : seat === 'ja' ? 'Japanese defender' : 'German defender'}
        </h2>
        <details className="movement-guide" open>
          <summary>Two-player guide</summary>
          <div>
            {mover
              ? 'Load the sample and send. Try withdrawing before review or requesting consent after opening.'
              : kit !== 'sk1'
                ? 'Open review and choose a defensive action. Pass to advance or return movement.'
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
                      <HandoffPanel
                        owner={owner}
                        value={handoff}
                        change={(policy) => edit(groups, policy)}
                      />
                      <p>
                        {selected
                          ? 'Select each destination on the board. The server checks movement when sent.'
                          : 'Select a starting hex to add infantry or load a sample.'}
                      </p>
                      {selected ? (
                        <>
                          <button
                            onClick={() =>
                              edit(
                                groups.map((g) =>
                                  g === selected ? { ...g, path: g.path.slice(0, -1) } : g,
                                ),
                              )
                            }
                          >
                            Remove last step
                          </button>
                          <button onClick={() => select('')}>Finish path</button>
                        </>
                      ) : (
                        <>
                          {candidates.map((p) => (
                            <button key={p.id} onClick={() => add([p.id])}>
                              Add {p.defId}
                            </button>
                          ))}
                          {candidates.length > 1 && (
                            <button onClick={() => add(candidates.map((p) => p.id))}>
                              Add stack
                            </button>
                          )}
                        </>
                      )}
                      {blocked && (
                        <p>
                          Residual fire at the first step. Change the path or return conditions
                          before sending.
                        </p>
                      )}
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
                        disabled={!groups.length || blocked}
                        onClick={() => run('submit', { groups, handoff })}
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
                  {view.options
                    ?.filter((o) => o.type === 'defPass')
                    .map((o) => (
                      <button
                        key={'return' + o.index}
                        onClick={() => run('answer', { option: o.index, handBack: true })}
                      >
                        Pass and hand back
                      </button>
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
                            : o.details
                              ? defenseLabel(o.type, o.details, board)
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
                        onClick={() => {
                          select(g.id);
                          choose('');
                        }}
                      >
                        Edit path
                      </button>
                    )}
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
