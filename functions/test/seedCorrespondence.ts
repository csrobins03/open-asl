// Two distinct Auth emulator accounts and a new private movement table.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { deleteApp, getApp } from 'firebase-admin/app';
import { queueExercise, FixtureBuilder } from '@asl/content';
import { COL, actionDocId } from '@asl/platform';
import { adminAuth, db } from '../src/lib/app';
import { runtimes, runtimeManifest } from '../src/lib/recordingRuntime';
import { snapshotsOf } from '../src/lib/views';

async function seed() {
  assert.equal(process.env['GCLOUD_PROJECT'], 'demo-asl-web');
  for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'])
    assert.match(process.env[key] ?? '', /^127\.0\.0\.1:\d+$/);
  const id = 'queue-' + randomUUID();
  const seats: Record<string, { uid: string }> = {};
  const kit = process.argv[2] ?? 'sk1';
  const { scenario } = queueExercise(kit);
  for (const { side } of scenario.sides) {
    const { uid } = await adminAuth.createUser({
      email: side + '-' + id + '@example.test',
      password: 'demo-only',
      emailVerified: true,
    });
    await adminAuth.setCustomUserClaims(uid, { member: true });
    seats[side] = { uid };
  }
  const runtimeId = runtimeManifest.currentId;
  await runtimes.ensure(runtimeId);
  const seed = 'pbem10';
  const { engine, state } = runtimes.registry.runtime(runtimeId).create(scenario, seed);
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until('MPh');
  const count = f.actions.length;
  const ref = db.collection(COL.matches).doc(id);
  const batch = db.batch();
  batch.create(ref, {
    scenarioId: scenario.id,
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
  await batch.commit();
  for (const side of Object.keys(seats))
    console.log(
      'http://127.0.0.1:5173/?fixture=correspondence-online&match=' +
        id +
        '&kit=' +
        kit +
        '&seat=' +
        side,
    );
}
void seed().finally(() => deleteApp(getApp()));
