import { matchRef } from '../matches';
import type { Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { actionDocId, COL, type MatchActionDoc, type MatchDoc } from '@asl/platform';
import { decodeRecordedAction } from '@asl/content';
import { secretsInPlay } from '@asl/rules';
import { db, now } from './app';
import { reviewedRuntime, emptyRallyReason } from './automaticPass';
import { deadlineAfter } from './clock';
import { journalRef, type Journal } from './correspondence';
import { replayStoredMatch } from './recordingRuntime';
import { summaryOf } from './scenarios';
import { rewindViews, seedOf, viewSeqsBefore } from './viewStore';
import { snapshotsOf, usesRoom, usesViews, viewersOf } from './views';

function requireEnd(ok: unknown): asserts ok {
  if (!ok)
    throw new HttpsError(
      'failed-precondition',
      'Rally can no longer be reopened. Refresh the match.',
    );
}

// Only the last manual Rally finish and its own automatic empty pass can be
// withdrawn. Bind the request to the original write, even if a seq is reused.
export async function undoRallyEnd(matchId: string, match: MatchDoc, side: string, at: number) {
  requireEnd(
    match.competition === 'friendly' &&
      usesViews(match) &&
      !usesRoom(match) &&
      match.recording?.initialRuntimeId === reviewedRuntime &&
      !match.undo &&
      Number.isSafeInteger(at),
  );
  const ref = matchRef(matchId);
  const recording = await ref.collection(COL.actions).orderBy('seq').get();
  const docs = recording.docs.map((d) => d.data() as MatchActionDoc);
  const last = docs.at(-1);
  requireEnd(
    last &&
      (!last.automaticReason || last.automaticReason === emptyRallyReason) &&
      docs.length === match.actionCount &&
      (last.at as Timestamp)?.toMillis() === at,
  );
  const count = docs.length - (last.automaticReason === emptyRallyReason ? 2 : 1);
  const manual = docs[count];
  requireEnd(
    manual && !manual.automaticReason && (manual.at as Timestamp)?.isEqual(last.at as Timestamp),
  );
  const seed = await seedOf(ref, match);
  const back = await replayStoredMatch(match, seed, docs.slice(0, count).map(decodeRecordedAction));
  const { engine, state } = back;
  requireEnd(
    back.runtimeId === reviewedRuntime &&
      state.phase === 'RPh' &&
      !secretsInPlay(state) &&
      engine.currentDecision(state)?.owner === side,
  );
  let current = state;
  for (const [i, doc] of docs.slice(count).entries()) {
    const action = JSON.parse(doc.json);
    requireEnd(
      doc.runtimeId === reviewedRuntime &&
        action.type === 'endPhase' &&
        (i === 0 ? action.side === side : action.side !== side && current.phase === 'RPh'),
    );
    const step = engine.submit(current, action);
    requireEnd(!step.events.some((e) => e.type === 'dice.rolled') && !secretsInPlay(step.state));
    current = step.state;
  }
  const viewers = viewersOf(match, state.sides);
  const bases = await viewSeqsBefore(ref, count + 1, viewers, state.seq);
  const snapshots = snapshotsOf(engine, state, count, viewers, seed, bases);
  const id = 'rally-' + at;
  await db.runTransaction(async (tx) => {
    const parent = await tx.get(ref);
    const latest = parent.data() as MatchDoc | undefined;
    requireEnd(
      latest?.status === 'active' &&
        latest.pace === 'daily' &&
        !latest.undo &&
        latest.actionCount === docs.length &&
        (latest.updatedAt as Timestamp).isEqual(match.updatedAt as Timestamp),
    );
    const journal = await tx.get(journalRef(db, matchId));
    requireEnd(!journal.exists || !(JSON.parse(journal.get('json')) as Journal).exchange);
    // A skipped order may have shown the defender a private result.
    const defender = state.sides.find((s) => s !== state.attacker)!;
    const first = ref
      .collection(COL.views)
      .doc(defender)
      .collection(COL.steps)
      .doc(actionDocId(count + 1));
    requireEnd(!(await tx.get(first)).get('rallyNotes'));
    for (const doc of recording.docs.slice(count)) tx.delete(doc.ref);
    if (count + 2 === docs.length)
      for (const { viewer } of viewers)
        tx.delete(
          ref
            .collection(COL.views)
            .doc(viewer)
            .collection(COL.steps)
            .doc(actionDocId(count + 2)),
        );
    rewindViews(tx, ref, count + 1, snapshots);
    tx.update(ref, {
      actionCount: count,
      summary: { ...summaryOf(engine, state), seq: count },
      deadline: deadlineAfter(match, engine, state, count),
      playbackEnd: Date.now(),
      updatedAt: now(),
      undo: { id, status: 'allowed', side, seq: docs.length, at: now() },
    });
  });
  return { id };
}
