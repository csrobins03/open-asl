/**
 * Per-viewer views of an online match (the `views` model).
 *
 * The full state and the recording stay on the server (with the seed in `private/game`). After every action the
 * server writes, for each viewer (each side, and `public` when the match is public), a redacted snapshot of the
 * position (`views/{viewer}`) and that action's events as the viewer may see them (`views/{viewer}/steps/{seq}`).
 * Clients fold nothing and roll nothing: they show the snapshot and use the steps for the log and the dice.
 * `redactState` decides what a viewer sees; `Engine.redactTransition` pairs the events with it. Pure functions: no
 * Firestore here, so they are testable without the emulator.
 *
 * What a view holds must not tell how much happened out of the viewer's sight (A12.1 footnote 18: the referee reports
 * only what the opponent "will be able to see"). So, on top of `redactTransition`:
 * - consecutive `view.patch` events become one patch (their number counted the hidden events behind them);
 * - every event and the snapshot carry the viewer's own sequence, not the real event count;
 * - decision ids are opaque: a keyed hash of the real id (`d<seq+1>`), keyed by the match's secret seed; so is a
 *   moving stack's number (`MoveState.stack`, the event count at the move's start) wherever it stands (`m<n>#<k>`);
 * - a snapshot lists its pieces in a canonical order, stand-ins first, so key order does not tell creation order.
 * None of this changes an event, a state or a recording: only what `views/*` hold.
 */
import { createHmac } from 'node:crypto';
import { deepEqual, diffStates, type Decision, type Engine, type GameState, type LoggedEvent, type Piece, type SideId, type Transition, type ViewPatch } from '@asl/engine';
import { fullViewEvents, nextFullViewMark, redactState, viewMemo, type FullViewMark, type ViewMemo } from '@asl/rules';
import { PUBLIC_VIEWER, type MatchDoc } from '@asl/platform';

export interface ViewSnapshot {
  viewer: string;
  side: SideId | null;
  seq: number;
  /** The viewer's own event sequence at this snapshot (`state.seq`), never the real event count. */
  eventSeq: number;
  state: GameState;
}

export interface ViewStep {
  rallyNotes?: string[];
  automaticReason?: string;
  viewer: string;
  seq: number;
  side: SideId;
  /** The viewer's event sequence before this step: its events are numbered from here (kept for undo). */
  eventSeqBefore: number;
  events: LoggedEvent[];
}

/** Each viewer's event sequence at the snapshot a step starts from (`ViewDoc.eventSeq`). */
export type ViewSeqs = Record<string, number>;

/** Whether a match keeps per-viewer views (new online matches) rather than an open recording the clients replay. */
export const usesViews = (match: Pick<MatchDoc, 'mode' | 'model'>) => match.mode === 'online' && match.model === 'views';

/**
 * Whether commentators follow a match through the served full view (`views/room`) rather than replaying its recording
 * with its seed: a views-model online match where a "?" or a hidden unit can be in play (`roomServed`).
 */
export const usesRoom = (match: Pick<MatchDoc, 'mode' | 'model' | 'roomServed'>) => usesViews(match) && match.roomServed === true;

/** The full view's step for an action: its whole events (no dice generator state) and the mark before it. */
export interface RoomStep {
  seq: number;
  side: SideId;
  events: LoggedEvent[];
  before: FullViewMark;
}

/**
 * What an action gives the commentators' full view: its step (written at once, readable only once released) and the
 * release mark after it (A12.1 footnote 18: held back to the start of the current Player Turn while a "?" or a hidden
 * unit is in play).
 */
export function roomStepOf(before: GameState, t: Transition, seq: number, side: SideId, mark: FullViewMark): { step: RoomStep; mark: FullViewMark } {
  return { step: { seq, side, events: fullViewEvents(t.events), before: mark }, mark: nextFullViewMark(mark, before, t.state, seq) };
}

/** The viewers of a match: each side, plus the public when anyone may watch. */
export function viewersOf(match: Pick<MatchDoc, 'visibility'>, sides: SideId[]): { viewer: string; side: SideId | null }[] {
  const out: { viewer: string; side: SideId | null }[] = sides.map((s) => ({ viewer: s, side: s }));
  if ((match.visibility ?? 'public') === 'public') out.push({ viewer: PUBLIC_VIEWER, side: null });
  return out;
}

/**
 * A decision id as views show it: a keyed hash of the real id, so its number (the real event count) never reaches a
 * client. The same for every viewer, so the seats' setup drafts name the same decision. The key is the match seed,
 * which no client holds while the match is live.
 */
export function opaqueDecisionId(key: string, id: string): string {
  return `x${createHmac('sha256', key).update(`decision:${id}`).digest('base64url').slice(0, 12)}`;
}

/** A moving stack's number as views show it (`MoveState.stack` is the real event count when the move began). */
export function opaqueMoveNumber(key: string, n: number | string): string {
  return `s${createHmac('sha256', key).update(`move:${n}`).digest('base64url').slice(0, 10)}`;
}

const mapDecisions = (key: string, ds: Decision[]): Decision[] => ds.map((d) => ({ ...d, id: opaqueDecisionId(key, d.id) }));

/** An expenditure key (`expenditureKey`: `m<move number>#<count>`) with its move number made opaque. */
const EXPENDITURE = /^m(\d+)#(\d+)$/;
const mapString = (key: string, v: string) => {
  const m = EXPENDITURE.exec(v);
  return m ? `m${opaqueMoveNumber(key, Number(m[1]))}#${m[2]}` : v;
};

/**
 * Every place a decision id or a move number stands in a value: `decisions` lists, any `decisionId` field (a pending
 * record's), the move state's `stack`, and expenditure keys as values or as record keys (fire logs).
 */
function mapIds(key: string, v: unknown): unknown {
  if (typeof v === 'string') return mapString(key, v);
  if (Array.isArray(v)) return v.map((x) => mapIds(key, x));
  if (v === null || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const kk = mapString(key, k);
    if (k === 'decisionId' && typeof x === 'string') out[kk] = opaqueDecisionId(key, x);
    else if (k === 'decisions' && Array.isArray(x)) out[kk] = mapIds(key, mapDecisions(key, x as Decision[]));
    else if (k === MOVE && x && typeof x === 'object' && typeof (x as { stack?: unknown }).stack === 'number') out[kk] = mapIds(key, { ...(x as object), stack: opaqueMoveNumber(key, (x as { stack: number }).stack) });
    else out[kk] = mapIds(key, x);
  }
  return out;
}

/** The movement module's `ext` key (`sk1/movement.ts`), whose `stack` numbers the move. */
const MOVE = 'sk1.move';

/** Pieces in canonical order: stand-ins (`?…`) first, then by id. */
function canonicalPieces(pieces: Record<string, Piece>): Record<string, Piece> {
  const ids = Object.keys(pieces).sort((a, b) => Number(b.startsWith('?')) - Number(a.startsWith('?')) || (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(ids.map((id) => [id, pieces[id]!]));
}

/** A redacted state as a view holds it: opaque decision ids and canonical piece order (`seq` set by the caller). */
export function viewState(key: string, redacted: GameState): GameState {
  const mapped = mapIds(key, redacted) as GameState;
  return { ...mapped, pieces: canonicalPieces(mapped.pieces) };
}

/** A redacted event as a view holds it: opaque decision ids (`decision.popped` names one by `id`). */
function viewEvent(key: string, ev: LoggedEvent): LoggedEvent {
  if (ev.type === 'decision.popped') {
    const p = ev.payload as { id: string };
    return { ...ev, payload: { ...p, id: opaqueDecisionId(key, p.id) } };
  }
  if (ev.type === 'decision.pushed') {
    const p = ev.payload as { decision: Decision };
    return { ...ev, payload: mapIds(key, { ...p, decision: { ...p.decision, id: opaqueDecisionId(key, p.decision.id) } }) };
  }
  if (ev.type === 'view.patch') {
    const p = mapIds(key, ev.payload) as ViewPatch;
    return { ...ev, payload: p.pieces?.set ? { ...p, pieces: { ...p.pieces, set: canonicalPieces(p.pieces.set) } } : p };
  }
  return { ...ev, payload: mapIds(key, ev.payload) };
}

function mergeRecord<T>(a: { set?: Record<string, T>; del?: string[] } | undefined, b: { set?: Record<string, T>; del?: string[] } | undefined) {
  if (!a) return b;
  if (!b) return a;
  const set: Record<string, T> = { ...(a.set ?? {}) };
  const del = new Set(a.del ?? []);
  for (const k of b.del ?? []) {
    delete set[k];
    del.add(k);
  }
  for (const [k, v] of Object.entries(b.set ?? {})) set[k] = v;
  return { ...(Object.keys(set).length ? { set } : {}), ...(del.size ? { del: [...del] } : {}) };
}

/** One patch that does what `a` then `b` do (`applyPatch` deletes before it sets, so a key may be in both). */
export function composePatches(a: ViewPatch, b: ViewPatch): ViewPatch {
  const out: ViewPatch = { ...a };
  for (const k of ['turn', 'phase', 'attacker', 'result', 'rng', 'decisions'] as const) if (b[k] !== undefined) (out as Record<string, unknown>)[k] = b[k];
  const pieces = mergeRecord(a.pieces, b.pieces);
  const hexMarkers = mergeRecord(a.hexMarkers, b.hexMarkers);
  const ext = mergeRecord(a.ext, b.ext);
  if (pieces) out.pieces = pieces;
  if (hexMarkers) out.hexMarkers = hexMarkers;
  if (ext) out.ext = ext;
  return out;
}

/** Consecutive `view.patch` events as one, and every event numbered on from `base` (the viewer's own sequence). */
export function coalesceAndNumber(events: LoggedEvent[], base: number): LoggedEvent[] {
  const out: LoggedEvent[] = [];
  for (const ev of events) {
    const last = out[out.length - 1];
    if (ev.type === 'view.patch' && last?.type === 'view.patch') out[out.length - 1] = { ...last, payload: composePatches(last.payload as ViewPatch, ev.payload as ViewPatch) };
    else out.push(ev);
  }
  return out.map((ev, k) => ({ ...ev, seq: base + k + 1 }));
}

/**
 * A viewer's events of a transition, as its view holds them (see the module comment), with the view after it. The
 * events fold from the view before (`viewState` of `before`, at `base`) into the view after. Where an event's fold
 * reads the event count (a move numbered by it), the step ends with a patch that brings the fold to the view after.
 */
export function viewStep(engine: Engine, key: string, side: SideId | null, before: GameState, t: Transition, base: number, memo: ViewMemo = viewMemo()): { events: LoggedEvent[]; state: GameState } {
  // One memo for every state of the transition: its LOS answers (Right of Inspection, A12.16) are traced once.
  const redact = (s: GameState) => redactState(engine, s, side, memo);
  const events = coalesceAndNumber(
    engine.redactTransition(side, redact, before, t.events).map((ev) => viewEvent(key, ev)),
    base,
  );
  const from = { ...viewState(key, redact(before)), seq: base };
  const folded = engine.applyEvents(from, events);
  let after = { ...viewState(key, redact(t.state)), seq: base + events.length };
  if (!deepEqual(folded, after)) {
    const fix = diffStates(folded, after);
    const last = events[events.length - 1];
    if (last?.type === 'view.patch') events[events.length - 1] = { ...last, payload: composePatches(last.payload as ViewPatch, fix) };
    else {
      events.push({ type: 'view.patch', payload: fix, seq: base + events.length + 1 });
      after = { ...after, seq: base + events.length };
    }
  }
  return { events, state: after };
}

/** Every viewer's snapshot of a position after action `seq`, each at the viewer's own event sequence. */
export function snapshotsOf(engine: Engine, state: GameState, seq: number, viewers: { viewer: string; side: SideId | null }[], key: string, eventSeqs: ViewSeqs): ViewSnapshot[] {
  const memo = viewMemo();
  return viewers.map(({ viewer, side }) => {
    const eventSeq = eventSeqs[viewer] ?? 0;
    return { viewer, side, seq, eventSeq, state: { ...viewState(key, redactState(engine, state, side, memo)), seq: eventSeq } };
  });
}

/**
 * What an action produces for each viewer: the snapshot after it and the action's events as that viewer may see
 * them, numbered on from the viewer's previous snapshot (`bases`; a viewer with none starts from the real count,
 * which is what a view written before this numbering holds).
 */
export function stepsOf(engine: Engine, before: GameState, t: Transition, seq: number, side: SideId, viewers: { viewer: string; side: SideId | null }[], key: string, bases: ViewSeqs, memo: ViewMemo = viewMemo()): { snapshots: ViewSnapshot[]; steps: ViewStep[] } {
  const snapshots: ViewSnapshot[] = [];
  // Shared by the viewers (the public sees a stack as its enemy does, so it asks the same LOS questions), and by the
  // match's actions while the server keeps its position: an action's start is the last one's end, the same objects.
  const steps: ViewStep[] = viewers.map(({ viewer, side: v }) => {
    const eventSeqBefore = bases[viewer] ?? before.seq;
    const step = viewStep(engine, key, v, before, t, eventSeqBefore, memo);
    snapshots.push({ viewer, side: v, seq, eventSeq: step.state.seq, state: step.state });
    return { viewer, seq, side, eventSeqBefore, events: step.events };
  });
  return { snapshots, steps };
}

/** The opening views: the creation events as step 0 from the empty position, and each viewer's snapshot after them. */
export function openingViews(engine: Engine, start: GameState, game: { state: GameState; events: LoggedEvent[] }, viewers: { viewer: string; side: SideId | null }[], key: string): { snapshots: ViewSnapshot[]; steps: ViewStep[] } {
  return stepsOf(engine, start, { state: game.state, events: game.events }, 0, game.state.attacker, viewers, key, Object.fromEntries(viewers.map((v) => [v.viewer, 0])));
}
