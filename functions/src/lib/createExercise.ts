import type { Transaction, WriteBatch } from 'firebase-admin/firestore';
import { FixtureBuilder, queueExercise } from '@asl/content';
import { COL, actionDocId } from '@asl/platform';
import { db } from './app';
import { runtimes, runtimeManifest } from './recordingRuntime';
import { summaryOf } from './scenarios';
import { snapshotsOf } from './views';

// Shared by the local seed script and the emulator-only reset.
export async function createExercise(
  batch: Transaction | WriteBatch,
  id: string,
  kit: string,
  seats: Record<string, { uid: string; displayName: string }>,
  phase: 'RPh' | 'MPh' = 'MPh',
) {
  const { scenario } = queueExercise(kit);
  const runtimeId = runtimeManifest.currentId;
  await runtimes.ensure(runtimeId);
  const seed = 'pbem10';
  const { engine, state } = runtimes.registry.runtime(runtimeId).create(scenario, seed);
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until(phase);
  const count = f.actions.length;
  const ref = db.collection(COL.matches).doc(id);
  batch.create(ref, {
    scenarioId: scenario.id,
    createdBy: seats[scenario.firstSide]!.uid,
    scenarioTitle: scenario.title,
    balance: [],
    rulesetId: 'starter-kit',
    rulesetVersionHash: engine.ruleset.versionHash,
    summary: { ...summaryOf(engine, f.state), seq: count },
    createdAt: new Date(),
    updatedAt: new Date(),
    mode: 'online',
    status: 'active',
    model: 'views',
    visibility: 'private',
    competition: 'friendly',
    pace: 'daily',
    playerIds: Object.values(seats).map((s) => s.uid),
    seats,
    actionCount: count,
    recording: {
      format: 1,
      initialRuntimeId: runtimeId,
      scenarioJson: JSON.stringify(scenario),
    },
  });
  batch.create(ref.collection(COL.private).doc('game'), { seed });
  f.actions.forEach((action, i) =>
    batch.create(ref.collection(COL.actions).doc(actionDocId(i + 1)), {
      seq: i + 1,
      json: JSON.stringify(action),
      runtimeId,
    }),
  );
  for (const v of snapshotsOf(
    engine,
    f.state,
    count,
    f.state.sides.map((side) => ({ side, viewer: side })),
    seed,
    {},
  ))
    batch.create(ref.collection(COL.views).doc(v.viewer), {
      seq: count,
      eventSeq: 0,
      side: v.side,
      json: JSON.stringify(v.state),
    });
}
