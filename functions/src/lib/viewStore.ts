/**
 * Firestore side of the per-viewer views (see `views.ts` for the pure part): where the seed lives while a match is
 * live, and how a transaction writes, rewinds and seeds the view documents.
 */
import type { DocumentReference, Transaction } from 'firebase-admin/firestore';
import type { Engine, GameInit, GameState, LoggedEvent, SideId } from '@asl/engine';
import { fullViewEvents, secretsInPlay, type FullViewMark, type ScenarioDef } from '@asl/rules';
import { runtimes } from './recordingRuntime';
import { newSk1Game } from '@asl/content';
import { COL, ROOM_VIEWER, actionDocId, type FullViewDoc, type FullViewStepDoc, type MatchDoc, type ViewDoc, type ViewStepDoc } from '@asl/platform';
import { FieldValue, now } from './app';
import { openingViews, viewersOf, type RoomStep, type ViewSeqs, type ViewSnapshot, type ViewStep } from './views';

/** `private/game`: the seed of a live online match under the views model. */
interface PrivateGameDoc {
  seed: string;
}

const privateGame = (ref: DocumentReference<MatchDoc>) => ref.collection(COL.private).doc('game') as DocumentReference<PrivateGameDoc>;

/**
 * The seed of a match: on the document for hotseat/computer games, legacy online matches and finished ones;
 * in `private/game` while an online match under the views model is live.
 */
export async function seedOf(ref: DocumentReference<MatchDoc>, match: Pick<MatchDoc, 'seed'>): Promise<string> {
  if (match.seed) return match.seed;
  const priv = (await privateGame(ref).get()).data();
  if (!priv) throw new Error(`Match ${ref.id} has no seed`);
  return priv.seed;
}

/** Keep the seed where no client reads it (a new online match). */
export function writePrivateSeed(tx: Transaction, ref: DocumentReference<MatchDoc>, seed: string) {
  tx.set(privateGame(ref), { seed });
}

export function writeSnapshots(tx: Transaction, ref: DocumentReference<MatchDoc>, snapshots: ViewSnapshot[]) {
  for (const s of snapshots) {
    const doc: ViewDoc = { seq: s.seq, eventSeq: s.eventSeq, side: s.side, json: JSON.stringify(s.state), at: now() };
    tx.set(ref.collection(COL.views).doc(s.viewer), doc);
  }
}

export function writeSteps(tx: Transaction, ref: DocumentReference<MatchDoc>, steps: ViewStep[]) {
  for (const st of steps) {
    const doc: ViewStepDoc = { ...(st.rallyNotes ? { rallyNotes: st.rallyNotes } : {}), ...(st.automaticReason ? { automaticReason: st.automaticReason } : {}), seq: st.seq, side: st.side, eventSeqBefore: st.eventSeqBefore, json: JSON.stringify(st.events), at: now() };
    tx.set(ref.collection(COL.views).doc(st.viewer).collection(COL.steps).doc(actionDocId(st.seq)), doc);
  }
}

/** The opening position for every viewer (seq 0), and the game's creation events as step 0 (the log's first lines). */
export function writeInitialViews(tx: Transaction, ref: DocumentReference<MatchDoc>, engine: Engine, game: { init: GameInit; state: GameState; events: LoggedEvent[] }, viewers: { viewer: string; side: SideId | null }[], key: string) {
  const { snapshots, steps } = openingViews(engine, engine.initialState(game.init), game, viewers, key);
  writeSnapshots(tx, ref, snapshots);
  writeSteps(tx, ref, steps);
}

/** Each viewer's event sequence at its current snapshot, which the next step numbers on from. */
export async function viewSeqsOf(ref: DocumentReference<MatchDoc>, viewers: { viewer: string }[]): Promise<ViewSeqs> {
  const docs = await Promise.all(viewers.map((v) => ref.collection(COL.views).doc(v.viewer).get()));
  const out: ViewSeqs = {};
  docs.forEach((d, k) => {
    const v = d.data() as ViewDoc | undefined;
    if (v) out[viewers[k]!.viewer] = v.eventSeq;
  });
  return out;
}

/**
 * Each viewer's event sequence before action `seq`, from that action's steps (an undo goes back to it). A step written
 * before the views were renumbered has no `eventSeqBefore`: its viewer then goes back to the real count, as it had.
 */
export async function viewSeqsBefore(ref: DocumentReference<MatchDoc>, seq: number, viewers: { viewer: string }[], realSeq: number): Promise<ViewSeqs> {
  const docs = await Promise.all(viewers.map((v) => ref.collection(COL.views).doc(v.viewer).collection(COL.steps).doc(actionDocId(seq)).get()));
  const out: ViewSeqs = {};
  docs.forEach((d, k) => {
    const st = d.data() as ViewStepDoc | undefined;
    out[viewers[k]!.viewer] = typeof st?.eventSeqBefore === 'number' ? st.eventSeqBefore : realSeq;
  });
  return out;
}

/**
 * A new online match under the views model: the seed goes to `private/game` and every viewer gets the opening
 * position. The match document itself carries no seed (see `forViews`).
 */
export function seedNewOnlineMatch(tx: Transaction, ref: DocumentReference<MatchDoc>, scenario: ScenarioDef, seed: string, match: Pick<MatchDoc, 'visibility' | 'roomServed' | 'recording'>) {
  writePrivateSeed(tx, ref, seed);
  // baseMatch prepared the active archived runtime before the transaction's first write.
  const g = match.recording
    ? { ...runtimes.registry.runtime(match.recording.initialRuntimeId).create(scenario, seed), init: { scenarioId: scenario.id, sides: scenario.sides.map((s) => s.side), attacker: scenario.firstSide, seed } }
    : newSk1Game(scenario, seed);
  writeInitialViews(tx, ref, g.engine, g, viewersOf(match, g.state.sides), seed);
  if (match.roomServed) writeInitialRoom(tx, ref, g.state, g.events);
}

const roomDoc = (ref: DocumentReference<MatchDoc>) => ref.collection(COL.views).doc(ROOM_VIEWER);
const roomStepDoc = (ref: DocumentReference<MatchDoc>, seq: number) => roomDoc(ref).collection(COL.steps).doc(actionDocId(seq));

/**
 * The commentators' full view at the start: the creation events as step 0, released (the opening position is the
 * card's), held from then on if a "?" or a hidden unit is already in play.
 */
export function writeInitialRoom(tx: Transaction, ref: DocumentReference<MatchDoc>, state: GameState, events: LoggedEvent[]) {
  writeRoomStep(tx, ref, { seq: 0, side: state.attacker, events: fullViewEvents(events), before: { seq: 0, held: null } });
  tx.set(roomDoc(ref), { seq: 0, held: secretsInPlay(state), rewinds: 0, at: now() } satisfies FullViewDoc);
}

/** An action's full step: written at once, readable by the room only once the release mark reaches it. */
export function writeRoomStep(tx: Transaction, ref: DocumentReference<MatchDoc>, step: RoomStep) {
  const doc: FullViewStepDoc = { seq: step.seq, side: step.side, json: JSON.stringify(step.events), before: step.before, at: now() };
  tx.set(roomStepDoc(ref, step.seq), doc);
}

/** Move the release mark (written only when it changes: a held Player Turn costs no writes until it ends). */
export function writeRoomMark(tx: Transaction, ref: DocumentReference<MatchDoc>, mark: FullViewMark, was: FullViewMark | null) {
  if (was && was.seq === mark.seq && was.held === mark.held) return;
  tx.set(roomDoc(ref), { seq: mark.seq, held: mark.held, at: now() }, { merge: true });
}

/** The full view's release mark now (a match served before it had one starts released through 0). */
export async function roomMarkOf(ref: DocumentReference<MatchDoc>): Promise<FullViewMark> {
  const d = (await roomDoc(ref).get()).data() as FullViewDoc | undefined;
  return d ? { seq: d.seq, held: d.held ?? null } : { seq: 0, held: null };
}

/** The mark an undo of action `seq` goes back to: the one its step recorded. */
export async function roomMarkBefore(ref: DocumentReference<MatchDoc>, seq: number): Promise<FullViewMark | null> {
  const d = (await roomStepDoc(ref, seq).get()).data() as FullViewStepDoc | undefined;
  return d ? d.before : null;
}

/**
 * An allowed undo in the full view: the step goes and the mark returns to the one before it. When the room had seen the
 * step (released), `rewinds` rises so its client reads the steps again.
 */
export function rewindRoom(tx: Transaction, ref: DocumentReference<MatchDoc>, undoneSeq: number, back: FullViewMark, was: FullViewMark) {
  tx.delete(roomStepDoc(ref, undoneSeq));
  if (was.seq >= undoneSeq) tx.set(roomDoc(ref), { seq: back.seq, held: back.held, rewinds: FieldValue.increment(1), at: now() }, { merge: true });
  else writeRoomMark(tx, ref, back, was);
}

/** An allowed undo: the step of the action taken back goes, and every snapshot returns to the position before it. */
export function rewindViews(tx: Transaction, ref: DocumentReference<MatchDoc>, undoneSeq: number, snapshots: ViewSnapshot[]) {
  for (const s of snapshots) tx.delete(ref.collection(COL.views).doc(s.viewer).collection(COL.steps).doc(actionDocId(undoneSeq)));
  writeSnapshots(tx, ref, snapshots);
}
