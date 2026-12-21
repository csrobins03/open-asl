// Run explicitly with the local Firestore emulator and repository rules.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { MatchDoc } from '@asl/platform';
import {
  initialJournal,
  journalRef,
  readJournal,
  writeJournal,
  updateJournal,
} from '../src/lib/correspondence';

async function check() {
  const host = process.env['FIRESTORE_EMULATOR_HOST'];
  assert(host && /^127\.0\.0\.1:\d+$/.test(host), 'Local emulator required');
  const projectId = 'demo-asl-web';
  const app = initializeApp({ projectId });
  const db = getFirestore(app);
  const matchId = 'check-' + randomUUID();
  const ref = journalRef(db, matchId);
  const parent = ref.parent.parent!;
  const match = {
    mode: 'online',
    model: 'views',
    status: 'active',
    competition: 'friendly',
    actionCount: 5,
    seats: { am: { uid: 'a' }, ge: { uid: 'b' } },
    playerIds: ['a', 'b'],
  } as unknown as MatchDoc;
  const a = { matchId, uid: 'a', runtime: 'pinned' },
    b = { ...a, uid: 'b' };
  try {
    await db.runTransaction(async (tx) => {
      tx.create(parent, match);
      writeJournal(
        tx,
        db,
        matchId,
        initialJournal(
          match,
          { actor: 'am', runtime: 'pinned', count: 5, decisionId: 'd5' },
          'asl-sk1',
        ),
      );
    });
    const request = { ...a, id: 'send', revision: 0 };
    const submitted = await updateJournal(db, request, () => ({
      kind: 'submit',
      groups: [{ id: 'A', units: ['hidden'], from: 'K8', path: ['L8', 'M8'], doubleTime: true }],
      prompt: 'L8',
    }));
    assert.deepEqual(
      await updateJournal(db, request, () => {
        throw Error('duplicate');
      }),
      submitted,
    );
    assert(!JSON.stringify(await readJournal(db, b)).includes('L8'));
    await assert.rejects(readJournal(db, { ...a, uid: 'outsider' }));
    const url =
      'http://' + host + '/v1/projects/' + projectId + '/databases/(default)/documents/' + ref.path;
    for (const target of [url, url.slice(0, url.lastIndexOf('/'))]) {
      const res = await fetch(target);
      assert.equal(res.status, 403);
    }
    const race = await Promise.allSettled([
      updateJournal(db, { ...a, id: 'undo', revision: 1 }, () => ({ kind: 'withdraw' })),
      updateJournal(db, { ...b, id: 'review', revision: 1 }, () => ({ kind: 'open' })),
    ]);
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
    const view = await readJournal(db, b);
    assert.equal(view.stage, race[0]!.status === 'fulfilled' ? 'idle' : 'defend');
    const group = { id: 'B', units: ['second'], path: ['O7'], from: 'N7', doubleTime: true };
    if (view.stage === 'idle') {
      await updateJournal(db, { ...a, id: 'resubmit', revision: view.revision }, () => ({
        kind: 'submit',
        groups: [group],
        prompt: 'L8',
      }));
      await updateJournal(db, { ...b, id: 'reopen', revision: view.revision + 1 }, () => ({
        kind: 'open',
      }));
    }
    const defender = await readJournal(db, b);
    const before = await readJournal(db, a);
    const response = { actions: [], moverText: 'pass', defenderText: 'passed' };
    const play = { ...b, id: 'answer', revision: defender.revision };
    const after = await updateJournal(db, play, () => ({
      kind: 'answer',
      response,
      nextPrompt: 'M8',
    }));
    assert.deepEqual(await readJournal(db, a), before);
    await assert.rejects(
      updateJournal(db, { ...play, id: 'other-tab' }, () => ({
        kind: 'answer',
        response,
        nextPrompt: null,
      })),
      /Stale/,
    );
    await updateJournal(db, { ...b, id: 'finish', revision: after.revision }, () => ({
      kind: 'answer',
      response: { ...response, moverText: 'future dice' },
      nextPrompt: null,
    }));
    const review = await readJournal(db, a);
    await updateJournal(db, { ...a, id: 'reveal', revision: review.revision }, () => ({
      kind: 'reveal',
    }));
    const restored = await readJournal(db, a);
    assert(!JSON.stringify(restored).includes('future dice'));
    assert.deepEqual('responses' in restored && restored.responses, ['pass']);
    const final = await updateJournal(
      db,
      { ...a, id: 'last', revision: restored.revision },
      () => ({
        kind: 'reveal',
      }),
    );
    const result = await updateJournal(
      db,
      { ...a, id: 'accept', revision: final.revision },
      (_j, _side, tx) => {
        tx.update(parent, { actionCount: 6 });
        return { kind: 'commit', count: 6, decisionId: 'next', actor: 'am', remaining: [group] };
      },
    );
    assert.deepEqual('groups' in result && result.groups, [group]);
    assert(!JSON.stringify(await readJournal(db, b)).includes('second'));
    console.log(
      'Passed private reads, retry, stale tab, withdrawal race, progressive review and recovery.',
    );
  } finally {
    await ref.delete();
    await parent.delete();
    await deleteApp(app);
  }
}
void check();
