// Exercise the actual daily submitAction transaction using an empty German Rally.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { deleteApp, getApp } from 'firebase-admin/app';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { newGame, DEMO_SCENARIO } from '@asl/content';
import { queuedRallyReason, COL, ROOM_VIEWER, actionDocId } from '@asl/platform';
import { db } from '../src/lib/app';
import { correspondenceRally, planRef } from '../src/rallyOrders';
import { submitAction, requestUndo } from '../src/online';
import { emptyRallyReason, reviewedRuntime } from '../src/lib/automaticPass';

async function check() {
  assert.match(process.env['FIRESTORE_EMULATOR_HOST'] ?? '', /^127\.0\.0\.1:\d+$/);
  assert.equal(process.env['GCLOUD_PROJECT'], 'demo-asl-web');
  assert.equal(process.env['FUNCTIONS_EMULATOR'], 'true');
  for (const mode of [
    'live',
    'daily',
    'ordered',
    'planned',
    'withdrawn',
    'room',
    'done',
    'cancelDone',
  ]) {
    const pace = mode === 'live' ? 'live' : 'daily';
    const done = mode === 'done' || mode === 'cancelDone';
    const planning =
      done || mode === 'ordered' || mode === 'planned' || mode === 'room' || mode === 'withdrawn';
    const ref = db.collection(COL.matches).doc('rally-' + randomUUID());
    const scenario = planning
      ? DEMO_SCENARIO
      : {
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
        roomServed: mode === 'room',
        competition: 'friendly',
        pace,
        rulesetId: 'starter-kit',
        summary: { phase: 'setup', attacker: 'am', toMove: 'am', turn: 1, seq: 0 },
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
        batch.create(ref.collection(COL.views).doc(side), {
          seq: 0,
          eventSeq: 0,
          ...(planning && side === 'ge'
            ? { json: JSON.stringify(newGame(scenario, 'pbem10').state) }
            : {}),
        });
      if (mode === 'room')
        batch.create(ref.collection(COL.views).doc(ROOM_VIEWER), {
          seq: 0,
          held: null,
          rewinds: 0,
        });
      await batch.commit();
      const request = (uid: string, kind: string, params = {}) =>
        correspondenceRally.run({
          auth: { uid, token: { member: true } },
          data: { matchId: ref.id, count: 0, kind, ...params },
        } as unknown as CallableRequest);
      if (planning) {
        const initial = await request('b', 'read');
        const transfer = {
          type: 'rally.transfer',
          hex: 'yP5',
          ids: ['ge.0.0.ge.467.1.sw1', 'ge.4.0.ge.L81.1'],
        };
        const repair = {
          type: 'rally.repair',
          ids: ['ge.0.0.ge.467.1', transfer.ids[0]],
          hex: 'yP5',
        };
        const ordered = mode === 'ordered';
        const orders = done
          ? []
          : ordered
            ? [
                transfer,
                {
                  type: 'rally.transfer',
                  hex: 'yP6',
                  ids: ['ge.3.0.ge.447.1.sw2', 'ge.1.0.ge.467.1'],
                },
              ]
            : [repair, transfer];
        const params = {
          target: initial.target,
          revision: initial.revision,
          plan: { orders, finish: done ? 'done' : ordered ? 'afterOrders' : false },
        };
        await assert.rejects(
          request('b', 'save', {
            ...params,
            plan: { orders: [{ ...transfer, ids: ['unknown', 'unknown'] }], finish: true },
          }),
        );
        const saved = await request('b', 'save', params);
        assert.deepEqual((await request('b', 'read')).orders, orders);
        await assert.rejects(request('b', 'save', params));
        await assert.rejects(request('a', 'read'));
        await assert.rejects(request('other', 'read'));
        if (mode === 'withdrawn' || mode === 'cancelDone')
          await request('b', 'save', {
            ...params,
            revision: saved.revision,
            plan: { orders: [], finish: true },
          });
        assert.equal((await ref.get()).get('actionCount'), 0);
        assert.equal((await ref.collection(COL.actions).get()).size, 0);
      } else if (pace === 'live') await assert.rejects(request('b', 'read'));
      const result = await submitAction.run({
        auth: { uid: 'a', token: { member: true } },
        data: { matchId: ref.id, seq: 1, action: { type: 'endPhase' } },
      } as unknown as CallableRequest);
      const n =
        mode === 'ordered'
          ? 4
          : mode === 'planned' || mode === 'room' || mode === 'daily' || mode === 'done'
            ? 2
            : 1;
      assert.equal(result.seq, n);
      if (mode === 'room') {
        const room = ref.collection(COL.views).doc(ROOM_VIEWER);
        assert.equal((await room.get()).get('seq'), n);
        assert.equal((await room.collection(COL.steps).get()).size, n);
      }
      const parent = await ref.get();
      assert.equal(parent.get('actionCount'), n);
      assert.equal(
        parent.get('deadline.side'),
        mode === 'daily' || mode === 'done' || mode === 'ordered' ? 'am' : 'ge',
      );
      assert.equal(
        parent.get('summary.phase'),
        mode === 'daily' || mode === 'done' || mode === 'ordered' ? 'PFPh' : 'RPh',
      );
      const doc = await ref.collection(COL.actions).doc(actionDocId(n)).get();
      if (planning) {
        assert.equal((await planRef(ref.id, 'ge').get()).exists, false);
        assert.equal(
          JSON.parse(doc.get('json')).type,
          mode === 'planned' || mode === 'room' ? 'rally.transfer' : 'endPhase',
        );
        await assert.rejects(request('b', 'read', { count: n }));
      }
      assert.equal(
        doc.get('automaticReason'),
        mode === 'daily'
          ? emptyRallyReason
          : mode === 'ordered' || mode === 'done'
            ? queuedRallyReason
            : undefined,
      );
      for (const side of ['am', 'ge', 'public']) {
        const v = ref.collection(COL.views).doc(side);
        assert.equal((await v.get()).get('seq'), n);
        const notes = (await v.collection(COL.steps).doc(actionDocId(1)).get()).get('rallyNotes');
        if (side === 'ge' && (mode === 'planned' || mode === 'room'))
          assert.match(notes[0], /needs no repair/);
        else assert.equal(notes, undefined);
        assert.equal(
          (await v.collection(COL.steps).doc(actionDocId(n)).get()).get('automaticReason'),
          doc.get('automaticReason'),
        );
      }
      if (pace === 'daily') {
        const at = doc.get('at').toMillis();
        const undo = (uid: string, seq = n, rallyEndAt = at) =>
          requestUndo.run({
            auth: { uid, token: { member: true } },
            data: { matchId: ref.id, seq, rallyEndAt },
          } as unknown as CallableRequest);
        await assert.rejects(undo('b'));
        await assert.rejects(undo('a', n, at - 1));
        if (mode === 'daily' || mode === 'withdrawn' || mode === 'cancelDone') {
          await undo('a');
          const restored = await ref.get();
          assert.equal(restored.get('actionCount'), 0);
          assert.equal(restored.get('summary.phase'), 'RPh');
          assert.equal(restored.get('summary.toMove'), 'am');
          assert.equal(restored.get('deadline.side'), 'am');
          assert.equal((await ref.collection(COL.actions).get()).size, 0);
          for (const side of ['am', 'ge', 'public']) {
            const view = ref.collection(COL.views).doc(side);
            assert.equal((await view.get()).get('seq'), 0);
            assert.equal((await view.collection(COL.steps).get()).size, 0);
          }
          await assert.rejects(undo('a'));
        } else await assert.rejects(undo('a'));
      }
    } finally {
      await db.recursiveDelete(ref);
    }
  }
  console.log('Verified automatic Rally recording, deadline and views against Live.');
}
void check().finally(() => deleteApp(getApp()));
