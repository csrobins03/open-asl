// Two distinct Auth emulator accounts and a new private movement table.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { deleteApp, getApp } from 'firebase-admin/app';
import { queueExercise } from '@asl/content';
import { adminAuth, db } from '../src/lib/app';
import { createExercise } from '../src/lib/createExercise';

async function seed() {
  assert.equal(process.env['GCLOUD_PROJECT'], 'demo-asl-web');
  for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'])
    assert.match(process.env[key] ?? '', /^127\.0\.0\.1:\d+$/);
  const id = 'queue-' + randomUUID();
  const seats: Record<string, { uid: string; displayName: string }> = {};
  const accounts = process.argv.slice(3);
  assert(accounts.length === 0 || accounts.length === 2);
  const kit = process.argv[2] ?? 'sk1';
  const { scenario } = queueExercise(kit);
  for (const [i, { side, name }] of scenario.sides.entries()) {
    if (accounts.length) {
      const account = await adminAuth.getUserByEmail(accounts[i]!);
      seats[side] = { uid: account.uid, displayName: account.displayName ?? name };
      continue;
    }
    const { uid } = await adminAuth.createUser({
      email: side + '-' + id + '@example.test',
      password: 'demo-only',
      emailVerified: true,
    });
    await adminAuth.setCustomUserClaims(uid, { member: true });
    seats[side] = { uid, displayName: name };
  }
  assert.equal(new Set(Object.values(seats).map((s) => s.uid)).size, 2);
  const batch = db.batch();
  await createExercise(batch, id, kit, seats, process.env['RALLY'] === '1' ? 'RPh' : 'MPh');
  await batch.commit();
  if (accounts.length) {
    console.log('http://127.0.0.1:5173/app/match/' + id);
    return;
  }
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
