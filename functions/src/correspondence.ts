import type { DocumentReference, Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { decodeRecordedAction, queueExercise } from '@asl/content';
import { randomUUID } from 'node:crypto';
import { createExercise } from './lib/createExercise';
import { deepEqual, type Action, type GameState } from '@asl/engine';
import {
  COL,
  ROOM_VIEWER,
  type FullViewDoc,
  actionDocId,
  type MatchDoc,
  type MatchActionDoc,
} from '@asl/platform';
import { deadlineAfter, deadlineFor } from './lib/clock';
import { FieldValue, REPLAYS, db, now } from './lib/app';
import { requireMember, requireString } from './lib/auth';
import { summaryOf } from './lib/scenarios';
import { replayStoredMatch } from './lib/recordingRuntime';
import {
  roomStepOf,
  snapshotsOf,
  stepsOf,
  viewersOf,
  opaqueDecisionId,
  type ViewSeqs,
  type ViewStep,
  type ViewSnapshot,
} from './lib/views';
import { writeRoomMark, writeRoomStep, writeSnapshots, writeSteps } from './lib/viewStore';
import {
  advanceJournal,
  movementNotice,
  checkedJournal,
  initialJournal,
  journalRef,
  project,
  writeJournal,
  parseJournal,
  type Group,
  type Journal,
} from './lib/correspondence';
import {
  fireOptions,
  canHandBack,
  MAX_ACTIONS,
  planMovement,
  provisional,
  respond,
  type Game,
} from './lib/movementQueue';

interface Command {
  matchId: string;
  confirmed?: boolean;
  kind:
    | 'requestWithdrawal'
    | 'approveWithdrawal'
    | 'refuseWithdrawal'
    | 'cancelWithdrawal'
    | 'read'
    | 'submit'
    | 'open'
    | 'withdraw'
    | 'answer'
    | 'reveal'
    | 'confirmRemaining'
    | 'commit';
  count: number;
  revision: number;
  id: string;
  groups?: Group[];
  normalBoard?: boolean;
  action?: Partial<Action>;
  option?: number;
  handoff?: unknown;
  handBack?: boolean;
}
function requirePilot(ok: unknown): asserts ok {
  if (!ok)
    throw new HttpsError(
      'failed-precondition',
      'This correspondence decision is unavailable. Refresh the table.',
    );
}

// Both transient playback and accepted recording use exactly the Live redaction pipeline.
function playback(
  game: Game,
  actions: Action[],
  count: number,
  seed: string,
  bases: ViewSeqs,
  viewers: ReturnType<typeof viewersOf>,
) {
  const { engine } = game;
  let state = game.state;
  let snapshots: ViewSnapshot[] = [];
  const steps: ViewStep[] = [];
  // A read can span many expenditures. Only published writes use the batch limit.
  for (const action of actions) {
    const t = engine.submit(state, action);
    const view = stepsOf(engine, state, t, ++count, action.side, viewers, seed, bases);
    snapshots = view.snapshots;
    steps.push(...view.steps);
    bases = Object.fromEntries(snapshots.map((v) => [v.viewer, v.eventSeq]));
    state = t.state;
  }
  return { state, steps, snapshots, count };
}

// Only send the defender's declared pieces, public target hex and firing choices.
// Keep any target identity (including concealed units) and engine IDs on the server.
function defenseDetails(action: Action) {
  if (['defFire', 'defPass', 'defRofDecline'].includes(action.type)) return {};
  const fields = (action['shot'] ?? action['pf'] ?? action) as Record<string, unknown>;
  const keys = [
    'weapon',
    'unit',
    'units',
    'vehicle',
    'with',
    'director',
    'target',
    'targetType',
    'ammo',
    'ca',
    'vca',
    'tca',
    'intensive',
    'backblast',
  ];
  return {
    details: Object.fromEntries(
      keys.filter((key) => Object.hasOwn(fields, key)).map((key) => [key, fields[key]]),
    ),
  };
}

async function run(tx: Transaction, uid: string, cmd: Command) {
  const id = requireString(cmd.matchId, 'matchId');
  requirePilot(!id.includes('/'));
  const record = journalRef(db, id);
  const ref = record.parent.parent! as DocumentReference<MatchDoc>;
  const [parent, stored] = await tx.getAll(ref, record);
  const match = parent!.data() as MatchDoc | undefined;
  requirePilot(
    match?.pace === 'daily' &&
      match.recording &&
      !match.seed &&
      match.status === 'active' &&
      match.model === 'views' &&
      match.competition === 'friendly' &&
      match.playerIds.includes(uid) &&
      Object.values(match.seats).some((s) => s?.uid === uid),
  );
  const [priv, recording] = await Promise.all([
    tx.get(ref.collection(COL.private).doc('game')),
    tx.get(ref.collection(COL.actions).orderBy('seq')),
  ]);
  const seed = priv.get('seed') as string;
  requirePilot(seed && recording.size === match.actionCount);
  const actions = recording.docs.map((doc, i) => {
    const a = doc.data() as MatchActionDoc;
    requirePilot(a.seq === i + 1);
    return decodeRecordedAction(a);
  });
  const saved = stored!.exists ? parseJournal(stored!.get('json') as string) : undefined;
  const start = saved?.exchange?.schedule?.start;
  let submitted: GameState | undefined;
  let beforeFrame: GameState | undefined;
  const recorded = saved?.exchange?.recordedInFrame ?? 0;
  const game = await replayStoredMatch(match, seed, actions, (step) => {
    if (recorded && step.actionIndex === match.actionCount - recorded) beforeFrame = step.before;
    if (step.actionIndex === start?.count) submitted = step.before;
  });
  const { engine, state, runtimeId } = game;
  const decision = engine.currentDecision(state);
  requirePilot(decision);
  const key = opaqueDecisionId(seed, decision.id);
  const initial = initialJournal(
    match,
    { count: match.actionCount, actor: decision.owner, runtime: runtimeId, decisionId: key },
    engine.ruleset.id,
  );
  let j: Journal = saved ?? initial;
  // A regular single action between queues starts a fresh base.
  if (!j.exchange && j.count < match.actionCount) j = initial;
  const side = checkedJournal(match, j, uid, runtimeId);
  requirePilot(j.decisionId === key);
  const viewers = viewersOf(match, state.sides);
  const docs = await tx.getAll(...viewers.map((v) => ref.collection(COL.views).doc(v.viewer)));
  const bases: ViewSeqs = {};
  for (const doc of docs) {
    requirePilot(doc.get('seq') === j.count && Number.isSafeInteger(doc.get('eventSeq')));
    bases[doc.id] = doc.get('eventSeq') as number;
  }
  const room = match.roomServed
    ? ((await tx.get(ref.collection(COL.views).doc(ROOM_VIEWER))).data() as FullViewDoc | undefined)
    : undefined;
  if (match.roomServed) requirePilot(room);
  let committedBoard: GameState | undefined;
  let revealedSteps: ViewStep[] | undefined;
  let live: Game = game;
  function commit(prefix: Action[], review?: Journal, published = review?.exchange?.revealed) {
    requirePilot(prefix.length <= MAX_ACTIONS);
    const accepted = playback(game, prefix, j.count, seed, bases, viewers);
    const d = engine.currentDecision(accepted.state);
    requirePilot(d && !accepted.state.result);
    const position = {
      actor: d.owner,
      count: accepted.count,
      decisionId: opaqueDecisionId(seed, d.id),
    };
    // Advance the recording and the review cursor in one transaction. The
    // defender's remaining responses still replay from this exact position.
    if (review)
      requirePilot(
        review.exchange &&
          d.owner ===
            (review.exchange.recordedInFrame ? review.exchange.defender : review.exchange.mover) &&
          prefix.length,
      );
    const owner = review?.actor ?? d.owner;
    const next: Journal = review
      ? {
          ...review,
          ...position,
          actor: owner,
          exchange: { ...review.exchange!, published },
        }
      : advanceJournal(j, side, { kind: 'commit', ...position });
    prefix.forEach((a, i) => {
      const seq = j.count + i + 1;
      tx.create(ref.collection(COL.actions).doc(actionDocId(seq)), {
        seq,
        json: JSON.stringify(a),
        runtimeId,
        at: now(),
      });
    });
    if (room) {
      const original = { seq: room.seq, held: room.held ?? null };
      let mark = original;
      let before = game.state;
      for (const [i, action] of prefix.entries()) {
        const transition = engine.submit(before, action);
        const next = roomStepOf(before, transition, j.count + i + 1, action.side, mark);
        writeRoomStep(tx, ref, next.step);
        mark = next.mark;
        before = transition.state;
      }
      writeRoomMark(tx, ref, mark, original);
    }
    live = { engine, state: accepted.state };
    for (const snapshot of accepted.snapshots) bases[snapshot.viewer] = snapshot.eventSeq;
    writeSteps(tx, ref, accepted.steps);
    committedBoard = accepted.snapshots.find((v) => v.viewer === side)!.state;
    writeSnapshots(tx, ref, accepted.snapshots);
    if (review || cmd.kind === 'confirmRemaining')
      revealedSteps = accepted.steps.filter((step) => step.viewer === side);
    if (review) {
      for (const doc of docs) {
        const movement = movementNotice(next, doc.id);
        if (movement) tx.update(doc.ref, { movement });
      }
    }
    tx.update(ref, {
      actionCount: accepted.count,
      summary: { ...summaryOf(engine, accepted.state), toMove: owner, seq: accepted.count },
      updatedAt: now(),
      undo: null,
      deadline:
        review && match!.deadline?.side === owner
          ? { ...match!.deadline, seq: accepted.count }
          : deadlineAfter(match!, engine, accepted.state, accepted.count),
    });
    return next;
  }
  function submit(groups: unknown, handoff: unknown) {
    const plan = planMovement(game, side, groups, handoff);
    if (cmd.normalBoard === true) plan.schedule.start = { count: j.count, eventSeq: bases[side]! };
    const first = plan.schedule.frames[0];
    return first
      ? advanceJournal(j, side, { kind: 'submit', ...plan, prompt: first.hex })
      : commit(plan.schedule.tail);
  }
  if (cmd.kind !== 'read') {
    const requestId = requireString(cmd.id, 'id', 128);
    if (!(
      j.receipt?.uid === uid &&
      j.receipt.id === requestId &&
      j.receipt.version === j.version
    )) {
      requirePilot(cmd.count === j.count && cmd.revision === j.revisions[side]);
      switch (cmd.kind) {
        case 'confirmRemaining': {
          const x = j.exchange;
          requirePilot(
            cmd.normalBoard &&
              start &&
              x &&
              x.mover === side &&
              x.prompt === null &&
              x.revealed > 0 &&
              x.revealed === x.published,
          );
          const remaining = x.responses[x.revealed - 1]!.remaining;
          // Friendly games: immediate acceptance can indirectly reveal how far
          // defensive review progressed. Keep that distinction out of the UI.
          // Only identical orders may reuse the saved responses and dice.
          requirePilot(
            remaining?.length &&
              deepEqual(cmd.groups, remaining) &&
              deepEqual(cmd.handoff, x.schedule?.handoff),
          );
          if (x.revealed < x.responses.length) {
            // Bound writes without splitting an expenditure or its follow-up shots.
            let review = j;
            const prefix: Action[] = [];
            for (const response of x.responses.slice(x.revealed)) {
              if (prefix.length + response.actions.length > MAX_ACTIONS) break;
              prefix.push(...response.actions);
              review = advanceJournal(review, side, { kind: 'reveal' });
            }
            requirePilot(prefix.length);
            j = commit(prefix, review);
            break;
          }
          // Only unresolved orders remain. Close and resubmit atomically so
          // invalid orders leave the mover on the same editable position.
          j = advanceJournal(j, side, {
            kind: 'commit',
            count: j.count,
            actor: decision.owner,
            decisionId: key,
          });
          j = submit(remaining, x.schedule?.handoff);
          break;
        }
        case 'submit': {
          requirePilot(!j.exchange && j.actor === side);
          j = submit(cmd.groups, cmd.handoff);
          break;
        }
        case 'requestWithdrawal':
          requirePilot(cmd.confirmed === true);
          j = advanceJournal(j, side, { kind: cmd.kind, confirmed: true });
          break;
        case 'approveWithdrawal':
        case 'refuseWithdrawal':
        case 'cancelWithdrawal':
        case 'open':
        case 'withdraw':
          j = advanceJournal(j, side, { kind: cmd.kind });
          break;
        case 'reveal': {
          const review = advanceJournal(j, side, { kind: 'reveal' });
          j =
            review.exchange!.revealed <= (review.exchange!.published ?? 0)
              ? review
              : cmd.normalBoard === true ||
                  j.exchange?.published ||
                  review.exchange!.responses.reduce((n, r) => n + r.actions.length, 0) > MAX_ACTIONS
                ? commit(provisional(review, side), review)
                : review;
          break;
        }
        case 'answer': {
          const previous = j.exchange;
          requirePilot(j.exchange?.undo !== 'pending');
          if (cmd.normalBoard === true) requirePilot(cmd.action && typeof cmd.action === 'object');
          j = advanceJournal(
            j,
            side,
            respond(
              // Reconstruct the whole expenditure for casualty and handoff rules.
              beforeFrame ? { engine, state: beforeFrame } : game,
              j,
              side,
              cmd.normalBoard === true ? cmd.action! : cmd.option!,
              cmd.handBack === true,
              submitted,
            ),
          );
          const x = j.exchange!;
          // Group shots for replay only. Record the open window one action
          // at a time, stopping before any later private movement.
          if (start && previous) {
            const firstDefense = x.responses.findIndex((r) =>
              r.actions.some((a) => a.side === x.defender && a.type !== 'defPass'),
            );
            if (x.responses.length > previous.responses.length) {
              const through = firstDefense < 0 ? x.responses.length : firstDefense + 1;
              const prefix = x.responses
                .slice(x.published ?? 0, through)
                .flatMap((r) => r.actions)
                .slice(recorded);
              delete x.recordedInFrame;
              if (prefix.length) j = commit(prefix, j, through);
            } else if (firstDefense < 0) {
              const prefix = provisional(j, side);
              x.recordedInFrame = recorded + prefix.length;
              j = commit(prefix, j, x.published ?? 0);
            }
          }
          break;
        }
        case 'commit': {
          const x = j.exchange;
          requirePilot(x && side === x.mover && x.revealed > 0 && x.prompt === null);
          // Finishing review only releases the unplayed orders. Legacy exercises
          // can still have an unpublished prefix to record.
          j =
            x.published === x.revealed
              ? advanceJournal(j, side, {
                  kind: 'commit',
                  actor: decision.owner,
                  count: j.count,
                  decisionId: key,
                })
              : commit(provisional(j, side));
          break;
        }
        default:
          requirePilot(false);
      }
      j.receipt = { uid, id: requestId, version: j.version };
      writeJournal(tx, db, id, j);
      // Existing seat listeners receive handoffs without polling the private journal.
      // A recording write already replaced the snapshots and their notices.
      if (!committedBoard) {
        // Opening, answering another shot or revealing another step does not buy more time.
        const x = j.exchange;
        const defense = x && (x.prompt != null || x.undo === 'pending');
        const owner = defense ? x.defender : decision.owner;
        const cls = defense ? 'interrupt' : decision.deadlineClass;
        if (
          match.deadline?.side !== owner ||
          match.deadline.class !== cls ||
          match.deadline.seq !== j.count
        ) {
          tx.update(ref, {
            'summary.toMove': owner,
            deadline: deadlineFor(match, { ...decision, owner, deadlineClass: cls }, j.count),
            updatedAt: now(),
          });
        }
        for (const doc of docs) {
          if (!Object.hasOwn(j.seats, doc.id)) continue;
          const movement = movementNotice(j, doc.id);
          if ((doc.get('movement') ?? null) !== movement)
            tx.update(doc.ref, { movement: movement ?? FieldValue.delete() });
        }
      }
    }
  }
  const view = { ...project(j, uid), count: j.count };
  const x = j.exchange;
  // Rewind only the mover's review. The match and both live seats stay at the
  // published position, even across reloads or repeated reveal requests.
  if (
    start &&
    submitted &&
    x &&
    side === x.mover &&
    !x.prompt &&
    x.revealed <= (x.published ?? 0)
  ) {
    const base = { [side]: start.eventSeq };
    const shown = x.responses.slice(0, x.revealed).flatMap((r) => r.actions);
    const seat = [{ side, viewer: side }];
    if (!shown.length)
      return {
        ...view,
        confirmedBoard: snapshotsOf(engine, submitted, start.count, seat, seed, base)[0]!.state,
      };
    const replay = playback({ engine, state: submitted }, shown, start.count, seed, base, seat);
    return { ...view, snapshot: replay.snapshots[0], steps: replay.steps };
  }
  const visible = provisional(j, side);
  if (
    (!visible.length && !(x?.recordedInFrame && side === x.defender)) ||
    j.exchange?.undo === 'pending'
  )
    return {
      ...view,
      ...(revealedSteps ? { steps: revealedSteps } : {}),
      confirmedBoard:
        committedBoard ??
        snapshotsOf(engine, state, j.count, [{ side, viewer: side }], seed, bases)[0]!.state,
    };
  const seat = [{ side, viewer: side }];
  const current = visible.length
    ? playback(live, visible, j.count, seed, bases, seat)
    : {
        state: live.state,
        snapshots: snapshotsOf(engine, live.state, j.count, seat, seed, bases),
        steps: [],
      };
  if (cmd.normalBoard === true) {
    const decision = engine.currentDecision(current.state);
    return {
      ...view,
      canHandBack:
        view.stage === 'defend' &&
        (decision?.kind === 'firstFire' || decision?.kind === 'rofResidual') &&
        canHandBack(j.exchange?.schedule?.volley ?? []),
      snapshot: current.snapshots[0],
      ...(cmd.kind === 'open' && visible.length
        ? { playbackBase: snapshotsOf(engine, live.state, j.count, seat, seed, bases)[0]!.state }
        : {}),
      steps: [...(revealedSteps ?? []), ...current.steps],
    };
  }
  const options =
    j.exchange?.defender === side && j.exchange.prompt
      ? fireOptions({ engine, state: current.state }, side).map((a, index) => ({
          index,
          type: a.type,
          ...(a.type === 'defPass' && canHandBack(j.exchange?.schedule?.volley ?? [])
            ? { canHandBack: true }
            : {}),
          ...defenseDetails(a),
          ...(a.type === 'defFire' ? { decl: a['decl'] } : {}),
          ...(a.type === 'defRofDecline' ? { sw: a['sw'] } : {}),
        }))
      : [];
  return { ...view, options, snapshot: current.snapshots[0], steps: current.steps };
}

// Stable exercise links point both seats at a new recording on reset. Never
// rewrite the old recording or apply an old tab's commands to the new one.
async function exercise(
  tx: Transaction,
  uid: string,
  email: unknown,
  cmd: Command & {
    exerciseKit: string;
    exerciseRun?: string;
    resetExercise?: boolean;
  },
) {
  requirePilot(
    process.env['FUNCTIONS_EMULATOR'] === 'true' &&
      process.env['GCLOUD_PROJECT'] === 'demo-asl-web' &&
      /^127\.0\.0\.1:\d+$/.test(process.env['FIRESTORE_EMULATOR_HOST'] ?? '') &&
      /^queue-[a-f0-9-]{36}$/.test(cmd.matchId),
  );
  const root = db.collection(COL.matches).doc(cmd.matchId);
  const pointer = root.collection(COL.private).doc('exercise');
  const [table, current] = await tx.getAll(root, pointer);
  const { scenario } = queueExercise(cmd.exerciseKit);
  const seats = table!.get('seats');
  requirePilot(
    table!.get('scenarioId') === scenario.id &&
      scenario.sides.some(
        ({ side }) =>
          seats[side]?.uid === uid && email === side + '-' + cmd.matchId + '@example.test',
      ),
  );
  const exerciseRun = current!.get('run') ?? cmd.matchId;
  if (cmd.resetExercise) {
    requirePilot(cmd.exerciseRun === exerciseRun && cmd.kind === 'read');
    const next = 'queue-' + randomUUID();
    await createExercise(tx, next, cmd.exerciseKit, seats);
    tx.set(pointer, { run: next });
    return { exerciseRun: next };
  }
  requirePilot(cmd.kind === 'read' || cmd.exerciseRun === exerciseRun);
  return { ...(await run(tx, uid, { ...cmd, matchId: exerciseRun })), exerciseRun };
}

export const correspondenceMovement = onCall(REPLAYS, async (req) => {
  const { uid, token } = requireMember(req);
  try {
    // Serialize like stored views so optional undefined fields never reach the callable transport.
    return JSON.parse(
      JSON.stringify(
        await db.runTransaction(async (tx) =>
          req.data.exerciseKit
            ? exercise(tx, uid, token.email, req.data)
            : run(tx, uid, req.data as Command),
        ),
      ),
    );
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError(
      'failed-precondition',
      'Cannot apply that queue or decision. Refresh or use individual movement.',
    );
  }
});
