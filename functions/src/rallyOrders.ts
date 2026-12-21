import { onCall, HttpsError } from 'firebase-functions/v2/https';
import type { GameState } from '@asl/engine';
import { COL } from '@asl/platform';
import { rallyHex, parseRally, rallyTarget, type SavedRally } from '@asl/content';
import { db } from './lib/app';
import { requireMember, requireString } from './lib/auth';
import { matchRef } from './matches';
import { prepareMatchScenario } from './lib/scenarios';
import { reviewedRuntime } from './lib/automaticPass';

export const planRef = (id: string, side: string) =>
  matchRef(id)
    .collection('correspondence')
    .doc('rally-' + side);

export const correspondenceRally = onCall(async (req) => {
  const { uid } = requireMember(req);
  const id = requireString(req.data?.matchId, 'matchId');
  return db.runTransaction(async (tx) => {
    const m = (await tx.get(matchRef(id))).data();
    const side = Object.entries(m?.seats ?? {}).find(([, s]) => s?.uid === uid)?.[0];
    if (
      !m ||
      !side ||
      !m.playerIds.includes(uid) ||
      m.status !== 'active' ||
      m.mode !== 'online' ||
      m.model !== 'views' ||
      m.pace !== 'daily' ||
      m.competition !== 'friendly' ||
      m.rulesetId !== 'starter-kit' ||
      m.recording?.initialRuntimeId !== reviewedRuntime
    )
      throw new HttpsError('permission-denied', 'Rally planning unavailable.');
    // The initial lobby summary says setup even for scenarios that start in Rally.
    const view = await tx.get(matchRef(id).collection(COL.views).doc(side));
    if (view.get('seq') !== m.actionCount || !view.get('json'))
      throw new HttpsError('aborted', 'Refresh your board.');
    const board = JSON.parse(view.get('json')) as GameState;
    const target = rallyTarget(board, side, prepareMatchScenario(m).scenario.firstSide);
    if (
      !target ||
      (board.phase === 'RPh' && m.summary.toMove !== board.attacker) ||
      m.actionCount !== req.data.count
    )
      throw new HttpsError('failed-precondition', 'The board changed. Reopen Rally orders.');
    const ref = planRef(id, side);
    const previous = (await tx.get(ref)).data() as SavedRally | undefined;
    const current =
      previous?.target === target
        ? previous
        : { revision: 0, target, runtime: reviewedRuntime, orders: [], finish: true };
    if (req.data.kind === 'read') return current;
    if (
      req.data.kind !== 'save' ||
      req.data.target !== target ||
      req.data.revision !== current.revision
    )
      throw new HttpsError('aborted', 'Orders changed. Reopen Rally orders.');
    let plan;
    try {
      plan = parseRally(req.data.plan);
    } catch {
      throw new HttpsError('invalid-argument', 'Invalid Rally orders.');
    }
    if (plan.orders.length) {
      // Only accept references the ordering seat could actually see.
      for (const order of plan.orders) {
        if (
          !order.ids.every(
            (piece, i) =>
              (order.type === 'vehicle.repair' && i === 1 && piece === 'ma') ||
              rallyHex(board, piece) === order.hex,
          )
        )
          throw new HttpsError('invalid-argument', 'Check the selected counters and hex.');
      }
    }
    const saved = { ...plan, target, runtime: reviewedRuntime, revision: current.revision + 1 };
    tx.set(ref, saved);
    return saved;
  });
});
