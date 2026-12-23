// Run with a loopback Firestore emulator and GCLOUD_PROJECT=demo-asl-web.
import { previewPaths } from '@asl/content';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { deleteApp, getApp } from 'firebase-admin/app';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { DEMO_SCENARIO, immediateHandoff, FixtureBuilder } from '@asl/content';
import { COL, ROOM_VIEWER, actionDocId } from '@asl/platform';
import { createExercise } from '../src/lib/createExercise';
import { db } from '../src/lib/app';
import { runtimes, runtimeManifest } from '../src/lib/recordingRuntime';
import { correspondenceMovement } from '../src/correspondence';
import { submitAction, claimTimeout } from '../src/online';
import { journalRef } from '../src/lib/correspondence';
import { newUserDoc, userRef } from '../src/lib/users';
import { sendInvite, respondToInvite } from '../src/invites';
import { leaveMatch, matchRef } from '../src/matches';

async function challenge() {
  const a = randomUUID(),
    b = randomUUID();
  const request = (uid: string, data: object) =>
    ({ auth: { uid, token: { member: true } }, data }) as unknown as CallableRequest;
  const ids = [a, b];
  let inviteId, matchId;
  try {
    for (const id of ids)
      await userRef(id).create({
        ...newUserDoc(id + '@example.com', id, new Date()),
        activeMatchId: 'existing-live',
      });
    const offer = {
      toUid: b,
      scenarioId: DEMO_SCENARIO.id,
      competition: 'friendly',
      side: 'am',
      pace: 'daily',
    };
    await assert.rejects(sendInvite.run(request(a, { ...offer, pace: 'live' })));
    ({ inviteId } = await sendInvite.run(request(a, offer)));
    await respondToInvite.run(request(b, { inviteId, response: 'decline' }));
    ({ inviteId } = await sendInvite.run(request(a, offer)));
    ({ matchId } = await respondToInvite.run(request(b, { inviteId, response: 'accept' })));
    assert(matchId);
    const table = await matchRef(matchId).get();
    assert.equal(table.get('pace'), 'daily');
    assert(table.get('deadline.at'));
    await leaveMatch.run(request(a, { matchId }));
    for (const id of ids)
      assert.equal((await userRef(id).get()).get('activeMatchId'), 'existing-live');
  } finally {
    if (matchId) await db.recursiveDelete(matchRef(matchId));
    if (inviteId) await db.collection(COL.invites).doc(inviteId).delete();
    for (const id of ids) await userRef(id).delete();
  }
}

// More than 80 actions across multiple vehicles, published as the defender passes.
async function armorBatches() {
  const matchId = 'armor-' + randomUUID();
  const ref = journalRef(db, matchId).parent.parent!;
  const call = (uid: string, kind: string, params: Record<string, unknown> = {}) =>
    correspondenceMovement.run({
      auth: { uid, token: { member: true } },
      data: { matchId, kind, id: randomUUID(), normalBoard: true, ...params },
    } as unknown as CallableRequest);
  const batch = db.batch();
  await createExercise(batch, matchId, 'sk3', {
    am: { uid: 'a', displayName: 'Mover' },
    ge: { uid: 'b', displayName: 'Defender' },
  });
  await batch.commit();
  try {
    const initial = await call('a', 'read');
    const groups = ['yL1', 'yM2', 'yM8', 'yL6', 'yL4'].map((from) => {
      const vehicle = Object.keys(initial.confirmedBoard.pieces).find(
        (k) => initial.confirmedBoard.pieces[k].loc.hex === from,
      )!;
      assert(vehicle);
      return {
        id: vehicle,
        from,
        path: [],
        units: [vehicle],
        doubleTime: false,
        commands: [
          JSON.stringify({ type: 'vmove.begin', vehicle }),
          ...Array(8).fill('{"type":"vmove.delay","mp":1}'),
          '{"type":"vmove.end"}',
        ],
      };
    });
    const base = initial.count;
    await call('a', 'submit', { count: base, revision: initial.revision, groups });
    const inbox = await call('b', 'read');
    let view = await call('b', 'open', { count: base, revision: inbox.revision });
    for (const group of groups) {
      for (let i = 0; i < 9; i++) {
        assert.equal(view.prompt, group.from);
        view = await call('b', 'answer', {
          count: view.count,
          revision: view.revision,
          action: { type: 'defPass' },
        });
      }
    }
    assert.equal(view.stage, 'waiting');
    assert.equal((await ref.get()).get('actionCount'), base + 95);
    let review = await call('a', 'read');
    assert.equal(review.replaying, true);
    assert.equal(review.confirmedBoard.seq, initial.confirmedBoard.seq);
    for (let i = 0; i < 45; i++) {
      const prior = review.count;
      review = await call('a', 'reveal', { count: prior, revision: review.revision });
      assert.equal(review.count, prior);
      assert.equal((await ref.get()).get('actionCount'), review.count);
    }
    assert.equal(review.canReveal, false);
    assert.equal(review.count, base + 95);
    const done = await call('a', 'commit', { count: review.count, revision: review.revision });
    assert.equal(done.count, review.count);
    assert.equal((await ref.collection(COL.actions).get()).size, done.count);
    for (const seat of ['am', 'ge']) {
      assert.equal(
        (await ref.collection(COL.views).doc(seat).collection(COL.steps).get()).size,
        95,
      );
    }
    console.log('Verified five independent vehicle groups and 95 recorded actions.');
  } finally {
    await db.recursiveDelete(ref);
  }
}

async function check(
  normalBoard: boolean,
  revise = false,
  followUp = false,
  confirm?: 'full' | 'partial',
) {
  assert.match(process.env['FIRESTORE_EMULATOR_HOST'] ?? '', /^127\.0\.0\.1:\d+$/);
  assert.equal(process.env['GCLOUD_PROJECT'], 'demo-asl-web');
  const matchId = 'movement-' + randomUUID();
  const ref = journalRef(db, matchId).parent.parent!;
  const seed = 'pbem10';
  const runtimeId = runtimeManifest.currentId;
  await runtimes.ensure(runtimeId);
  const { engine, state } = runtimes.registry.runtime(runtimeId).create(DEMO_SCENARIO, seed);
  const f = new FixtureBuilder(engine, state);
  f.until('MPh');
  const count = f.actions.length;
  const groups = ['yK8', 'yL9'].map((from, i) => ({
    from,
    id: 'secret-' + i,
    units: Object.values(f.state.pieces)
      .filter((p) => p.loc.kind === 'hex' && p.loc.hex === from)
      .map((p) => p.id),
    doubleTime: true,
    path: ['L8 M8 N7 O7 N6', 'L8 M8 N7 N8 O8'][i]!.split(' ').map((h) => 'y' + h),
  }));
  const call = (uid: string, kind: string, params: Record<string, unknown> = {}) =>
    correspondenceMovement.run({
      auth: { uid, token: { member: true } },
      data: { matchId, kind, count, id: randomUUID(), ...params },
    } as unknown as CallableRequest);
  try {
    if (!normalBoard) {
      await challenge();
      await armorBatches();
    }
    const batch = db.batch();
    batch.create(ref, {
      mode: 'online',
      status: 'active',
      model: 'views',
      roomServed: true,
      competition: 'friendly',
      pace: 'live',
      playerIds: ['a', 'b'],
      seats: { am: { uid: 'a' }, ge: { uid: 'b' } },
      actionCount: count,
      recording: {
        format: 1,
        initialRuntimeId: runtimeId,
        scenarioJson: JSON.stringify(DEMO_SCENARIO),
      },
    });
    batch.create(ref.collection(COL.private).doc('game'), { seed });
    f.actions.forEach((a, i) =>
      batch.create(ref.collection(COL.actions).doc(actionDocId(i + 1)), {
        seq: i + 1,
        runtimeId,
        json: JSON.stringify(a),
      }),
    );
    for (const side of ['am', 'ge', 'public'])
      batch.create(ref.collection(COL.views).doc(side), { seq: count, eventSeq: 0 });
    const room = ref.collection(COL.views).doc(ROOM_VIEWER);
    batch.create(room, { seq: count, held: null, rewinds: 0 });
    await batch.commit();
    await assert.rejects(call('a', 'read'));
    await ref.update({ pace: 'daily' });
    await assert.rejects(call('outsider', 'read'));
    await assert.rejects(call('b', 'submit', { revision: 0, groups }));
    const start = await call('a', 'read');
    assert.match(previewPaths(engine, start.confirmedBoard, groups)[0]!, / MF/);
    const oneStep = [{ ...groups[0]!, path: ['yL8'] }];
    const one = await call('a', 'submit', { revision: start.revision, groups: oneStep });
    assert.equal(one.stage, 'waiting');
    assert.equal((await ref.get()).get('actionCount'), count);
    const restored = await call('a', 'withdraw', { revision: one.revision });
    assert.equal(restored.stage, 'idle');
    assert.deepEqual(restored.groups, oneStep);
    assert.equal((await ref.get()).get('actionCount'), count);
    const sent = await call('a', 'submit', {
      revision: restored.revision,
      groups,
      normalBoard,
      handoff: normalBoard
        ? {
            ...immediateHandoff,
            fire: false,
            pin: false,
            reveal: false,
            break: false,
            residual: false,
          }
        : immediateHandoff,
    });
    if (!normalBoard) assert.deepEqual(sent.handoff, immediateHandoff);
    assert.equal(sent.stage, 'waiting');
    const defenseClock = (await ref.get()).get('deadline');
    assert.equal(defenseClock.side, 'ge');
    assert.equal((await ref.get()).get('summary.toMove'), 'ge');
    assert.equal(defenseClock.class, 'interrupt');
    const notice = async (side: string) =>
      (await ref.collection(COL.views).doc(side).get()).get('movement');
    assert.equal(await notice('am'), 'sent');
    assert.equal(await notice('ge'), 'unopened');
    assert.equal(await notice('public'), undefined);
    const bypass = {
      auth: { uid: 'a', token: { member: true } },
      data: { matchId, seq: count + 1, action: { type: 'move.start', units: groups[0]!.units } },
    } as unknown as CallableRequest;
    await assert.rejects(submitAction.run(bypass), /Finish correspondence review/);
    await assert.rejects(claimTimeout.run(bypass), /Unavailable in correspondence/);
    const unopened = await call('b', 'read');
    assert(!unopened.prompt && !unopened.snapshot);
    let view = await call('b', 'open', { revision: unopened.revision, normalBoard });
    if (normalBoard) {
      assert.deepEqual(view.playbackBase, unopened.confirmedBoard);
      assert.equal(view.steps[0].eventSeqBefore, view.playbackBase.seq);
      view = await call('b', 'read');
    }
    assert.equal(view.prompt, 'yL8');
    assert.deepEqual((await ref.get()).get('deadline'), defenseClock);
    assert.equal(await notice('am'), 'opened');
    assert.equal(await notice('ge'), 'defend');
    assert(!JSON.stringify(view).includes('secret-'));
    assert(!JSON.stringify(view).includes(seed));
    await assert.rejects(call('a', 'withdraw', { revision: sent.revision }));
    await assert.rejects(call('a', 'requestWithdrawal', { revision: sent.revision }));
    const requested = await call('a', 'requestWithdrawal', {
      revision: sent.revision,
      confirmed: true,
    });
    const paused = await call('b', 'read');
    assert.equal(paused.withdrawal, 'pending');
    assert(!paused.options && !paused.snapshot);
    await assert.rejects(call('b', 'answer', { revision: paused.revision, option: 0 }));
    await assert.rejects(call('a', 'approveWithdrawal', { revision: requested.revision }));
    await call('a', 'cancelWithdrawal', { revision: requested.revision });
    view = await call('b', 'read');
    const waiting = await call('a', 'read');
    const pass = () => view.options.find((o: { type: string }) => o.type === 'defPass').index;
    const first = { id: randomUUID(), revision: view.revision, option: pass() };
    assert.equal(view.options[pass()].canHandBack, undefined);
    await assert.rejects(call('b', 'answer', { ...first, handBack: true }));
    view = await call('b', 'answer', first);
    assert.deepEqual(await call('b', 'answer', first), view);
    await assert.rejects(
      call('a', 'requestWithdrawal', { revision: waiting.revision, confirmed: true }),
    );
    await assert.rejects(call('b', 'answer', { ...first, id: randomUUID() }));
    for (let i = 0; i < 2; i++)
      view = await call('b', 'answer', {
        count: view.count,
        revision: view.revision,
        option: pass(),
      });
    assert.equal(view.prompt, 'yO7');
    const shot = view.options.find((o: { decl?: { units: string[] } }) =>
      o.decl?.units.some((id) => view.snapshot.state.pieces[id].loc.hex === 'yP5'),
    );
    const board = { count: view.count, normalBoard: true, revision: view.revision };
    const beforeFire = await call('b', 'read', board);
    assert(!('options' in beforeFire));
    assert.equal(beforeFire.canHandBack, false);
    await assert.rejects(call('b', 'answer', { ...board, action: { type: 'move.end' } }));
    await assert.rejects(
      call('b', 'answer', { ...board, action: { type: 'defPass', __recording: {} } }),
    );
    const fired = await call('b', 'answer', {
      ...board,
      action: { type: 'defFire', decl: shot.decl },
    });
    assert.equal(fired.canHandBack, true);
    assert(!('options' in fired));
    view = await call('b', 'read');
    if (normalBoard) {
      assert.equal(fired.count, board.count + 2);
      assert.equal((await ref.collection(COL.actions).get()).size, fired.count);
      assert.deepEqual(view.snapshot, fired.snapshot);
      assert.equal(view.count, fired.count);
      assert.equal(view.steps.length, 0);
    } else assert.deepEqual(fired.steps, view.steps);
    assert.equal(view.options[pass()].canHandBack, true);
    assert.equal(view.prompt, 'yO7');
    if (normalBoard) {
      assert(board.count > count);
      if (followUp) {
        const second = view.options.find((o: { decl?: { units: string[] } }) =>
          o.decl?.units.some((id) => view.snapshot.state.pieces[id].loc.hex === 'yP1'),
        );
        const request = {
          normalBoard,
          id: randomUUID(),
          count: view.count,
          revision: view.revision,
          action: { type: 'defFire', decl: second.decl },
        };
        const again = await call('b', 'answer', request);
        assert.equal(again.count, fired.count + 1);
        assert.equal((await call('b', 'answer', request)).count, again.count);
        const resumed = await call('b', 'read');
        assert.deepEqual(resumed.snapshot, again.snapshot);
        assert.equal(resumed.prompt, 'yO7');
        assert.equal((await ref.collection(COL.actions).get()).size, again.count);
        const closed = await call('b', 'answer', {
          normalBoard,
          count: again.count,
          revision: resumed.revision,
          handBack: true,
          action: { type: 'defPass' },
        });
        assert.equal(closed.count, again.count + 1);
        assert.equal(closed.stage, 'waiting');
        console.log('Verified two immediate shots, retry, reconnect and handback.');
        return;
      }
      view = await call('b', 'answer', {
        count: view.count,
        revision: view.revision,
        option: pass(),
        handBack: confirm === 'partial',
      });
      const boundary = view.count;
      assert.equal(boundary, board.count + 3); // Step, fire and pass.
      assert.equal(view.stage, confirm === 'partial' ? 'waiting' : 'defend');
      while (view.stage === 'defend') {
        view = await call('b', 'answer', {
          count: boundary,
          revision: view.revision,
          option: pass(),
        });
        assert.equal(view.count, boundary);
      }
      let replay = await call('a', 'read');
      assert.deepEqual(replay.confirmedBoard, start.confirmedBoard);
      for (let i = 1; i <= 4; i++) {
        replay = await call('a', 'reveal', {
          count: boundary,
          revision: replay.revision,
          normalBoard,
        });
        assert.equal(replay.count, boundary);
        assert.equal(replay.canResume, i === 4);
        assert.equal(JSON.stringify(replay.steps).includes('dice.rolled'), i === 4);
      }
      const reload = await call('a', 'read');
      assert.deepEqual(reload.snapshot, replay.snapshot);
      assert.equal(reload.canReveal, confirm !== 'partial');
      if (confirm) {
        const params = {
          normalBoard,
          count: boundary,
          revision: reload.revision,
          groups: reload.groups,
          handoff: reload.handoff,
          id: randomUUID(),
        };
        await assert.rejects(
          call('a', 'confirmRemaining', { ...params, groups: reload.groups.slice(1) }),
        );
        await assert.rejects(
          call('a', 'confirmRemaining', { ...params, handoff: { ...reload.handoff, fire: true } }),
        );
        assert.equal((await ref.collection(COL.actions).get()).size, boundary);
        const result = await call('a', 'confirmRemaining', params);
        assert.deepEqual(await call('a', 'confirmRemaining', params), result);
        if (confirm === 'partial') {
          assert.equal(result.count, boundary);
          assert.equal(result.stage, 'waiting');
          const inbox = await call('b', 'read');
          assert.equal(inbox.stage, 'unopened');
          const next = await call('b', 'open', { count: boundary, revision: inbox.revision });
          assert.equal(next.prompt, 'yN6');
        } else {
          assert.equal(result.canReveal, false);
          assert.deepEqual(result.groups, []);
          assert(result.count > boundary);
          const done = await call('a', 'commit', {
            count: result.count,
            revision: result.revision,
            normalBoard,
          });
          assert.equal(done.stage, 'idle');
          assert.equal((await call('b', 'read')).stage, 'idle');
          const history = await ref.collection(COL.actions).orderBy('seq').get();
          const actions = history.docs.slice(count).map((doc) => JSON.parse(doc.get('json')));
          assert.equal(actions.filter((a) => a.type === 'defFire').length, 1);
          assert.equal(actions.filter((a) => a.to === 'yN6').length, 1);
          assert.equal(actions.filter((a) => a.to === 'yO8').length, 1);
        }
        console.log('Verified unchanged confirmation, mismatch and retry:', confirm);
        return;
      }
      const request = { count: boundary, revision: reload.revision, normalBoard, id: randomUUID() };
      if (revise) {
        const draft = await call('a', 'commit', request);
        assert.equal(draft.stage, 'idle');
        assert.equal(draft.count, boundary);
        assert.deepEqual(draft.groups[0].path, ['yN6']);
        assert.equal(draft.groups[0].from, 'yO7');
        assert.deepEqual(draft.groups[1], groups[1]);
        assert.deepEqual(draft.handoff, sent.handoff);
        assert.deepEqual(await call('a', 'read'), draft);
        assert.deepEqual(await call('a', 'commit', request), draft);
        const opponent = await call('b', 'read');
        assert.equal(opponent.stage, 'idle');
        assert(!opponent.groups && !opponent.responses && !opponent.snapshot);
        await assert.rejects(call('a', 'reveal', { ...request, id: randomUUID() }));
        await assert.rejects(call('b', 'open', { count: boundary, revision: opponent.revision }));
        const resubmit = {
          count: boundary,
          revision: draft.revision,
          normalBoard,
          handoff: draft.handoff,
        };
        await assert.rejects(call('a', 'submit', { ...resubmit, groups }));
        assert.deepEqual(await call('a', 'read'), draft);
        // Shorten the later route. The old answers must not follow it into review.
        const revised = [draft.groups[0], { ...draft.groups[1], path: ['yL8'] }];
        const sentAgain = await call('a', 'submit', { ...resubmit, groups: revised });
        assert.equal(sentAgain.stage, 'waiting');
        assert.equal(sentAgain.count, boundary);
        assert.deepEqual(sentAgain.responses, []);
        const inbox = await call('b', 'read');
        assert.equal(inbox.stage, 'unopened');
        const next = await call('b', 'open', { count: boundary, revision: inbox.revision });
        assert.equal(next.prompt, 'yN6');
        const accepted = await call('b', 'answer', {
          normalBoard,
          count: boundary,
          revision: next.revision,
          action: { type: 'defPass' },
        });
        assert(accepted.count > boundary);
        const history = await ref.collection(COL.actions).orderBy('seq').get();
        const actions = history.docs.slice(count).map((doc) => JSON.parse(doc.get('json')));
        assert.equal(actions.filter((a) => a.type === 'defFire').length, 1);
        assert.equal(actions.filter((a) => a.to === 'yO7').length, 1);
        assert.equal(actions.filter((a) => a.to === 'yN6').length, 1);
        console.log(
          'Verified private draft, stale submission rejection and fresh defensive review.',
        );
        return;
      }
      const confirmed = await call('a', 'reveal', request);
      assert(confirmed.count > boundary);
      assert.equal((await call('a', 'reveal', request)).count, confirmed.count);
      assert.equal((await ref.collection(COL.actions).get()).size, confirmed.count);
      const afterPass = await call('a', 'read');
      assert.equal(afterPass.canReveal, true);
      assert.equal(afterPass.canResume, true);
      const edited = await call('a', 'commit', {
        normalBoard,
        count: afterPass.count,
        revision: afterPass.revision,
      });
      assert.equal(edited.stage, 'idle');
      assert.equal(edited.count, confirmed.count);
      assert.deepEqual(edited.groups, afterPass.groups);
      assert.equal((await ref.collection(COL.actions).get()).size, confirmed.count);
      assert.deepEqual(await call('a', 'read'), edited);
      console.log('Verified first fire, private continuation and editing after a confirmed pass.');
      return;
    }
    assert.deepEqual(await call('a', 'read'), waiting);
    const finished = await call('b', 'answer', { revision: view.revision, option: pass() });
    let review = await call('a', 'read');
    assert.equal(review.stage, 'review');
    const reviewClock = (await ref.get()).get('deadline');
    assert.equal(reviewClock.side, 'am');
    assert.equal(reviewClock.class, 'turn');
    assert.equal(await notice('am'), 'review');
    assert.equal(await notice('ge'), 'waiting');
    assert(!review.snapshot);
    await assert.rejects(call('a', 'commit', { revision: review.revision }));
    for (let i = 1; i <= 4; i++) {
      const prior = review.count;
      const request = {
        normalBoard: true,
        revision: review.revision,
        count: prior,
        id: randomUUID(),
      };
      review = await call('a', 'reveal', request);
      assert.equal(review.count, prior + review.steps.length);
      assert(review.count > prior);
      assert.equal((await ref.collection(COL.actions).get()).size, review.count);
      assert.equal((await room.collection(COL.steps).get()).size, review.count - count);
      assert.equal(await notice('am'), 'review');
      assert.equal(await notice('ge'), 'waiting');
      assert.equal(await notice('public'), undefined);
      assert.equal((await call('a', 'reveal', request)).count, review.count);
      assert.equal((await call('a', 'read')).count, review.count);
      const defender = await call('b', 'read');
      assert.deepEqual(
        defender.snapshot?.state ?? defender.confirmedBoard,
        finished.snapshot.state,
      );
      await assert.rejects(call('a', 'reveal', { ...request, id: randomUUID() }));
      assert.equal(review.responses.length, i);
      assert.equal(JSON.stringify(review.steps).includes('dice.rolled'), i === 4);
    }
    assert.deepEqual((await ref.get()).get('deadline'), { ...reviewClock, seq: review.count });
    const commit = { count: review.count, revision: review.revision, id: randomUUID() };
    const result = await call('a', 'commit', commit);
    assert.equal((await ref.get()).get('deadline.seq'), result.count);
    assert.equal((await room.collection(COL.steps).get()).size, result.count - count);
    assert.equal((await room.get()).get('seq'), result.count);
    assert.equal(await notice('am'), undefined);
    assert.equal(await notice('ge'), undefined);
    assert.equal(result.confirmedBoard.pieces[groups[0]!.units[0]!].loc.hex, 'yO7');
    assert.deepEqual(result.groups[0].path, ['yN6']);
    assert.deepEqual(await call('a', 'commit', commit), result);
    assert.equal((await ref.collection(COL.actions).get()).size, result.count);
    for (const side of ['am', 'ge', 'public']) {
      const doc = ref.collection(COL.views).doc(side);
      assert.equal((await doc.get()).get('seq'), result.count);
      assert.equal((await doc.collection(COL.steps).get()).size, result.count - count);
    }
    assert(!JSON.stringify(await call('b', 'read')).includes('secret-'));
    await call('a', 'submit', {
      count: result.count,
      revision: result.revision,
      groups: result.groups,
    });
    const resumed = await call('b', 'read');
    const again = await call('b', 'open', { count: result.count, revision: resumed.revision });
    assert.equal(again.prompt, 'yN6');
    let playback = again;
    while (playback.stage === 'defend') {
      const option = playback.options.find((o: { type: string }) => o.type === 'defPass').index;
      playback = await call('b', 'answer', {
        count: result.count,
        revision: playback.revision,
        option,
      });
    }
    const pending = await call('a', 'read');
    const single = await call('a', 'reveal', { count: result.count, revision: pending.revision });
    assert.equal(single.canReveal, true);
    assert.equal(single.canResume, false);
    await assert.rejects(call('a', 'commit', { count: result.count, revision: single.revision }));
    let final = single;
    while (final.canReveal) {
      final = await call('a', 'reveal', { count: result.count, revision: final.revision });
      assert.equal(final.canResume, false);
    }
    const accepted = await call('a', 'commit', { count: result.count, revision: final.revision });
    assert.equal(accepted.stage, 'idle');
    assert(!JSON.stringify(await call('b', 'read')).includes('secret-'));
    await assert.rejects(call('a', 'reveal', { count: result.count, revision: pending.revision }));
    console.log(
      'Passed callable checks for seat access, retry, private fire, progressive replay, atomic commit and reuse.',
    );
  } finally {
    await db.recursiveDelete(ref);
  }
}
void check(true, false, false, 'partial')
  .then(() => check(true, false, false, 'full'))
  .then(() => check(false))
  .then(() => check(true))
  .then(() => check(true, true))
  .then(() => check(true, false, true))
  .finally(() => deleteApp(getApp()));
