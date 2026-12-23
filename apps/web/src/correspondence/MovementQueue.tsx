import { routeDisplays } from './routeDisplay';
import {
  type BoardMove,
  replaceBoardMove,
  splitResumedOrders,
  appendOrder,
  reviewLog,
  planningSession,
  type Group,
} from './planningSession';
import { GameScreen } from '../GameScreen';
import { reviewOverlay, queueOverlay, logLabel, pathLabel, plannedBoard } from './paths';
import { movementHex, MOVEMENT_QUEUE_BYTES, specialHex, validCommands } from '@asl/content';
import { projectMovement, previewSpecial, specialLabel } from '@asl/content';
import { HandoffPanel, preferences } from './HandoffPanel';
import {
  cloneElement,
  type ReactElement,
  type ComponentProps,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { moveState, type ScenarioDef } from '@asl/rules';
import type { Session } from '../game/session';
import type { LoggedEvent, Action, GameState, Engine } from '@asl/engine';
import { type Handoff, parseHandoff } from '@asl/content';
import { BoardView } from '../board/BoardView';
import { openDraft } from './drafts';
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

export type Position = {
  exerciseRun?: string;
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
  replaying?: boolean;
  canResume?: boolean;
  groups?: Group[];
  reviewRoute?: Group & { completed: number };
  prompt?: string;
  responses?: string[];
  snapshot?: { state: GameState };
  confirmedBoard?: GameState;
  playbackBase?: GameState;
  options?: {
    index: number;
    type: string;
    canHandBack?: boolean;
    decl?: { units: string[]; sw: string[]; directors?: string[] };
    sw?: string;
    details?: Record<string, unknown>;
  }[];
  canHandBack?: boolean;
  steps?: { events: LoggedEvent[] }[];
};
function draft(matchId: string, uid: string, v: Position) {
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
            (g.assault !== undefined && typeof g.assault !== 'boolean') ||
            !Array.isArray(g.units) ||
            !g.units.length ||
            g.units.length > 12 ||
            (g.commands !== undefined && !validCommands(g.commands)) ||
            !Array.isArray(g.path) ||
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
  pathLabel(g);
const endOrder = JSON.stringify({ type: 'move.end' });
function matchesStack(group: Group | undefined, stack: ReturnType<typeof moveState>) {
  return (
    !!stack &&
    !!group &&
    group.from === (stack.hex ?? stack.off) &&
    group.units.length === stack.units.length &&
    stack.units.every((id) => group.units.includes(id))
  );
}

interface Props {
  normalBoard?: boolean;
  endMovement?(): string | null;
  boardMove?: { current: BoardMove | undefined };
  matchScreen?: ReactElement<ComponentProps<typeof GameScreen>>;
  mode?: 'closed' | 'saving' | 'open';
  committedLog?: LoggedEvent[];
  matchId: string;
  seat: string;
  scenario: ScenarioDef;
  engine: Engine;
  connect: () => Promise<{
    uid: string;
    call: (request: Record<string, unknown>) => Promise<{ data: Position }>;
  }>;
  sampleFor?: (
    board: GameState,
  ) => { name: string; from: string; units: string[]; path: string[] }[];
  onClose?: () => void;
  onDefensePending?(pending: boolean): void;
  signal?: string;
  clock?: string;
}
export default function MovementQueue({
  normalBoard,
  endMovement,
  matchScreen,
  boardMove,
  mode = 'open',
  committedLog,
  matchId,
  seat,
  scenario,
  engine,
  connect,
  sampleFor,
  onClose,
  onDefensePending,
  clock,
  signal,
}: Props) {
  const enabled = mode === 'open';
  const statics = engine.statics as import('@asl/rules').Statics;
  const placements = useMemo(
    () =>
      scenario.boards.map((b) => ({
        ...b,
        x: Number(b.position.split(',')[0]),
        y: Number(b.position.split(',')[1]),
      })),
    [scenario],
  );

  const [view, show] = useState<Position>();
  const [playback, setPlayback] = useState<{
    state: GameState;
    steps: LoggedEvent[][];
    log: LoggedEvent[];
  }>();
  const [playRecorded, setPlayRecorded] = useState(false);
  const [ready, setReady] = useState(false);
  const effectsPlaying = useRef<(() => boolean) | undefined>(undefined);
  const [resolving, setResolving] = useState(false);
  // Give the board a paint before the first action. Live counter slides
  // take 320 ms. Dice and other resolving effects can take longer.
  useEffect(() => {
    if (!ready || resolving || !playback) return;
    const timer = window.setTimeout(() => {
      const [events, ...steps] = playback.steps;
      setPlayback(
        events
          ? {
              state: engine.applyEvents(playback.state, events),
              log: [...playback.log, ...events],
              steps,
            }
          : undefined,
      );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [ready, resolving, playback, engine]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [owner, setOwner] = useState('');
  const [handoff, setHandoff] = useState(() => preferences('demo'));
  const [message, notify] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const [failed, setFailed] = useState(false);
  // Replay alone never confirms a private step.
  useEffect(() => {
    if (!playRecorded) return;
    if (!enabled || failed || !view?.replaying || !view.canReveal) {
      setPlayRecorded(false);
      return;
    }
    if (ready && !busy && !playback && !resolving) void run('reveal');
  }, [playRecorded, enabled, failed, view, ready, busy, playback, resolving]);
  const refreshDue = useRef(false);
  const returning = useRef(false);
  const unsaved = useRef<string | undefined>(undefined);
  const unavailable = 'Browser storage unavailable. Keep this tab open until you send the queue.';
  const positionKey = (v: Position) =>
    JSON.stringify([v.runtime, v.decisionId, v.revision, v.count, v.side]);

  // Continue only from the revision this click authorised or its own
  // successful response. A reload or another tab's edit cancels the chain.
  const [confirming, setConfirming] = useState('');
  useEffect(() => {
    if (!confirming) return;
    if (
      !enabled ||
      failed ||
      view?.stage !== 'review' ||
      view.replaying ||
      confirming !== positionKey(view)
    ) {
      setConfirming('');
      return;
    }
    if (!ready || busy || playback || resolving) return;
    if (view.groups?.length) {
      void run('confirmRemaining', { groups: view.groups, handoff: view.handoff });
    } else if (!view.canReveal) {
      void run('commit');
    } else setConfirming('');
  }, [confirming, enabled, failed, view, ready, busy, playback, resolving]);

  const slot = useRef<ReturnType<typeof draft> | undefined>(undefined);
  async function run(kind = 'read', fields: Record<string, unknown> = {}) {
    // A live listener can deliver the handoff before the callable returns.
    // Keep the last defender response intact even if the mover accepts it.
    if (returning.current) return;
    if (pending.current) {
      if (kind === 'read') refreshDue.current = true;
      return;
    }
    const answering = normalBoard && kind === 'answer';
    if (answering) onDefensePending?.(true);
    const request = generation.current;
    pending.current = true;
    setFailed(false);
    setBusy(true);
    try {
      if (kind === 'submit' && !slot.current?.current())
        throw Error('A different tab edited this draft. Refresh before sending.');
      const { uid, call } = await connect();
      let { data: v } = await call({
        matchId,
        normalBoard: !!normalBoard,
        kind,
        id: crypto.randomUUID(),
        ...(view?.exerciseRun ? { exerciseRun: view.exerciseRun } : {}),
        count: view?.count,
        revision: view?.revision,
        ...fields,
      });
      if (request !== generation.current) return;
      // Entering the defender's queue is explicit consent to begin review.
      // Ordinary match reads and the standalone exercise remain passive.
      if (normalBoard && kind === 'read' && v.side === seat && v.stage === 'unopened') {
        const opened = await call({
          matchId,
          kind: 'open',
          normalBoard: true,
          id: crypto.randomUUID(),
          count: v.count,
          revision: v.revision,
        });
        if (request !== generation.current) return;
        v = opened.data;
      }
      if (view?.exerciseRun && v.exerciseRun !== view.exerciseRun) {
        window.location.reload();
        return;
      }
      if (v.side !== seat) throw Error('Seat mismatch');
      const input = boardMove?.current;
      if (boardMove) boardMove.current = undefined;
      if (v.stage !== 'idle' || (view && positionKey(view) !== positionKey(v))) {
        select('');
        choose('');
        setOriginal(undefined);
      }
      notify('');
      if ((v.snapshot?.state ?? v.confirmedBoard)?.attacker === seat) {
        if (v.stage === 'idle' && unsaved.current === positionKey(v) && slot.current?.current()) {
          notify(unavailable);
          show(v);
          return;
        }
        unsaved.current = undefined;
        const local = draft(v.exerciseRun ?? matchId, uid, v);
        slot.current = local;
        if (local.issue === 'conflict') throw Error('A newer draft exists. Refresh this seat.');
        if (local.issue) {
          local.clear();
          if (kind === 'read') notify('The server position changed. The previous draft expired.');
        }
        setOwner(uid);
        const policy = local.value?.handoff ?? v.handoff ?? preferences(uid);
        let restored =
          v.stage === 'idle' ? (local.value?.groups ?? v.groups ?? []) : (v.groups ?? []);
        const base = v.snapshot?.state ?? v.confirmedBoard;
        // Older handoffs could copy the finished subgroup's End Move
        // onto the resumed stack just before its own orders.
        if (base && restored[0]?.commands?.length === 1 && restored[0].commands[0] === endOrder) {
          const stack = moveState(engine.env(base));
          if (matchesStack(restored[0], stack) && matchesStack(restored[1], stack))
            restored = restored.slice(1);
        }
        if (
          base &&
          restored.some((g) => g.commands?.slice(0, -1).some((key) => key.includes('move.end')))
        ) {
          const preview = previewSpecial(
            engine,
            base,
            restored.flatMap((g) => g.commands ?? []),
          );
          restored = splitResumedOrders(restored, preview.resumed);
        }
        setHandoff(policy);
        setGroups(restored);
        if (input && v.stage === 'idle' && v.turn && v.confirmedBoard) {
          if (input.count !== v.count) notify('The board changed. Choose the move again.');
          else {
            const result = replaceBoardMove(engine, v.confirmedBoard, restored, input.action);
            if (typeof result === 'string') notify(result);
            else if (edit(result.groups, policy, v)) {
              select(result.editing);
              setOriginal(result.original);
            }
          }
        }
      }
      const handedBack =
        v.stage === 'waiting' && (v.snapshot?.state ?? v.confirmedBoard)?.attacker !== seat;
      if (normalBoard && handedBack) {
        returning.current = true;
        onDefensePending?.(true);
      }
      if (kind === 'confirmRemaining') setConfirming(v.stage === 'review' ? positionKey(v) : '');
      if (
        normalBoard &&
        (v.stage === 'defend' ||
          v.stage === 'review' ||
          handedBack ||
          kind === 'confirmRemaining' ||
          (kind === 'read' && v.stage === 'idle' && playback))
      ) {
        const base = view ? board : v.playbackBase;
        const target = v.snapshot?.state ?? v.confirmedBoard;
        if (base && target && target.seq > base.seq && (kind !== 'read' || !view)) {
          const steps = (v.steps ?? [])
            .map((step) => step.events.filter((e) => e.seq > base.seq))
            .filter((events) => events.length);
          if (steps[0]?.[0]?.seq === base.seq + 1 && steps.at(-1)?.at(-1)?.seq === target.seq)
            setPlayback({
              state: base,
              steps,
              log: view ? log : reviewLog(base.seq, committedLog),
            });
        }
      } else {
        setPlayback(undefined);
        setReady(false);
      }
      show(v);
      return v;
    } catch (e) {
      if (request !== generation.current) return;
      setFailed(true);
      if (kind === 'confirmRemaining') {
        notify(
          'Could not confirm the remaining orders. Refresh the position or edit the remaining moves.',
        );
      } else if (kind === 'withdraw' || kind === 'requestWithdrawal') {
        notify(
          'Could not withdraw the queue. Refresh this seat. Once the defender acts, withdrawal closes.',
        );
      } else notify((e as Error).message);
    } finally {
      if (request === generation.current) {
        pending.current = false;
        if (answering && !returning.current) onDefensePending?.(false);
        setBusy(false);
        if (refreshDue.current) {
          refreshDue.current = false;
          void run();
        }
      }
    }
  }
  useEffect(() => {
    if (!enabled) {
      generation.current++;
      if (mode === 'closed' && boardMove) boardMove.current = undefined;
      returning.current = pending.current = refreshDue.current = false;
      slot.current = undefined;
      unsaved.current = undefined;
      show(undefined);
      setPlayback(undefined);
      setReady(false);
      setGroups([]);
      select('');
      choose('');
      setOriginal(undefined);
      setBusy(false);
      setFailed(false);
      return;
    }
    const refresh = () => void run();
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [enabled, enabled ? signal : undefined]);
  function edit(next: Group[], policy = handoff, position = view) {
    if (
      next.length > 12 ||
      new TextEncoder().encode(JSON.stringify(next)).byteLength > MOVEMENT_QUEUE_BYTES
    ) {
      notify('A queue can contain up to 12 groups and 64 KiB of orders.');
      return;
    }
    const status = slot.current?.save({ groups: next, handoff: policy });
    if (!status || status === 'conflict') {
      notify('Draft changed or unavailable. Refresh this seat.');
      return;
    }
    unsaved.current = status === 'unavailable' && position ? positionKey(position) : undefined;
    notify(unsaved.current ? unavailable : '');
    setHandoff(policy);
    setGroups(next);
    return true;
  }
  const board = view?.snapshot?.state ?? view?.confirmedBoard;
  const mover = board?.attacker === seat;
  const handingBack = enabled && normalBoard && !mover && view?.stage === 'waiting';
  useEffect(() => {
    if (!handingBack || !ready || busy || playback || resolving || !onClose) return;
    // Pixi effects and the last roll can outlast the engine's reveal.
    // Require a quiet interval, including any delayed hits and counter fades.
    let quietSince = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      if (effectsPlaying.current?.()) quietSince = now;
      else if (now - quietSince >= 750) {
        window.clearInterval(timer);
        onClose();
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [handingBack, ready, busy, playback, resolving, onClose]);
  const sample = useMemo(
    () => (mover && board && sampleFor ? sampleFor(board) : []),
    [mover, board, sampleFor],
  );
  const atStart =
    sample.length > 0 &&
    sample.every((g) =>
      g.units.every((id) => {
        const loc = board?.pieces[id]?.loc;
        return movementHex(loc) === g.from;
      }),
    );
  const [source, choose] = useState('');
  const [editing, setEditing] = useState('');
  const [focus, setFocus] = useState('');
  const [resumeCurrent, setResumeCurrent] = useState(false);
  function select(id: string) {
    setResumeCurrent(false);
    setFocus('');
    setEditing(id);
  }
  const [original, setOriginal] = useState<Group>();
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing) editor.current?.scrollIntoView({ block: 'nearest' });
  }, [editing]);
  const selected = groups.find((g) => g.id === editing);
  function trimPath(length: number) {
    edit(groups.map((g) => (g === selected ? { ...g, path: g.path.slice(0, length) } : g)));
  }
  const active = board && mover && view?.stage === 'idle' ? moveState(engine.env(board)) : null;
  const ongoing = active?.units.length && (active.hex || active.off) ? active : null;
  const needsCurrent = !!ongoing && !matchesStack(groups[0], ongoing);
  const continueFirst = needsCurrent && !!groups[0]?.commands;
  // An ended subgroup becomes editable just before its end order. Later
  // subgroups keep their orders but are not projected as already moved.
  const editEnd = selected?.commands?.at(-1) === endOrder;
  const special = useMemo(
    () =>
      groups[0]?.commands
        ? groups
            .slice(0, selected ? groups.indexOf(selected) + 1 : undefined)
            .flatMap((g) =>
              editEnd && g === selected ? g.commands!.slice(0, -1) : (g.commands ?? []),
            )
        : undefined,
    [groups, selected, editEnd],
  );
  function stepBack(group: Group) {
    const commands = group.commands!.slice();
    // Edit orders projects infantry immediately before the automatic end.
    // Undo the order the mover sees, keeping the end for later groups.
    const index = commands.length - (editEnd && commands.length > 1 ? 2 : 1);
    commands.splice(index, 1);
    if (!commands.length || (index === 0 && group.commands![0]!.includes('"move.start"')))
      return trimOrders(group, 0);
    edit(groups.map((g) => (g === group ? { ...group, commands } : g)));
  }
  function trimOrders(group: Group, length: number) {
    const commands = group.commands!.slice(0, length);
    if (
      edit(
        commands.length
          ? groups.map((g) => (g === group ? { ...g, commands } : g))
          : groups.filter((g) => g !== group),
      )
    )
      select(commands.length && group !== groups.at(-1) ? group.id : '');
  }
  const incomplete = !special && groups.some((g, i) => !g.path.length && !(i === 0 && ongoing));
  const candidates = Object.values(board?.pieces ?? {}).filter(
    (p) =>
      p.side === seat &&
      movementHex(p.loc) === source &&
      ['squad', 'hs', 'crew', 'leader'].includes(statics.counters[p.defId]?.kind ?? '') &&
      !p.tags['broken'] &&
      !p.tags['pinned'] &&
      !p.tags['moved'] &&
      p.tags['fire'] !== 'prep' &&
      !groups.some((g) => g.units.includes(p.id)),
  );
  function add(units: string[]) {
    const id = crypto.randomUUID();
    edit([...groups, { id, from: source, path: [], units, doubleTime: false }]);
    select(id);
    choose('');
  }
  function reorder(i: number, offset: number) {
    const copy = groups.slice();
    copy.splice(i + offset, 0, ...copy.splice(i, 1));
    edit(copy);
  }
  const paused = view?.withdrawal === 'pending';
  const idle = view?.stage === 'idle' && view.turn && !playback;
  const editingIndex = idle && selected ? groups.indexOf(selected) : undefined;
  const projected = useMemo(
    () =>
      board &&
      mover &&
      !special &&
      groups.length &&
      (idle || (!normalBoard && view?.stage === 'waiting'))
        ? plannedBoard(board, groups, editingIndex)
        : undefined,
    [board, mover, special, groups, idle, view?.stage, editingIndex, normalBoard],
  );
  const preview = useMemo(
    () =>
      idle && mover && board && !groups[0]?.commands
        ? projectMovement(engine, board, groups)
        : undefined,
    [idle, mover, engine, board, groups],
  );
  const orders = useMemo(
    () =>
      (idle || special) &&
      mover &&
      board &&
      (special || (!groups.length && ['asl-sk3', 'asl-sk4'].includes(board.rulesetId)))
        ? previewSpecial(
            engine,
            board,
            !idle && normalBoard ? (groups[0]?.commands ?? []) : (special ?? []),
          )
        : null,
    [idle, mover, board, engine, special, groups, normalBoard],
  );

  const displays = useMemo(() => routeDisplays(groups, board), [groups, board]);
  const focused = groups.find((g) => g.id === focus)?.id;
  const routes = useMemo(
    () => queueOverlay(displays, editingIndex, focused),
    [displays, editingIndex, focused],
  );
  const plan = useMemo(
    () =>
      normalBoard && idle && mover && board
        ? special
          ? continueFirst
            ? board
            : orders?.state
          : needsCurrent
            ? board
            : editingIndex === undefined
              ? preview?.state
              : projectMovement(engine, board, groups, editingIndex).state
        : undefined,
    [
      preview,
      orders,
      normalBoard,
      idle,
      mover,
      board,
      special,
      needsCurrent,
      continueFirst,
      engine,
      groups,
      editingIndex,
    ],
  );
  function close() {
    if (
      !busy &&
      (!unsaved.current ||
        window.confirm('This draft could not be saved. Leave and discard these edits?'))
    )
      onClose?.();
  }
  function renderPanel() {
    const options = normalBoard ? undefined : view?.options;
    return (
      <aside>
        {onClose && !(normalBoard && (!idle || plan)) && (
          <button className="ghost" disabled={busy} onClick={close}>
            Back to match
          </button>
        )}
        <small>
          {scenario.title}
          {clock && ' · ' + clock}
          {sampleFor ? ' · Firebase emulators' : ''}
        </small>
        <h2>
          {scenario.sides.find((s) => s.side === seat)?.name} ·{' '}
          {board ? (mover ? 'Movement queue' : 'Defensive review') : 'Movement'}
        </h2>
        {sampleFor && (
          <details className="movement-guide" open>
            <summary>Two-player guide</summary>
            <div>
              {mover
                ? 'Load the sample and send. Try withdrawing before review or requesting consent after opening.'
                : 'Open review and choose a defensive action. Pass to advance or return movement.'}
            </div>
          </details>
        )}
        {projected && (
          <p>
            {editingIndex === undefined
              ? 'Planned destinations'
              : 'Through group ' + (editingIndex + 1)}
            {' · assuming defensive passes'}
          </p>
        )}
        <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
          {(!normalBoard || failed) && (
            <button onClick={() => run()}>{normalBoard ? 'Retry sync' : 'Refresh seat'}</button>
          )}
          {sampleFor && view?.exerciseRun && (
            <button
              className="ghost mini"
              onClick={() => {
                if (
                  window.confirm(
                    'Reset this exercise for both seats? The current queue and moves will be left behind. Both links will still work.',
                  )
                )
                  void run('read', { resetExercise: true });
              }}
            >
              Reset exercise
            </button>
          )}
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
                      {orders &&
                        (special ||
                          orders.options.some(
                            (o) => !normalBoard || o.action.type.startsWith('banzai.'),
                          )) && (
                          <details open={!!special}>
                            <summary>Movement orders</summary>
                            <p>
                              End each unit’s move before starting another. The preview assumes
                              defensive passes.
                            </p>
                            {orders.invalid && (
                              <p role="alert">
                                Review required. Remove the last order or use individual movement.
                              </p>
                            )}
                            {orders.terminal && (
                              <p>
                                Send to resolve this order. Movement returns to you after any
                                defensive response.
                              </p>
                            )}
                            {orders.options
                              .filter((o) => !normalBoard || o.action.type.startsWith('banzai.'))
                              .map(({ key, fields, action }) => (
                                <button
                                  key={key}
                                  onClick={() => {
                                    const active = moveState(engine.env(orders.state));
                                    const unit = String(
                                      action.vehicle ??
                                        action.unit ??
                                        action.leader ??
                                        active?.units[0] ??
                                        '',
                                    );
                                    const from = specialHex(
                                      action,
                                      orders.state,
                                      active?.hex ?? source,
                                    );
                                    const starts =
                                      !active &&
                                      ['vmove.begin', 'vmove.start', 'banzai.declare'].includes(
                                        action.type,
                                      );
                                    const target = starts ? undefined : (selected ?? groups.at(-1));
                                    edit(
                                      target
                                        ? groups.map((g) =>
                                            g === target
                                              ? { ...g, commands: [...g.commands!, key] }
                                              : g,
                                          )
                                        : [
                                            ...groups,
                                            {
                                              id: crypto.randomUUID(),
                                              from,
                                              units: [unit || from],
                                              path: [],
                                              doubleTime: false,
                                              commands: [key],
                                            },
                                          ],
                                    );
                                  }}
                                >
                                  {specialLabel(fields)}
                                </button>
                              ))}
                            {special && !selected && (
                              <button onClick={() => trimOrders(groups.at(-1)!, -1)}>
                                Remove last order
                              </button>
                            )}
                          </details>
                        )}
                      {special && needsCurrent && ongoing && !ongoing.vehicle && (
                        <button
                          onClick={() => {
                            select('');
                            setResumeCurrent(!resumeCurrent);
                          }}
                        >
                          {resumeCurrent
                            ? 'Cancel continuation'
                            : 'Continue current stack at ' +
                              logLabel((ongoing.hex ?? ongoing.off)!)}
                        </button>
                      )}
                      {!special && (
                        <>
                          <p>
                            {selected
                              ? 'Click to add steps or trim below. Right-click the moving stack for Smoke or recovery. Untick units to split the move. Finish the path to add another group.'
                              : plan
                                ? 'Right-click a unit to start. Declare Double Time before the first step. Use the normal board controls for vehicle orders, Smoke and weapon recovery. Send even a single step for review.'
                                : sampleFor
                                  ? 'Select a starting hex to add infantry or load a sample.'
                                  : 'Select a starting hex to add infantry. Use the match board for individual actions.'}
                          </p>
                          {selected ? (
                            <div ref={editor}>
                              <div>
                                {[selected.from, ...selected.path].map((hex, i) => (
                                  <button
                                    key={i}
                                    className="mini"
                                    disabled={i === selected.path.length}
                                    onClick={() => trimPath(i)}
                                  >
                                    {hex.slice(1)}
                                  </button>
                                ))}
                              </div>
                              {!selected.path.length &&
                                !selected.assault &&
                                !(ongoing && selected === groups[0]) && (
                                  <button
                                    onClick={() =>
                                      edit(
                                        groups.map((g) =>
                                          g === selected ? { ...g, doubleTime: !g.doubleTime } : g,
                                        ),
                                      )
                                    }
                                  >
                                    {selected.doubleTime
                                      ? 'Cancel Double Time'
                                      : 'Declare Double Time'}
                                  </button>
                                )}
                              <button
                                disabled={!selected.path.length}
                                onClick={() => trimPath(selected.path.length - 1)}
                              >
                                Remove last step
                              </button>
                              <button disabled={!selected.path.length} onClick={() => trimPath(0)}>
                                Clear path
                              </button>
                              {original?.id === selected.id ? (
                                <button
                                  onClick={() => {
                                    edit(groups.map((g) => (g === selected ? original : g)));
                                    select('');
                                  }}
                                >
                                  Cancel edits
                                </button>
                              ) : (
                                <button
                                  onClick={() => {
                                    if (edit(groups.filter((g) => g !== selected))) select('');
                                  }}
                                >
                                  Cancel path
                                </button>
                              )}
                              <button onClick={() => select('')}>Finish path</button>
                            </div>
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
                          {incomplete && (
                            <p>Plot a destination for each new group before sending.</p>
                          )}
                          {needsCurrent && ongoing && !ongoing.vehicle && !selected && (
                            <button
                              onClick={() => {
                                const id = crypto.randomUUID();
                                edit([
                                  {
                                    id,
                                    from: (ongoing.hex ?? ongoing.off)!,
                                    units: ongoing.units,
                                    path: [],
                                    doubleTime: ongoing.doubleTime,
                                    ...(ongoing.assault ? { assault: true } : {}),
                                  },
                                  ...groups.filter(
                                    (g) => !g.units.some((id) => ongoing.units.includes(id)),
                                  ),
                                ]);
                                select(id);
                              }}
                            >
                              Continue current stack at {(ongoing.hex ?? ongoing.off)?.slice(1)}
                            </button>
                          )}
                          {atStart && !selected && (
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
                        </>
                      )}
                      <button
                        className="primary"
                        disabled={
                          !groups.length ||
                          incomplete ||
                          !!needsCurrent ||
                          resumeCurrent ||
                          !!orders?.invalid ||
                          (!!special && !!selected)
                        }
                        onClick={() => run('submit', { groups, handoff })}
                      >
                        Send queue
                      </button>
                    </>
                  )}
                  {!normalBoard && view.stage === 'unopened' && (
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
                  {view.canHandBack && (
                    <button
                      onClick={() => run('answer', { action: { type: 'defPass' }, handBack: true })}
                    >
                      Finish defense and hand back
                    </button>
                  )}
                  {options
                    ?.filter((o) => o.type === 'defPass' && o.canHandBack)
                    .map((o) => (
                      <button
                        key={'return' + o.index}
                        onClick={() => run('answer', { option: o.index, handBack: true })}
                      >
                        Finish defense and hand back
                      </button>
                    ))}
                  {options?.map((o) => {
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
                      {view.responses?.length ? (
                        <p role="status">{logLabel(view.responses.at(-1)!)}</p>
                      ) : null}
                      {normalBoard && view.replaying && <p>Replaying recorded movement.</p>}
                      {normalBoard && !view.replaying && !!view.groups?.length && (
                        <p>
                          Remaining movement awaits your confirmation. Confirmed steps enter match
                          history. Any moves still needing a defensive decision go to the defender.
                        </p>
                      )}
                      {normalBoard && view.replaying && view.canReveal && (
                        <button onClick={() => setPlayRecorded(true)}>
                          Play recorded movement
                        </button>
                      )}
                      {view.canReveal && (
                        <button onClick={() => run('reveal')}>
                          {view.replaying
                            ? 'Replay next'
                            : normalBoard
                              ? 'Confirm next step'
                              : 'Reveal next'}
                        </button>
                      )}
                      {normalBoard &&
                        !view.replaying &&
                        !!view.groups?.length &&
                        !!view.responses?.length && (
                          <button onClick={() => setConfirming(positionKey(view))}>
                            Confirm remaining moves
                          </button>
                        )}
                      {!!view.responses?.length && (!view.canReveal || view.canResume) && (
                        <button onClick={() => run('commit')}>
                          {normalBoard
                            ? view.canReveal || groups.length > 0
                              ? 'Edit remaining moves'
                              : 'Finish review'
                            : view.canReveal
                              ? 'Resume here'
                              : 'Accept exchange'}
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
              {mover &&
                groups.map((g, i) => {
                  const route = displays[i]!;
                  const showing = focused === g.id;
                  const color = '#' + routes.palette[i]!.toString(16).padStart(6, '0');
                  return (
                    <article
                      key={g.id}
                      className={route.splitFrom ? 'split-route' : undefined}
                      style={{ borderColor: showing ? color : undefined }}
                    >
                      <button
                        type="button"
                        className="queue-route"
                        aria-pressed={showing}
                        onClick={() => setFocus(showing ? '' : g.id)}
                      >
                        {route.splitFrom && (
                          <small>
                            ↳ Split from #{route.splitFrom} at {logLabel(g.from)}
                          </small>
                        )}
                        <strong>
                          <span style={{ color }}>{i + 1}.</span> {route.title}
                        </strong>
                        {preview?.labels[i] && <span> · {preview.labels[i]}</span>}
                        <span className="route-parts">
                          {route.parts.map(({ kind, text }, j) => (
                            <span
                              key={j}
                              className={kind === 'action' ? 'route-action' : undefined}
                            >
                              {kind === 'step' && '→ '}
                              {text}
                            </span>
                          ))}
                        </span>
                      </button>
                      {idle && (
                        <div>
                          {g.commands && selected === g ? (
                            <>
                              <button className="mini" onClick={() => stepBack(g)}>
                                Step Back
                              </button>
                              <button className="mini" onClick={() => select('')}>
                                Finish editing
                              </button>
                            </>
                          ) : (
                            <button
                              className="mini"
                              disabled={selected === g}
                              onClick={() => {
                                setOriginal(g);
                                select(g.id);
                                choose('');
                              }}
                            >
                              {g.commands ? 'Edit orders' : 'Edit path'}
                            </button>
                          )}
                          {(!g.commands || !selected) && i > (ongoing ? 1 : 0) && (
                            <button className="mini" onClick={() => reorder(i, -1)}>
                              Earlier
                            </button>
                          )}
                          {!g.commands && (!ongoing || i > 0) && i + 1 < groups.length && (
                            <button className="mini" onClick={() => reorder(i, 1)}>
                              Later
                            </button>
                          )}
                          <button
                            className="mini"
                            onClick={() =>
                              g.commands ? trimOrders(g, 0) : edit(groups.filter((_, j) => j !== i))
                            }
                          >
                            Remove group
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
            </>
          )}
        </fieldset>
        <p role="status">{busy ? 'Updating…' : message}</p>
        {view?.responses?.slice(0, view.stage === 'review' ? -1 : undefined).map((line, i) => (
          <p key={i}>{logLabel(line)}</p>
        ))}
        {!normalBoard &&
          view?.steps
            ?.flatMap((s) => s.events)
            .filter((e) => e.type === 'dice.rolled' || e.type === 'sk1.check')
            .map(({ payload }, i) => {
              const p = payload as { label?: string; dice?: number[]; outcome?: string };
              return (
                <p key={i}>
                  {p.label && logLabel(p.label)} {p.dice?.join('+')} {p.outcome}
                </p>
              );
            })}
      </aside>
    );
  }
  const log = useMemo(
    () => reviewLog(board?.seq ?? 0, committedLog, view?.steps),
    [view?.steps, committedLog, board?.seq],
  );
  if (matchScreen && mode === 'closed') return matchScreen;
  if (matchScreen && (!enabled || !view)) {
    // The confirmed board is ready before the private orders. Keep its phase
    // animation running while the read is in flight, including on retry.
    return cloneElement(matchScreen, {
      movementQueue: {
        pending: true,
        readOnly: true,
        button: failed ? renderPanel() : <span role="status">Loading movement queue…</span>,
      },
    });
  }
  if (normalBoard && board && view && !idle) {
    const defend = view.stage === 'defend' && view.turn && !paused && !playback;
    const canEndPhase =
      !!endMovement &&
      !busy &&
      !playback &&
      !resolving &&
      view.stage === 'review' &&
      view.turn &&
      !view.canReveal &&
      !groups.length &&
      !!view.responses?.length &&
      view.count === matchScreen?.props.session.actionCount &&
      engine.currentDecision(board)?.kind === 'phase';
    const check: Session['check'] = (action) => {
      if (canEndPhase && action.type === 'endPhase') return null;
      const decision = engine.currentDecision(board);
      if (!defend || decision?.owner !== seat) return 'Waiting for review.';
      const reason = engine.validate(board, {
        ...action,
        side: seat,
        decisionId: decision.id,
      } as Action);
      return reason ? String(reason) : null;
    };
    // Stay mounted across reveals. Only the seat's redacted prefix drives Live effects.
    const session: Session = {
      state: playback?.state ?? board,
      engine,
      log: playback?.log ?? log,
      mySide: seat,
      actionCount: 0,
      replayError: null,
      canUndo: false,
      undo() {},
      check,
      act(action) {
        if (pending.current) return 'Updating…';
        const error = check(action);
        if (canEndPhase && action.type === 'endPhase') {
          void run('commit').then((done) => {
            if (done?.stage === 'idle' && done.count === view.count && !done.groups?.length) {
              const reason = endMovement?.();
              if (reason) notify(reason);
            }
          });
          return null;
        }
        if (!error) void run('answer', { action });
        return error;
      },
    };
    return (
      <GameScreen
        onResolvingChange={setResolving}
        key={paused ? 'paused' : mover && view.stage === 'waiting' ? 'waiting' : 'exchange'}
        scenario={scenario}
        session={session}
        viewKey={matchId}
        quitLabel="Back to match"
        onQuit={close}
        movementQueue={{
          onBoardReady: (playing) => {
            effectsPlaying.current = playing;
            setReady(true);
          },
          canEndPhase,
          pending: !defend,
          readOnly: !defend,
          plan:
            mover && focused
              ? routes
              : mover && view.reviewRoute
                ? reviewOverlay(view.reviewRoute)
                : mover && orders
                  ? { arrows: orders.steps }
                  : undefined,
          button: handingBack ? (
            <span role="status">Returning to the match…</span>
          ) : playback || playRecorded || confirming ? (
            <div role="status">
              {confirming && !playback ? 'Confirming remaining moves…' : 'Playing movement…'}
              {playRecorded && (
                <button onClick={() => setPlayRecorded(false)}>Pause after step</button>
              )}
            </div>
          ) : (
            <div className="correspondence queue-panel">{renderPanel()}</div>
          ),
        }}
      />
    );
  }
  if (plan) {
    const session = planningSession(
      engine,
      plan,
      selected,
      (group) => {
        if (pending.current) return 'Updating…';
        if (group) {
          const saved = edit(
            selected ? groups.map((g) => (g === selected ? group : g)) : [...groups, group],
          );
          if (!saved) return 'Could not update this draft.';
        }
        select(group?.id ?? '');
        return null;
      },
      {
        sequence: !!special || !!needsCurrent,
        append(action) {
          if (
            pending.current ||
            !board ||
            (!continueFirst && (orders?.terminal || orders?.invalid))
          )
            return 'Review the last order.';
          if (continueFirst && ongoing) {
            const group: Group = {
              id: crypto.randomUUID(),
              from: (ongoing.hex ?? ongoing.off)!,
              units: ongoing.units,
              commands: [JSON.stringify(action)],
              path: [],
              doubleTime: false,
            };
            if (!edit([group, ...groups])) return 'Could not update this draft.';
            select(action.type === 'move.end' ? '' : group.id);
            return null;
          }
          const moving = moveState(engine.env(plan));
          // A CE/BU change can precede the vehicle's first MP. Keep it
          // with that vehicle even when another stack was plotted first.
          const target = selected ?? groups.at(-1);
          const sameVehicle = !!action.vehicle && target?.units[0] === action.vehicle;
          const followsCrewChange =
            sameVehicle &&
            target?.commands?.length === 1 &&
            target.commands[0]!.includes('"vmove.ce"');
          const starts =
            !moving &&
            (action.type === 'move.start' ||
              (action.type === 'vmove.ce' && !sameVehicle) ||
              (['vmove.begin', 'vmove.start'].includes(String(action.type)) && !followsCrewChange));
          if (starts && selected) return 'Finish editing before starting another group.';
          const units = moving?.units ??
            (action.units as string[] | undefined) ?? [String(action.vehicle)];
          const loc = plan.pieces[units[0]!]?.loc;
          const from = movementHex(loc) ?? moving?.hex ?? moving?.off;
          const newGroup = starts || !groups.length;
          if (newGroup && !from) return 'Start movement on the board.';
          if (editEnd && action.type === 'move.end') {
            select('');
            return null;
          }
          const targetGroup = editEnd
            ? { ...selected!, commands: selected!.commands!.slice(0, -1) }
            : selected;
          const next = appendOrder(
            editEnd ? groups.map((g) => (g === selected ? targetGroup! : g)) : groups,
            targetGroup,
            !!active,
            action,
            newGroup
              ? { id: crypto.randomUUID(), from: from!, units, path: [], doubleTime: false }
              : undefined,
          );
          if (!next) return 'Cannot add this order.';
          const through = selected ? groups.indexOf(selected) + 1 : next.length;
          const preview = previewSpecial(
            engine,
            board,
            next.slice(0, through).flatMap((g) => g.commands!),
          );
          if (preview.invalid) return 'Resolve the previous orders first.';
          if (editEnd && !preview.terminal && moveState(engine.env(preview.state)))
            next[through - 1]!.commands!.push(endOrder);
          const separated = splitResumedOrders(next, preview.resumed);
          if (!edit(separated)) return 'Could not update this draft.';
          if (
            action.type === 'move.end' ||
            action.type === 'vmove.end' ||
            (!editEnd && through === next.length)
          )
            select('');
          setOriginal(undefined);
          return null;
        },
      },
    );
    const canEndPhase =
      !!endMovement &&
      !busy &&
      !groups.length &&
      !selected &&
      view?.count === matchScreen?.props.session.actionCount &&
      engine.currentDecision(plan)?.kind === 'phase';
    if (canEndPhase) {
      const planAction = session.act;
      session.act = (action) => (action.type === 'endPhase' ? endMovement!() : planAction(action));
    }
    if (committedLog) session.log = committedLog.filter((e) => e.seq <= (board?.seq ?? 0));
    return (
      <GameScreen
        scenario={scenario}
        session={session}
        viewKey={matchId}
        quitLabel="Back to match"
        onQuit={close}
        movementQueue={{
          pending: true,
          canEndPhase,
          button: <div className="correspondence queue-panel">{renderPanel()}</div>,
          readOnly: !continueFirst && (!!orders?.terminal || !!orders?.invalid),
          plan: routes,
        }}
      />
    );
  }
  return (
    <main className="correspondence">
      <section style={{ position: 'relative' }}>
        {board && (
          <BoardView
            state={idle && special && orders ? orders.state : (projected ?? board)}
            statics={statics}
            placements={placements}
            overlay={
              mover
                ? {
                    ...(idle && selected
                      ? {
                          selectedHex: selected.path.at(-1) ?? selected.from,
                          selectedPieces: new Set(selected.units),
                        }
                      : {}),
                    badges: routes.badges,
                    arrows: routes.arrows,
                  }
                : view?.prompt
                  ? { selectedHex: view.prompt }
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
      {renderPanel()}
    </main>
  );
}
