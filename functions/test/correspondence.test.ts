import { expect, it } from 'vitest';
import type { MatchDoc } from '@asl/platform';
import { initialJournal, advanceJournal, project, checkedJournal } from '../src/lib/correspondence';
const match = {
  mode: 'online',
  model: 'views',
  status: 'active',
  competition: 'friendly',
  actionCount: 5,
  seats: { am: { uid: 'a' }, ge: { uid: 'b' } },
} as unknown as MatchDoc;
const position = { actor: 'am', count: 5, runtime: 'pinned', decisionId: 'd5' };
const start = initialJournal(match, position, 'asl-sk1');
const groups = [
  {
    id: 'secret-group',
    units: ['later-unit'],
    path: ['future-hex'],
    from: 'start',
    doubleTime: true,
  },
];
const submit = { kind: 'submit', groups, prompt: 'now' } as const;
const sent = advanceJournal(start, 'am', submit);
const opened = advanceJournal(sent, 'ge', { kind: 'open' });
const first = advanceJournal(opened, 'ge', {
  kind: 'answer',
  response: { actions: [], moverText: 'passed', defenderText: 'first' },
  nextPrompt: 'later',
});
const done = advanceJournal(first, 'ge', {
  kind: 'answer',
  response: { actions: [], moverText: 'hidden dice', defenderText: 'shot' },
  nextPrompt: null,
});
it('rejects outsiders, stale seats, runtime changes, Live modes and missing eligibility', () => {
  expect(() => project(sent, 'outsider')).toThrow();
  for (const patch of [
    { actionCount: 4 },
    { competition: 'ranked' },
    { mode: 'hotseat' },
    { seats: { am: { uid: 'c' }, ge: { uid: 'b' } } },
  ])
    expect(() => checkedJournal({ ...match, ...patch } as MatchDoc, sent, 'a', 'pinned')).toThrow();
  expect(() => checkedJournal(match, sent, 'a', 'other')).toThrow();
  expect(() => initialJournal(match, position, 'asl-full')).toThrow();
  expect(() => initialJournal(match, position, 'asl-sk5')).toThrow();
});
it('accepts all four Starter Kit rulesets', () => {
  for (const ruleset of ['asl-sk1', 'asl-sk2', 'asl-sk3', 'asl-sk4'])
    expect(initialJournal(match, position, ruleset)).toEqual(start);
});
it('only releases the current prompt after review starts and hides progress', () => {
  expect(JSON.stringify(project(sent, 'b'))).not.toMatch(/now|future-hex|later-unit/);
  expect(project(opened, 'b')).toMatchObject({ prompt: 'now' });
  expect(project(first, 'a')).toEqual(project(opened, 'a'));
  expect(project(done, 'a')).toMatchObject({ responses: [] });
  const one = advanceJournal(done, 'am', { kind: 'reveal' });
  expect(project(one, 'a')).toMatchObject({ responses: ['passed'] });
  expect(JSON.stringify(project(one, 'a'))).not.toContain('hidden dice');
  expect(project(advanceJournal(one, 'am', { kind: 'reveal' }), 'a')).toMatchObject({
    responses: ['passed', 'hidden dice'],
  });
  expect(() => advanceJournal(first, 'am', { kind: 'reveal' })).toThrow();
});
it('withdraws an unopened submission once and keeps the returned plan private', () => {
  const back = advanceJournal(sent, 'am', { kind: 'withdraw' });
  expect(project(back, 'a')).toMatchObject({ groups, revision: 2 });
  expect(project(back, 'b')).not.toHaveProperty('groups');
  for (const j of [back, opened, first, done])
    expect(() => advanceJournal(j, 'am', { kind: 'withdraw' })).toThrow();
});
it('preserves submitted orders privately and retires provisional work on acceptance', () => {
  const orders = advanceJournal(start, 'am', { kind: 'orders', orders: ['keepDM'] });
  expect(project(orders, 'a').orders).toEqual(['keepDM']);
  expect(project(orders, 'b')).toEqual(project(start, 'b'));
  const commit = { kind: 'commit', count: 6, decisionId: 'd6', actor: 'am' } as const;
  expect(() => advanceJournal(done, 'am', commit)).toThrow();
  const passed = advanceJournal(done, 'am', { kind: 'reveal' });
  expect(project(passed, 'a')).toMatchObject({ canReveal: true, canResume: false });
  expect(() => advanceJournal(passed, 'am', commit)).toThrow();
  const accepted = advanceJournal(advanceJournal(passed, 'am', { kind: 'reveal' }), 'am', commit);
  expect(accepted.exchange).toBeNull();
  expect(accepted.count).toBe(6);
});

it('allows a partial commit at a revealed defensive action even after a closing pass', () => {
  const shot = advanceJournal(opened, 'ge', {
    kind: 'answer',
    response: {
      actions: [
        { type: 'defFire', side: 'ge', decisionId: 'fire' },
        { type: 'defPass', side: 'ge', decisionId: 'finish' },
      ],
      moverText: 'Fire',
      defenderText: 'Fire',
      remaining: groups,
    },
    nextPrompt: 'later',
  });
  const review = advanceJournal(shot, 'ge', {
    kind: 'answer',
    response: { actions: [], moverText: 'Pass', defenderText: 'Pass' },
    nextPrompt: null,
  });
  const revealed = advanceJournal(review, 'am', { kind: 'reveal' });
  expect(project(revealed, 'a')).toMatchObject({ canReveal: true, canResume: true });
  const recorded = {
    ...revealed,
    count: 7,
    decisionId: 'd7',
    exchange: { ...revealed.exchange!, published: 1 },
  };
  const finish = {
    kind: 'commit',
    count: 7,
    decisionId: 'd7',
    actor: 'am',
  } as const;
  const editing = advanceJournal(recorded, 'am', finish);
  expect(editing).toMatchObject({ count: 7, exchange: null, returned: { groups } });
  expect(project(editing, 'a')).toMatchObject({ stage: 'idle', groups });
  expect(project(editing, 'b')).not.toHaveProperty('groups');
  expect(() => advanceJournal(editing, 'ge', { kind: 'open' })).toThrow();
  expect(() => advanceJournal(editing, 'am', { kind: 'reveal' })).toThrow();
  expect(() => advanceJournal(recorded, 'am', { ...finish, decisionId: 'stale' })).toThrow();
  expect(
    advanceJournal(revealed, 'am', { kind: 'commit', count: 7, decisionId: 'd7', actor: 'am' })
      .exchange,
  ).toBeNull();
});

it('requires confirmed consent after opening and freezes both seats until resolution', () => {
  const request = { kind: 'requestWithdrawal', confirmed: true } as const;
  expect(() => advanceJournal(sent, 'am', request)).toThrow();
  expect(() => advanceJournal(opened, 'ge', request)).toThrow();
  const pending = advanceJournal(opened, 'am', request);
  expect(project(pending, 'b')).toMatchObject({ withdrawal: 'pending', turn: false });
  expect(() =>
    advanceJournal(pending, 'ge', {
      kind: 'answer',
      nextPrompt: null,
      response: { actions: [], moverText: '', defenderText: '' },
    }),
  ).toThrow();
  expect(() => advanceJournal(pending, 'am', { kind: 'approveWithdrawal' })).toThrow();
  const refused = advanceJournal(pending, 'ge', { kind: 'refuseWithdrawal' });
  expect(() => advanceJournal(refused, 'am', request)).toThrow();
  const cancelled = advanceJournal(pending, 'am', { kind: 'cancelWithdrawal' });
  expect(project(cancelled, 'b').turn).toBe(true);
  const restored = advanceJournal(pending, 'ge', { kind: 'approveWithdrawal' });
  expect(project(restored, 'a')).toMatchObject({ stage: 'idle', groups, turn: true });
  expect(project(restored, 'b')).not.toHaveProperty('groups');
  expect(() => advanceJournal(restored, 'am', { kind: 'withdraw' })).toThrow();
  for (const state of [first, done, advanceJournal(done, 'am', { kind: 'reveal' })])
    expect(() => advanceJournal(state, 'am', request)).toThrow();
});

it('keeps unconfirmed orders editable after confirming an unopposed step', () => {
  const response = {
    actions: [],
    moverText: 'No First Fire opportunity',
    defenderText: 'Moved',
    remaining: groups,
  };
  const x = {
    ...done.exchange!,
    published: 2,
    revealed: 1,
    responses: [
      { ...response, actions: [{ side: 'ge', type: 'defFire', decisionId: 'shot' }] },
      response,
      { ...response, remaining: [], moverText: 'private result' },
    ],
  };
  const replay = { ...done, exchange: x };
  const finish = {
    kind: 'commit',
    actor: replay.actor,
    count: replay.count,
    decisionId: replay.decisionId,
  } as const;
  expect(project(replay, 'a')).toMatchObject({ replaying: true, canResume: false });
  expect(() => advanceJournal(replay, 'am', finish)).toThrow();
  const current = advanceJournal(replay, 'am', { kind: 'reveal' });
  expect(project(current, 'a')).toMatchObject({ canReveal: true, canResume: true });
  expect(JSON.stringify(project(current, 'a'))).not.toContain('private result');
  const edited = advanceJournal(current, 'am', finish);
  expect(project(edited, 'a')).toMatchObject({ stage: 'idle', groups });
  expect(project(edited, 'b')).not.toHaveProperty('groups');
  expect(edited.count).toBe(current.count);
  expect(() => advanceJournal(edited, 'am', { kind: 'reveal' })).toThrow();
});
