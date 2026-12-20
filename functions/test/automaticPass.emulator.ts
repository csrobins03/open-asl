// Exercise the actual daily submitAction transaction using an empty German Rally.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { deleteApp, getApp } from 'firebase-admin/app';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { DEMO_SCENARIO } from '@asl/content';
import { COL, actionDocId } from '@asl/platform';
import { db } from '../src/lib/app';
import { submitAction } from '../src/online';
import { emptyRallyReason, reviewedRuntime } from '../src/lib/automaticPass';

async function check() {
  assert.match(process.env['FIRESTORE_EMULATOR_HOST'] ?? '', /^127\.0\.0\.1:\d+$/);
  assert.equal(process.env['GCLOUD_PROJECT'], 'demo-asl-web');
  assert.equal(process.env['FUNCTIONS_EMULATOR'], 'true');
  for (const pace of ['live', 'daily']) {
    const ref = db.collection(COL.matches).doc('rally-' + randomUUID());
    const scenario = {
      ...DEMO_SCENARIO,
      forces: DEMO_SCENARIO.forces.map((f) =>
        f.side === 'ge' ? { ...f, units: f.units.map((u) => ({ ...u, withSw: [] })) } : f,
      ),
    };
    try {
      const batch = db.batch();
      batch.create(ref, {
        mode: 'online',
        status: 'active',
        model: 'views',
        competition: 'friendly',
        pace,
        playerIds: ['a', 'b'],
        seats: { am: { uid: 'a' }, ge: { uid: 'b' } },
        actionCount: 0,
        recording: {
          format: 1,
          initialRuntimeId: reviewedRuntime,
          scenarioJson: JSON.stringify(scenario),
        },
      });
      batch.create(ref.collection(COL.private).doc('game'), { seed: 'pbem10' });
      for (const side of ['am', 'ge', 'public'])
        batch.create(ref.collection(COL.views).doc(side), { seq: 0, eventSeq: 0 });
      await batch.commit();
      const result = await submitAction.run({
        auth: { uid: 'a', token: { member: true } },
        data: { matchId: ref.id, seq: 1, action: { type: 'endPhase' } },
      } as unknown as CallableRequest);
      const n = pace === 'daily' ? 2 : 1;
      assert.equal(result.seq, n);
      const parent = await ref.get();
      assert.equal(parent.get('actionCount'), n);
      assert.equal(parent.get('deadline.side'), pace === 'daily' ? 'am' : 'ge');
      assert.equal(parent.get('summary.phase'), pace === 'daily' ? 'PFPh' : 'RPh');
      const doc = await ref.collection(COL.actions).doc(actionDocId(n)).get();
      assert.equal(doc.get('automaticReason'), pace === 'daily' ? emptyRallyReason : undefined);
      for (const side of ['am', 'ge', 'public']) {
        const v = ref.collection(COL.views).doc(side);
        assert.equal((await v.get()).get('seq'), n);
        assert.equal(
          (await v.collection(COL.steps).doc(actionDocId(n)).get()).get('automaticReason'),
          doc.get('automaticReason'),
        );
      }
    } finally {
      await db.recursiveDelete(ref);
    }
  }
  console.log('Verified automatic Rally recording, deadline and views against Live.');
}
void check().finally(() => deleteApp(getApp()));
