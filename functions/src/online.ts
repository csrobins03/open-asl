import { undoRallyEnd } from './lib/rallyUndo';
import { planRef } from './rallyOrders';
import { executeRally } from './lib/rallyOrders';
import type { SavedRally } from '@asl/content';
import { automaticPasses, emptyRallyReason, reviewedRuntime } from './lib/automaticPass';
import { journalRef, type Journal } from './lib/correspondence';
import { requireRuntimeRelease, activeRuntimeId } from './lib/runtimeRelease';
import { replayStoredMatch, runtimes } from './lib/recordingRuntime';
import { decodeRecordedAction, isTraining } from '@asl/content';
import type { Timestamp, Transaction } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { RuleError, type Action, type Engine, type GameState } from '@asl/engine';
import { CZ_WINDOW, czChoiceIllegal, czSecretFree, viewMemo, type CzChoice, type CzPrefs, type ViewMemo } from '@asl/rules';
import { actionTiming, atOnceChoice, closingChoice, sameEarlyAnswer, windowAnswerRefusal, type EarlyAnswerDoc } from './lib/windows';
import type { FullViewMark, ScenarioDef } from '@asl/rules';
import { queuedRallyReason, COL, PUBLIC_VIEWER, actionDocId, recordEarlyQuit, type MatchActionDoc, type MatchDoc, type MatchResult } from '@asl/platform';
import { REPLAYS, db, now } from './lib/app';
import { roomStepOf, snapshotsOf, stepsOf, usesRoom, usesViews, viewersOf, type ViewSeqs, type ViewStep } from './lib/views';
import { rewindRoom, rewindViews, roomMarkBefore, roomMarkOf, seedOf, viewSeqsBefore, viewSeqsOf, writeRoomMark, writeRoomStep, writeSnapshots, writeSteps } from './lib/viewStore';
import { deadlineAfter, deadlinePassed, presentationClock, windowClosable } from './lib/clock';
import { requireMember, requireString } from './lib/auth';
import { otherSide, prepareMatchScenario, replay, summaryOf } from './lib/scenarios';
import { readUser } from './lib/users';
import { applyMatchResult, hasReachedOfficialThreshold, matchRef } from './matches';
import { abandonedPatch } from './lib/abandon';

/**
 * Positions already replayed by this instance, keyed by match id. A position is only trusted
 * while the match document still reports the same action count, which the transaction checks.
 */
interface Position {
  count: number;
  migrationId?: string;
  runtimeId?: string;
  seed: string;
  engine: Engine;
  state: GameState;
  /** Under the views model, each viewer's event sequence at its current snapshot (the next step numbers on from it). */
  viewSeqs: ViewSeqs;
  /** Where the commentators' full view is released to (`roomServed` matches; null otherwise). */
  room: FullViewMark | null;
  /** The views' LOS answers (Right of Inspection, A12.16), kept with the position from one action to the next. */
  viewMemo: ViewMemo;
}
const positions = new Map<string, Position>();
const POSITION_CACHE = 64;

function remember(matchId: string, pos: Position) {
  positions.delete(matchId);
  positions.set(matchId, pos);
  if (positions.size > POSITION_CACHE) positions.delete(positions.keys().next().value!);
}

/** The current position of a match: from the cache when it is still current, else replayed from the recording. */
async function position(matchId: string, match: MatchDoc) {
  const targetRuntimeId = match.recording ? await activeRuntimeId() : undefined;
  const cached = positions.get(matchId);
  if (cached && cached.count === match.actionCount && cached.runtimeId === targetRuntimeId) return cached;
  const { scenario, versionHash } = prepareMatchScenario(match);
  if (!match.recording && versionHash !== match.rulesetVersionHash) throw new HttpsError('failed-precondition', 'This match was started under an older ruleset.', { code: 'ruleset-mismatch' });
  const actions = await recording(matchId, match);
  const seed = await seedOf(matchRef(matchId), match);
  let game = match.recording ? await replayStoredMatch(match, seed, actions) : replayed(scenario, seed, actions);
  let migrationId: string | undefined;
  if (match.recording && 'runtimeId' in game && typeof game.runtimeId === 'string' && game.runtimeId !== targetRuntimeId) {
    await runtimes.ensure(targetRuntimeId!);
    migrationId = runtimes.migration(game.runtimeId, targetRuntimeId!);
    game = { ...game, state: runtimes.registry.migrate(migrationId, game.runtimeId, targetRuntimeId!, game.state), engine: runtimes.registry.runtime(targetRuntimeId!).create(scenario, seed).engine };
  }
  const viewSeqs = usesViews(match) ? await viewSeqsOf(matchRef(matchId), viewersOf(match, game.state.sides)) : {};
  const room = usesRoom(match) ? await roomMarkOf(matchRef(matchId)) : null;
  const pos = { count: actions.length, migrationId, seed, viewSeqs, room, viewMemo: viewMemo(), ...game, runtimeId: targetRuntimeId };
  remember(matchId, pos);
  return pos;
}

/** The recorded actions of a match, checked against its action count. */
async function recording(matchId: string, match: MatchDoc): Promise<Action[]> {
  const recorded = await matchRef(matchId).collection(COL.actions).orderBy('seq').get();
  const actions = recorded.docs.map((d) => decodeRecordedAction(d.data() as MatchActionDoc));
  if (actions.length !== match.actionCount) throw new HttpsError('aborted', 'The recording is being written; try again.', { code: 'stale' });
  return actions;
}

function replayed(scenario: ScenarioDef, seed: string, actions: Action[]) {
  try {
    return replay(scenario, seed, actions);
  } catch (e) {
    throw new HttpsError('failed-precondition', `The recorded game does not replay: ${(e as Error).message}`, { code: 'replay-failed' });
  }
}

async function activeMatch(matchId: string): Promise<MatchDoc> {
  const match = (await matchRef(matchId).get()).data();
  if (!match) throw new HttpsError('not-found', 'No such match.');
  if (match.mode !== 'online') throw new HttpsError('failed-precondition', 'Only online matches are played through the server.');
  if (match.status !== 'active') throw new HttpsError('failed-precondition', match.status === 'open' ? 'The other seat is still empty.' : 'That match is over.');
  return match;
}

/**
 * Play one action from the recorded position: the engine referees it, the recording grows by
 * one, the lobby summary and the clock are refreshed, and a finished game is scored in the same
 * transaction. `before` is the match as read just before; the commit requires it unchanged. `guard` runs first in the
 * transaction (its reads before any write) and may refuse the commit.
 */
async function playAction(matchId: string, before: MatchDoc, pos: Omit<Position, 'count'>, action: Record<string, unknown>, guard?: (tx: Transaction) => Promise<void>) {
  const ref = matchRef(matchId);
  const decision = pos.engine.currentDecision(pos.state);
  if (!decision) throw new HttpsError('failed-precondition', 'The game is over.');
  const full: Action = { ...action, type: String(action['type']), side: decision.owner, decisionId: decision.id };
  let next;
  try {
    next = pos.engine.submit(pos.state, full);
  } catch (e) {
    if (e instanceof Error && (e instanceof RuleError || e.name === 'RuleError')) throw new HttpsError('invalid-argument', e.message, { code: 'illegal' });
    throw e;
  }
  const manualSeq = before.actionCount + 1;
  const automatic = before.pace === 'daily' && before.competition === 'friendly' && usesViews(before) && !usesRoom(before)
    ? automaticPasses(pos.engine, next.state, pos.runtimeId) : [];
  // Detect entry into defender Rally, including an automatically finished attacker turn.
  const first = automatic[0];
  const passedAttacker = first?.action.side === next.state.attacker;
  const rally = passedAttacker ? first.transition.state : next.state;
  const owner = !rally.result && rally.phase === 'RPh' ? pos.engine.currentDecision(rally) : null;
  const incoming = owner?.kind === 'phase' && owner.owner !== rally.attacker &&
    (pos.state.phase !== 'RPh' || decision.owner === rally.attacker || passedAttacker);
  const orders = incoming && before.pace === 'daily' && before.competition === 'friendly' &&
    usesViews(before) && pos.runtimeId === reviewedRuntime
    ? await planRef(matchId, owner.owner).get() : null;
  const rallyNotes = new Map<number, string[]>();
  const plan = orders?.data() as SavedRally | undefined;
  const submitted = plan?.target === String(rally.turn) && (plan.orders.length > 0 || plan.finish === 'done');
  if (submitted && owner) {
    automatic.splice(passedAttacker ? 1 : 0);
    const base = manualSeq + automatic.length;
    automatic.push(...executeRally(pos.engine, rally, owner.owner, plan, (offset, text) => {
      const seq = base + offset;
      rallyNotes.set(seq, [...(rallyNotes.get(seq) ?? []), text]);
    }));
  }
  const passReason = (action: Action) =>
    submitted && (plan.finish === 'afterOrders' || plan.finish === 'done') && action.side === owner?.owner
      ? queuedRallyReason : emptyRallyReason;
  const seq = manualSeq + automatic.length;
  const finalState = automatic.at(-1)?.transition.state ?? next.state;
  // Under the views model the lobby summary counts actions, not events: the real event count would tell a seat how
  // much happened out of its sight.
  const summary = usesViews(before) ? { ...summaryOf(pos.engine, finalState), seq } : summaryOf(pos.engine, next.state);
  // The views model: what each viewer gets of this action, built outside the transaction like the position.
  const views = usesViews(before) ? stepsOf(pos.engine, pos.state, next, manualSeq, decision.owner, viewersOf(before, next.state.sides), pos.seed, pos.viewSeqs, pos.viewMemo) : null;
  // Record every pass but publish one final snapshot and one deadline.
  if (views) {
    let previous = next.state;
    for (const [i, { action, transition }] of automatic.entries()) {
      const bases = Object.fromEntries(views.snapshots.map((v) => [v.viewer, v.eventSeq]));
      const extra = stepsOf(pos.engine, previous, transition, manualSeq + i + 1, action.side, viewersOf(before, previous.sides), pos.seed, bases, pos.viewMemo);
      views.steps.push(...extra.steps.map(step => action.type === 'endPhase' ? { ...step, automaticReason: passReason(action) } : step));
      views.snapshots = extra.snapshots;
      previous = transition.state;
    }
  }
  // Log a skip after the preceding action without creating a recording entry.
  if (views && owner && rallyNotes.size) {
    for (const step of views.steps) {
      if (step.viewer === owner.owner && rallyNotes.has(step.seq)) step.rallyNotes = rallyNotes.get(step.seq);
    }
  }
  // How the screens play this action, timed on its public events, which never depend on what either side holds: a
  // window's fixed wait begins once every screen at Full has shown it, after everything still playing before it (ASLRB
  // A12.1 footnote 18, A14.2-A14.4: the dr, the hexes, the result).
  const timing = actionTiming(pos.engine, pos.state, next, views?.steps.find((v) => v.viewer === PUBLIC_VIEWER)?.events, pos.viewMemo);
  // The commentators' full view: the step is stored now and released at the end of the Player Turn while a "?" or a
  // hidden unit is in play (A12.1 footnote 18).
  const room = usesRoom(before) ? roomStepOf(pos.state, next, manualSeq, decision.owner, pos.room ?? { seq: 0, held: null }) : null;
  const roomSteps = room ? [room.step] : [];
  if (room) {
    let prior = next.state;
    for (const [i, {action, transition}] of automatic.entries()) {
      const r = roomStepOf(prior, transition, manualSeq+i+1, action.side, room.mark);
      roomSteps.push(r.step);
      room.mark = r.mark;
      prior = transition.state;
    }
  }
  // A window no secret can shape, answered by its owner's standing order, is played at once (ASLRB A14.2: the Sniper's
  // forfeit); every other window keeps its fixed wait (`czClosesAtOnce`). One played at once is marked so: no screen
  // announces or counts down a wait that is not kept (its deadline stays, so a close can still be asked for).
  const opened = finalState.result ? undefined : pos.engine.currentDecision(finalState);
  const atOnce = opened?.kind === CZ_WINDOW && czSecretFree(opened) ? atOnceChoice(pos.engine, next.state, seq, (await ref.collection(COL.seatPrefs).doc(opened.owner).get()).data() as CzPrefs | undefined) : null;
  const writeViews = (tx: Transaction) => {
    if (views) {
      writeSnapshots(tx, ref, views.snapshots);
      writeSteps(tx, ref, views.steps);
    }
    if (room) {
      for (const step of roomSteps) writeRoomStep(tx, ref, step);
      writeRoomMark(tx, ref, room.mark, room.step.before);
    }
  };

  const scored = await db.runTransaction(async (tx) => {
    const match = (await tx.get(ref)).data();
    if (match?.pace === 'daily') {
      const stored = await tx.get(journalRef(db, matchId));
      if (stored.exists && (JSON.parse(stored.get('json') as string) as Journal).exchange)
        throw new HttpsError('failed-precondition', 'Finish correspondence review first.');
      if (pos.migrationId) throw new HttpsError('failed-precondition', 'Correspondence runtime changed.');
    }
    if (orders) {
      // An edit racing execution must never run the previously read instructions.
      const latest = await tx.get(orders.ref);
      if (orders.exists !== latest.exists || (latest.exists && !latest.updateTime!.isEqual(orders.updateTime!)))
        throw new HttpsError('aborted', 'Rally orders changed. Retry your action.');
    }
    if (guard) await guard(tx);
    if (before.recording) await requireRuntimeRelease(tx, pos.runtimeId!);
    if (!match || match.status !== 'active') throw new HttpsError('failed-precondition', 'That match is over.');
    if (match.actionCount !== before.actionCount) throw new HttpsError('failed-precondition', 'The position has moved on; your board is being refreshed.', { code: 'stale' });
    const actionDoc: MatchActionDoc = { seq: manualSeq, json: JSON.stringify(full), at: now(), ...(before.recording ? { runtimeId: pos.runtimeId!, ...(pos.migrationId ? { migrationId: pos.migrationId } : {}) } : {}) };
    if (next.state.result) {
      const [p1, p2] = match.playerIds as [string, string];
      const players = { [p1]: await readUser(tx, p1), [p2]: await readUser(tx, p2) };
      tx.set(ref.collection(COL.actions).doc(actionDocId(seq)), actionDoc);
      writeViews(tx);
      // A finished match opens its recording: the seed comes back onto the document for replays and the report.
      return applyMatchResult(tx, ref, match, players, next.state.result, { summary, actionCount: seq, deadline: null, ...(views ? { seed: pos.seed } : {}) });
    }
    if (orders?.exists) tx.delete(orders.ref);
    tx.set(ref.collection(COL.actions).doc(actionDocId(manualSeq)), actionDoc);
    automatic.forEach(({ action }, i) => {
      const n = manualSeq + i + 1;
      tx.create(ref.collection(COL.actions).doc(actionDocId(n)), { seq: n, json: JSON.stringify(action), runtimeId: pos.runtimeId, at: now(), ...(action.type === 'endPhase' ? { automaticReason: passReason(action) } : {}) });
    });
    writeViews(tx);
    // The presentation clock, read in this transaction so that no two commits move it back.
    const at = Date.now();
    const clock = presentationClock(match.playbackEnd, at, timing);
    const clockOn = deadlineAfter(before, pos.engine, finalState, seq, clock.shownAt, at);
    const deadline = atOnce && clockOn ? { ...clockOn, atOnce: true as const } : clockOn;
    tx.update(ref, { summary, actionCount: seq, deadline, playbackEnd: clock.playbackEnd, undo: null, updatedAt: now() });
    return null;
  });
  const viewSeqs = views ? Object.fromEntries(views.snapshots.map((v) => [v.viewer, v.eventSeq])) : {};
  const after = { runtimeId: pos.runtimeId, seed: pos.seed, engine: pos.engine, state: finalState, viewSeqs, room: room?.mark ?? null, viewMemo: pos.viewMemo };
  remember(matchId, { count: seq, ...after });
  if (atOnce && !scored) await playAction(matchId, { ...before, actionCount: seq }, after, { type: 'cz.window', choice: atOnce });
  // The report follows from the completion marker (`writeAarOnMatchCompleted`); the player already sees the result on their own board.
  return { seq, result: scored ? (scored.result satisfies MatchResult) : null, steps: automatic.length ? null : views?.steps ?? null, snapshots: views?.snapshots ?? null };
}

/**
 * submitAction: the server plays the action for the seated player whose decision it is. The
 * action must answer the current decision and be legal from the recorded position.
 */
// No minimum instance: play comes in bursts, and Cloud Run keeps an instance warm for a while after each call, so an
// always-on instance only spares the first move after a quiet spell its cold start, at the price of running all month.
export const submitAction = onCall(REPLAYS, async (req) => {
  try {
    return await submit(req);
  } catch (e) {
    // The player sees only "Order refused: <reason>"; the log keeps which order and why, so a report can be traced.
    if (e instanceof HttpsError) {
      const action = req.data?.action as { type?: unknown } | undefined;
      logger.warn('submitAction refused', { matchId: req.data?.matchId, seq: req.data?.seq, type: action?.type, code: e.code, reason: (e.details as { code?: string } | undefined)?.code, message: e.message });
    }
    throw e;
  }
});

async function submit(req: CallableRequest) {
  const { uid } = requireMember(req);
  const matchId = requireString(req.data?.matchId, 'matchId');
  const seq = req.data?.seq;
  const action = req.data?.action;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) throw new HttpsError('invalid-argument', 'seq must be a positive integer.');
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') throw new HttpsError('invalid-argument', 'action must be an object with a type.');

  // The position is built outside the transaction (it may mean a long replay); the transaction
  // then only commits if the match is still at that action count.
  const before = await activeMatch(matchId);
  if (!before.playerIds.includes(uid)) throw new HttpsError('permission-denied', 'You are not seated at this table.');
  // Refuse before simulating a Live action. playAction checks again in the write transaction.
  if (before.pace === 'daily') {
    const stored = await journalRef(db, matchId).get();
    if (stored.exists && (JSON.parse(stored.get('json') as string) as Journal).exchange)
      throw new HttpsError('failed-precondition', 'Finish correspondence review first.');
  }
  if (seq !== before.actionCount + 1) throw new HttpsError('failed-precondition', 'The position has moved on; your board is being refreshed.', { code: 'stale' });
  const pos = await position(matchId, before);
  if (before.recording && (req.data?.runtimeId ?? before.recording.initialRuntimeId) !== pos.runtimeId) throw new HttpsError('failed-precondition', 'Rules have been updated. Reloading your saved game.', { code: 'runtime-stale' });
  const decision = pos.engine.currentDecision(pos.state);
  if (!decision) throw new HttpsError('failed-precondition', 'The game is over.');
  if (before.seats[decision.owner]?.uid !== uid) throw new HttpsError('failed-precondition', 'It is not your decision.', { code: 'not-your-turn' });
  // A window is answered early through `answerWindow` and closes on time (`closeWindow`): never at once, which would end
  // the fixed wait early and tell the opponent the answer was given (ASLRB A12.1 footnote 18). Only a window no secret
  // can shape closes at once, there (`czSecretFree`).
  if (decision.kind === CZ_WINDOW) throw new HttpsError('failed-precondition', 'This window closes on time; your answer is held until then.', { code: 'window' });
  const played = await playAction(matchId, before, pos, action as Record<string, unknown>);
  // The caller's own view of the result, so their board moves on without waiting for the listener.
  const mine = (list: { viewer: string }[] | null) => list?.find((v) => v.viewer === decision.owner);
  const snapshot = mine(played.snapshots) as { state: GameState } | undefined;
  const step = mine(played.steps) as ViewStep | undefined;
  return { seq: played.seq, result: played.result, ...(snapshot && step ? { step: { seq: played.seq, stateJson: JSON.stringify(snapshot.state), eventsJson: JSON.stringify(step.events) } } : {}) };
}

/**
 * Act on a lapsed clock, at the waiting opponent's request. A lapsed clock does nothing by itself:
 * a friendly game may take months between moves. The opponent may claim the win, or, when the
 * lapsed decision is a first-fire call, pass it on the defender's behalf and play on.
 */
async function enforceTimeout(matchId: string, match: MatchDoc, uid: string, outcome: 'pass' | 'forfeit'): Promise<'passed' | 'forfeit'> {
  const deadline = match.deadline;
  if (!deadline || !deadlinePassed(deadline)) throw new HttpsError('failed-precondition', 'The clock has not run out.', { code: 'not-expired' });
  if (deadline.seq !== match.actionCount) throw new HttpsError('failed-precondition', 'The position has moved on.', { code: 'stale' });
  const claimant = Object.entries(match.seats).find(([, s]) => s?.uid === uid)?.[0];
  if (!claimant || claimant === deadline.side) throw new HttpsError('permission-denied', 'Only the waiting opponent can act on a lapsed clock.');
  const pos = await position(matchId, match);
  const decision = pos.engine.currentDecision(pos.state);
  if (!decision || decision.owner !== deadline.side) throw new HttpsError('failed-precondition', 'The position has moved on.', { code: 'stale' });

  if (deadline.class === 'window') throw new HttpsError('failed-precondition', 'A window closes by itself; it is charged to no clock.', { code: 'window' });
  if (outcome === 'pass') {
    // The only interrupt is the defender's first-fire call; the opponent may let it lapse as a pass.
    if (decision.deadlineClass !== 'interrupt') throw new HttpsError('failed-precondition', 'Only a first-fire call can be passed for the other side.');
    await playAction(matchId, match, pos, { type: 'defPass' });
    return 'passed';
  }
  const { scenario } = prepareMatchScenario(match);
  const ref = matchRef(matchId);
  const seedBack = usesViews(match) ? { seed: pos.seed } : {};
  const scored = await db.runTransaction(async (tx) => {
    const fresh = (await tx.get(ref)).data();
    if (!fresh || fresh.status !== 'active' || fresh.actionCount !== match.actionCount) throw new HttpsError('failed-precondition', 'The position has moved on.', { code: 'stale' });
    const [p1, p2] = fresh.playerIds as [string, string];
    const players = { [p1]: await readUser(tx, p1), [p2]: await readUser(tx, p2) };
    if (!hasReachedOfficialThreshold(fresh, scenario)) {
      tx.update(ref, { ...abandonedPatch(fresh, { by: uid, reason: 'timeout' }, now()), ...seedBack });
      for (const player of Object.values(players)) if (player.data.activeMatchId === ref.id) tx.update(player.ref, { activeMatchId: null, updatedAt: now() });
      // Running out of time in a ranked match starts the Good Conduct count again; the opponent's count is untouched.
      const lapsed = players[fresh.seats[deadline.side]?.uid ?? ''];
      if (lapsed && (fresh.competition ?? 'ranked') === 'ranked' && !isTraining(scenario)) tx.update(lapsed.ref, { service: recordEarlyQuit(lapsed.data.service), updatedAt: now() });
      return null;
    }
    return applyMatchResult(tx, ref, fresh, players, { winner: otherSide(scenario, deadline.side), reason: 'timeout' }, { summary: { ...fresh.summary, toMove: null }, deadline: null, ...seedBack });
  });
  return 'forfeit';
}

/**
 * claimTimeout: the seated opponent of a player whose clock has run out claims the win, or
 * (`outcome: 'pass'`) passes a lapsed first-fire call for them. Nothing else ever acts on a clock.
 */
export const claimTimeout = onCall(REPLAYS, async (req) => {
  const { uid } = requireMember(req);
  const matchId = requireString(req.data?.matchId, 'matchId');
  const outcome = req.data?.outcome === 'pass' ? 'pass' : 'forfeit';
  const match = await activeMatch(matchId);
  if (match.pace === 'daily') throw new HttpsError('failed-precondition', 'Unavailable in correspondence.');
  return { outcome: await enforceTimeout(matchId, match, uid, outcome) };
});

/** The seat a member holds at this match, or a refusal. */
function seatOf(match: MatchDoc, uid: string): string {
  const side = Object.entries(match.seats).find(([, s]) => s?.uid === uid)?.[0];
  if (!side) throw new HttpsError('permission-denied', 'You are not seated at this table.');
  return side;
}

/**
 * Daily Rally finishes can be withdrawn immediately while still eligible.
 * In Live, a seated player asks the opponent to take back the last recorded action, which
 * must be their own. A refused request stands while the match is still at that action.
 */
export const requestUndo = onCall(REPLAYS, async (req) => {
  const { uid } = requireMember(req);
  const matchId = requireString(req.data?.matchId, 'matchId');
  const seq = req.data?.seq;
  const before = await activeMatch(matchId);
  const side = seatOf(before, uid);
  if (seq !== before.actionCount || seq < 1) throw new HttpsError('failed-precondition', 'The position has moved on.', { code: 'stale' });
  if (before.pace === 'daily') {
    const result = await undoRallyEnd(matchId, before, side, req.data.rallyEndAt);
    positions.delete(matchId);
    return result;
  }
  const actions = await recording(matchId, before);
  if (actions[actions.length - 1]?.side !== side) throw new HttpsError('failed-precondition', 'Only your own last action can be taken back, before the other side has answered it.');
  if (await revealedByLast(before, await seedOf(matchRef(matchId), before), actions)) throw new HttpsError('failed-precondition', 'That action rolled dice or showed you something hidden: it cannot be taken back.', { code: 'revealed' });
  const id = `${seq}-${Date.now()}`;
  const ref = matchRef(matchId);
  await db.runTransaction(async (tx) => {
    const match = (await tx.get(ref)).data();
    if (!match || match.status !== 'active' || match.actionCount !== seq) throw new HttpsError('failed-precondition', 'The position has moved on.', { code: 'stale' });
    const undo = match.undo;
    if (undo?.status === 'pending') throw new HttpsError('failed-precondition', 'An undo is already waiting for an answer.');
    if (undo?.status === 'refused' && undo.side === side && undo.seq === seq) throw new HttpsError('failed-precondition', 'Your opponent refused to take this action back.', { code: 'refused' });
    tx.update(ref, { undo: { id, side, seq, status: 'pending', at: now() }, updatedAt: now() });
  });
  return { id };
});

/** What a step may show its own side that its action did not decide: dice, a "?" lost, a Dummy removed, a hidden unit revealed. */
const REVEALING = new Set(['dice.rolled', 'sk4.concealment.lost', 'asl.cz.dummyRemoved', 'asl.cz.shown', 'sk2.hip.revealed', 'sk2.hip.unitRevealed', 'asl.fort.revealed']);

/**
 * Full ASL online: no undo of an action whose step showed its side anything the action itself did not decide (A12.1
 * footnote 18: the referee reports what the player may see, and a take-back after seeing it would undo the secret). The
 * Starter Kit's undo is unchanged.
 */
async function revealedByLast(match: MatchDoc, seed: string, actions: Action[]): Promise<boolean> {
  const { scenario } = prepareMatchScenario(match);
  if (scenario.ruleset !== 'full-asl' || !usesViews(match)) return false;
  if (match.recording) {
    let revealed = false;
    await replayStoredMatch(match, seed, actions, (step) => { if (step.actionIndex === actions.length - 1) revealed = step.events.some((e) => REVEALING.has(e.type)); });
    return revealed;
  }
  const back = replayed(scenario, seed, actions.slice(0, -1));
  const t = back.engine.submit(back.state, actions[actions.length - 1]!);
  return t.events.some((e) => REVEALING.has(e.type));
}

/** cancelUndo: the asker withdraws a pending request and plays on. */
export const cancelUndo = onCall(async (req) => {
  const { uid } = requireMember(req);
  const matchId = requireString(req.data?.matchId, 'matchId');
  const ref = matchRef(matchId);
  await db.runTransaction(async (tx) => {
    const match = (await tx.get(ref)).data();
    if (!match) throw new HttpsError('not-found', 'No such match.');
    const side = seatOf(match, uid);
    if (match.undo?.status === 'pending' && match.undo.side === side) tx.update(ref, { undo: null, updatedAt: now() });
  });
});

/**
 * answerUndo: the opponent allows or refuses a pending request. Allowing it removes the action
 * from the recording; the clock restarts on the decision it goes back to.
 */
export const answerUndo = onCall(REPLAYS, async (req) => {
  const { uid } = requireMember(req);
  const matchId = requireString(req.data?.matchId, 'matchId');
  const id = requireString(req.data?.id, 'id');
  const allow = req.data?.allow === true;
  const before = await activeMatch(matchId);
  if (before.pace === 'daily') throw new HttpsError('failed-precondition', 'Unavailable in correspondence.');
  const side = seatOf(before, uid);
  const undo = before.undo;
  if (!undo || undo.id !== id || undo.status !== 'pending') throw new HttpsError('failed-precondition', 'That request has been withdrawn.', { code: 'stale' });
  if (undo.side === side) throw new HttpsError('failed-precondition', 'Your opponent answers your request.');
  const ref = matchRef(matchId);

  // The position to go back to is built outside the transaction, like an action's.
  let back: { engine: Engine; state: GameState } | null = null;
  let backSeqs: ViewSeqs = {};
  let backRoom: { back: FullViewMark; was: FullViewMark } | null = null;
  const seed = await seedOf(ref, before);
  if (allow) {
    const actions = await recording(matchId, before);
    const { scenario } = prepareMatchScenario(before);
    back = before.recording ? await replayStoredMatch(before, seed, actions.slice(0, -1)) : replayed(scenario, seed, actions.slice(0, -1));
    if (usesViews(before)) backSeqs = await viewSeqsBefore(ref, undo.seq, viewersOf(before, back.state.sides), back.state.seq);
    if (usesRoom(before)) {
      const was = await roomMarkOf(ref);
      backRoom = { back: (await roomMarkBefore(ref, undo.seq)) ?? was, was };
    }
  }
  await db.runTransaction(async (tx) => {
    const match = (await tx.get(ref)).data();
    if (!match || match.status !== 'active' || match.actionCount !== undo.seq || match.undo?.id !== id || match.undo.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'That request has been withdrawn.', { code: 'stale' });
    }
    if (!back) {
      tx.update(ref, { undo: { ...match.undo, status: 'refused' }, updatedAt: now() });
      return;
    }
    const seq = undo.seq - 1;
    tx.delete(ref.collection(COL.actions).doc(actionDocId(undo.seq)));
    if (usesViews(match)) rewindViews(tx, ref, undo.seq, snapshotsOf(back.engine, back.state, seq, viewersOf(match, back.state.sides), seed, backSeqs));
    if (backRoom) rewindRoom(tx, ref, undo.seq, backRoom.back, backRoom.was);
    const summary = usesViews(match) ? { ...summaryOf(back.engine, back.state), seq } : summaryOf(back.engine, back.state);
    tx.update(ref, { summary, actionCount: seq, deadline: deadlineAfter(match, back.engine, back.state, seq), undo: { ...match.undo, status: 'allowed' }, updatedAt: now() });
  });
  positions.delete(matchId);
  if (back && !before.recording) remember(matchId, { count: undo.seq - 1, seed, viewSeqs: backSeqs, room: backRoom?.back ?? null, viewMemo: viewMemo(), ...back });
  return { undone: allow };
});

// ---------------------------------------------------------------- windows (full ASL concealment)

const earlyAnswer = (matchId: string) => matchRef(matchId).collection(COL.private).doc('czWindow');

/**
 * answerWindow: the owner of an open window (ASLRB A12.1 footnote 18; the "Ask each time" mode) answers it early. The
 * answer is kept on the server and played when the window closes, so the opponent waits the same whatever the answer
 * and whenever it was given.
 */
export const answerWindow = onCall(REPLAYS, async (req) => {
  // An answer counts if it reached the server by the window's deadline, whenever the window is then closed.
  const receivedAt = Date.now();
  const { uid } = requireMember(req);
  const matchId = requireString(req.data?.matchId, 'matchId');
  const seq = req.data?.seq;
  const choice = req.data?.choice as CzChoice | undefined;
  const match = await activeMatch(matchId);
  // A window closed since the answer was sent: the action after it says so (read only then).
  const next = typeof seq === 'number' && Number.isInteger(seq) && seq >= 0 && seq < match.actionCount ? await recordedAction(matchId, seq + 1) : undefined;
  const refused = windowAnswerRefusal(seq, match, receivedAt, next);
  if (refused === 'stale') throw new HttpsError('failed-precondition', 'The position has moved on.', { code: 'stale' });
  if (refused === 'time-up') throw new HttpsError('failed-precondition', TIME_UP, { code: 'time-up' });
  const deadline = match.deadline!;
  if (match.seats[deadline.side]?.uid !== uid) throw new HttpsError('failed-precondition', 'It is not your decision.', { code: 'not-your-turn' });
  if (!choice || typeof choice !== 'object') throw new HttpsError('invalid-argument', 'choice must be an object.', { code: 'illegal' });
  // Stored first, before the position is read (which may take a replay): a close that comes after the deadline finds
  // it, or finds the window moved on and refuses the answer (`closeWindow`'s guard).
  await storeEarlyAnswer(matchId, { seq, side: deadline.side, choice, at: receivedAt });
  const pos = await position(matchId, match);
  const decision = pos.engine.currentDecision(pos.state);
  if (!decision || decision.kind !== CZ_WINDOW) throw new HttpsError('failed-precondition', 'No window is open.', { code: 'stale' });
  // An answer that is not one (a modified client) is stored but never played: the window takes its standing order.
  const why = czChoiceIllegal(decision, choice);
  if (why) throw new HttpsError('invalid-argument', why, { code: 'illegal' });
  // A window no secret can shape (ASLRB A14.2: the Sniper's forfeit) is answered at once: its wait would hide nothing.
  if (czSecretFree(decision)) {
    try {
      const played = await playAction(matchId, match, pos, { type: 'cz.window', choice });
      return { held: false, seq: played.seq };
    } catch (e) {
      // Closed meanwhile by the other seat: it found this answer and played it.
      if (e instanceof HttpsError && (e.details as { code?: string } | undefined)?.code === 'stale') return { held: true };
      throw e;
    }
  }
  return { held: true };
});

/** The recorded action `seq`, if any. */
async function recordedAction(matchId: string, seq: number): Promise<Action | undefined> {
  const d = (await matchRef(matchId).collection(COL.actions).doc(actionDocId(seq)).get()).data() as MatchActionDoc | undefined;
  return d ? decodeRecordedAction(d) : undefined;
}

/** What a seat is told of an answer that reached the server after the window's deadline. */
const TIME_UP = "Time's up: the window had closed, and its standing order was played.";

/**
 * The early answer stored in a transaction that requires the window still open at its position: once a close has been
 * committed, an answer is refused (it was not received in time, `WINDOW_CLOSE_GRACE_MS`).
 */
async function storeEarlyAnswer(matchId: string, answer: EarlyAnswerDoc) {
  const ref = matchRef(matchId);
  await db.runTransaction(async (tx) => {
    const match = (await tx.get(ref)).data();
    if (!match || match.status !== 'active' || match.actionCount !== answer.seq) throw new HttpsError('failed-precondition', TIME_UP, { code: 'time-up' });
    tx.set(earlyAnswer(matchId), answer);
  });
}

/** The answer a closing window takes (`closingChoice`), from the owner's early answer and standing orders; and the early answer read. */
export async function windowAnswer(matchId: string, match: MatchDoc, pos: { engine: Engine; state: GameState }): Promise<{ choice: CzChoice; early: EarlyAnswerDoc | undefined }> {
  const decision = pos.engine.currentDecision(pos.state)!;
  const early = (await earlyAnswer(matchId).get()).data() as EarlyAnswerDoc | undefined;
  const prefs = (await matchRef(matchId).collection(COL.seatPrefs).doc(decision.owner).get()).data() as CzPrefs | undefined;
  const deadlineAt = match.deadline?.class === 'window' ? (match.deadline.at as Timestamp).toMillis() : undefined;
  return { choice: closingChoice(pos.engine, pos.state, match.actionCount, early, prefs, deadlineAt), early };
}

/**
 * closeWindow: either seat, once the window's fixed time is up, has the server play its one recorded answer. Both clients
 * ask at the deadline; the first one plays it and the other finds the position moved on.
 */
export const closeWindow = onCall(REPLAYS, async (req) => {
  const { uid } = requireMember(req);
  const matchId = requireString(req.data?.matchId, 'matchId');
  const match = await activeMatch(matchId);
  if (!match.playerIds.includes(uid)) throw new HttpsError('permission-denied', 'You are not seated at this table.');
  const deadline = match.deadline;
  if (!deadline || deadline.class !== 'window' || deadline.seq !== match.actionCount) throw new HttpsError('failed-precondition', 'No window is open.', { code: 'stale' });
  if (!windowClosable(deadline)) throw new HttpsError('failed-precondition', 'The window is still open.', { code: 'not-expired' });
  const pos = await position(matchId, match);
  const decision = pos.engine.currentDecision(pos.state);
  if (!decision || decision.kind !== CZ_WINDOW) throw new HttpsError('failed-precondition', 'No window is open.', { code: 'stale' });
  // The answer is played as read; an answer stored after that read (received in time) refuses the commit, and the close is
  // made again with it.
  for (let attempt = 0; ; attempt++) {
    const { choice, early } = await windowAnswer(matchId, match, pos);
    try {
      const played = await playAction(matchId, match, pos, { type: 'cz.window', choice }, async (tx) => {
        const now = (await tx.get(earlyAnswer(matchId))).data() as EarlyAnswerDoc | undefined;
        if (!sameEarlyAnswer(now, early)) throw new HttpsError('aborted', 'An answer came in: the window is closed again with it.', { code: 'answer-arrived' });
      });
      return { seq: played.seq };
    } catch (e) {
      if (attempt < 3 && e instanceof HttpsError && (e.details as { code?: string } | undefined)?.code === 'answer-arrived') continue;
      throw e;
    }
  }
});
