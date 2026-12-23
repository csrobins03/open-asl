import { it, expect } from 'vitest';
import {
  previewSpecial,
  defaultHandoff,
  pauseBefore,
  DEMO_SCENARIO,
  FixtureBuilder,
  newGame,
} from '@asl/content';
import type { MatchDoc } from '@asl/platform';
import { advanceJournal, initialJournal, project, type Journal } from '../src/lib/correspondence';
import { fireOptions, planMovement, provisional, respond } from '../src/lib/movementQueue';

const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
const f = new FixtureBuilder(engine, state);
f.until('MPh');
const game = { engine, state: f.state };
const match = {
  mode: 'online',
  model: 'views',
  competition: 'friendly',
  status: 'active',
  seats: { am: { uid: 'a' }, ge: { uid: 'b' } },
  actionCount: 0,
} as unknown as MatchDoc;
const start = initialJournal(
  match,
  { count: 0, runtime: 'test', actor: 'am', decisionId: 'initial' },
  engine.ruleset.id,
);
const groups = ['yK8', 'yL9', 'yJ8'].map((from, i) => ({
  id: 'private-' + i,
  from,
  doubleTime: true,
  units: Object.values(game.state.pieces)
    .filter((p) => p.loc.kind === 'hex' && p.loc.hex === from)
    .map((p) => p.id),
  path: ['L8 M8 N7 O7 N6', 'L8 M8 N7 N8 O8', 'K8 L7 M7 N6 N7'][i]!.split(' ').map((h) => 'y' + h),
}));
const plan = planMovement(game, 'am', groups);
const sent = advanceJournal(start, 'am', {
  kind: 'submit',
  ...plan,
  prompt: plan.schedule.frames[0]!.hex,
});
const opened = advanceJournal(sent, 'ge', { kind: 'open' });
function at(j: Journal, side = 'ge') {
  return provisional(j, side).reduce((s, a) => engine.submit(s, a).state, game.state);
}
function answer(j: Journal, hex?: string) {
  const state = at(j);
  const index = fireOptions({ engine, state }, 'ge').findIndex((a) => {
    if (!hex) return a.type === 'defPass';
    const unit = (a['decl'] as { units: string[] } | undefined)?.units[0];
    const loc = unit && state.pieces[unit]?.loc;
    return loc && loc.kind === 'hex' && loc.hex === hex;
  });
  expect(index).toBeGreaterThanOrEqual(0);
  return advanceJournal(j, 'ge', respond(game, j, 'ge', index));
}
it('refuses malformed, stale and impossible routes before opening review', () => {
  for (const raw of [
    [],
    [groups[0], groups[0]],
    [{ ...groups[0], from: 'yL9' }],
    [{ ...groups[0], path: ['yP1'] }],
    [{ ...groups[0], units: [] }],
  ]) {
    expect(() => planMovement(game, 'am', raw)).toThrow();
  }
  expect(() => planMovement(game, 'ge', groups)).toThrow();
  expect(() => respond(game, sent, 'ge', 0)).toThrow();
  expect(() => respond(game, opened, 'am', 0)).toThrow();
  expect(() => respond(game, opened, 'ge', -1)).toThrow();
});
it('keeps every unrevealed frame private and reproduces individual all-pass movement', () => {
  expect(provisional(sent, 'ge')).toEqual([]);
  expect(plan.schedule.frames).toHaveLength(15);
  expect(JSON.stringify(project(opened, 'b'))).not.toMatch(/private-|yM8|yO7/);
  let j = opened;
  for (const frame of plan.schedule.frames) {
    expect(j.exchange?.prompt).toBe(frame.hex);
    expect(provisional(j, 'am')).toEqual([]);
    j = answer(j);
  }
  expect(j.exchange?.prompt).toBeNull();
  const independent = new FixtureBuilder(engine, game.state);
  for (const g of groups) {
    independent.act({ type: 'move.start', units: g.units, doubleTime: true });
    for (const to of g.path) {
      independent.act({ type: 'move.step', to });
      independent.settle('am');
    }
    independent.act({ type: 'move.end' });
    independent.settle('am');
  }
  expect(at(j)).toEqual(independent.state);
});
it('binds board declarations to the defender and the current window', () => {
  const j = answer(answer(answer(opened)));
  const state = at(j);
  const shots = fireOptions({ engine, state }, 'ge');
  const shot = shots.find((a) => a.type === 'defFire')!;
  const board = { type: shot.type, decl: shot.decl, side: 'am', decisionId: 'fake' };
  expect(respond(game, j, 'ge', board)).toEqual(respond(game, j, 'ge', shots.indexOf(shot)));
  expect(() => respond(game, j, 'ge', { type: 'move.end' })).toThrow();
  expect(() => respond(game, j, 'ge', { type: 'defPass', __recording: {} })).toThrow();
  expect(() => respond(game, j, 'ge', { type: 'defPass' }, true)).toThrow();
  expect(() => respond(game, j, 'am', board)).toThrow();
});
it.each([false, true])('matches P5 fire at O7 with leadership set to %s', (directed) => {
  const j = answer(answer(answer(opened)));
  const state = at(j);
  const p5 = Object.values(state.pieces).filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yP5');
  const unit = p5.find((p) => p.defId === 'ge.467')!.id;
  const leader = p5.find((p) => p.defId === 'ge.L81')!.id;
  const sw = Object.values(state.pieces)
    .filter((p) => p.loc.kind === 'held' && p.loc.by === unit)
    .map((p) => p.id);
  expect(sw).toHaveLength(1);
  const decl = { units: [unit], sw, target: 'yO7', ...(directed ? { directors: [leader] } : {}) };
  const action = { type: 'defFire', decl };
  const live = engine.submit(state, {
    ...action,
    side: 'ge',
    decisionId: engine.currentDecision(state)!.id,
  });
  const fired = advanceJournal(j, 'ge', respond(game, j, 'ge', action));
  expect(at(fired)).toEqual(live.state);
  expect(provisional(fired, 'am')).toEqual([]);
  const returned = advanceJournal(
    fired,
    'ge',
    respond(game, fired, 'ge', { type: 'defPass' }, true),
  );
  expect(returned.exchange?.prompt).toBeNull();
});
it('keeps multiple shots together and hands back before the next step', () => {
  let j = answer(answer(answer(opened)));
  const mover = project(j, 'a');
  j = answer(j, 'yP5');
  expect(j.exchange?.prompt).toBe('yO7');
  expect(project(j, 'a')).toEqual(mover);
  expect(() => advanceJournal(j, 'am', { kind: 'requestWithdrawal', confirmed: true })).toThrow();
  j = answer(j, 'yP1');
  expect(j.exchange?.prompt).toBe('yO7');
  j = answer(j);
  expect(j.exchange?.prompt).toBeNull();
  expect(provisional(j, 'am')).toEqual([]);
  for (let i = 0; i < 4; i++) j = advanceJournal(j, 'am', { kind: 'reveal' });
  expect(provisional(j, 'am').filter((a) => a.type === 'defFire')).toHaveLength(2);
  expect(j.exchange!.responses[0]!.moverText).toContain('CX at yK8');
  expect(j.exchange!.responses[1]!.moverText).not.toContain('CX');
  const rest = j.exchange!.responses.at(-1)!.remaining!;
  expect(rest[0]?.path).toEqual(['yN6']);
  expect(rest.slice(1)).toEqual(groups.slice(1));
  expect(planMovement({ engine, state: at(j, 'am') }, 'am', rest).schedule.frames[0]?.hex).toBe(
    'yN6',
  );
});

it('resolves retained ROF at L7 and returns only the mobile part of a split stack', () => {
  const stack = groups[2]!;
  const plan = planMovement(game, 'am', [stack, groups[1]!]);
  const submit = advanceJournal(start, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let j = advanceJournal(submit, 'ge', { kind: 'open' });
  while (j.exchange?.prompt && j.exchange.prompt !== 'yL7') j = answer(j);
  expect(j.exchange?.prompt).toBe('yL7');
  j = answer(j, 'yP6');
  const state = at(j);
  const decline = fireOptions({ engine, state }, 'ge').findIndex((a) => a.type === 'defRofDecline');
  expect(decline).toBeGreaterThanOrEqual(0);
  const kept = answer(j);
  j = advanceJournal(j, 'ge', respond(game, j, 'ge', decline));
  if (j.exchange?.prompt) j = answer(j);
  expect(at(j).hexMarkers['yL7']?.['residualFp']).toBeGreaterThan(
    Number(at(kept).hexMarkers['yL7']?.['residualFp'] ?? 0),
  );
  const mobile = stack.units.filter(
    (id) => !state.pieces[id]!.tags['broken'] && !state.pieces[id]!.tags['pinned'],
  );
  expect(mobile).toHaveLength(1);
  const rest = j.exchange!.responses.at(-1)!.remaining!;
  expect(rest[0]).toMatchObject({ units: mobile, from: 'yL7', path: ['yM7', 'yN6', 'yN7'] });
  expect(rest[1]).toEqual(groups[1]);
  expect(j.exchange!.prompt).toBeNull();
  expect(provisional(j, 'am')).toEqual([]);
});

it('accepts known residual on the first step and stops planning at the first defense window', () => {
  const state = { ...game.state, hexMarkers: { ...game.state.hexMarkers, yL8: { residualFp: 2 } } };
  const { schedule } = planMovement({ engine, state }, 'am', groups);
  expect(schedule.frames.map((f) => f.hex)).toEqual(['yL8']);
});
it('rejects a split squad trying to spend the leader bonus on its own', () => {
  const c = groups[2]!;
  expect(() => planMovement(game, 'am', [{ ...c, units: c.units.slice(0, 1) }])).toThrow();
  expect(
    planMovement(game, 'am', [{ ...c, units: c.units.slice(0, 1), path: c.path.slice(0, 2) }])
      .schedule.frames.length,
  ).toBeGreaterThan(0);
});

it('checks the mover’s residual threshold before revealing B after ineffective fire', () => {
  const queue = [groups[0]!, { ...groups[1]!, path: ['yL8', 'yM8', 'yN7', 'yO7'] }];
  function advance(minimumFP: number) {
    const plan = planMovement(game, 'am', queue, { ...defaultHandoff, minimumFP });
    const sent = advanceJournal(start, 'am', {
      kind: 'submit',
      ...plan,
      prompt: plan.schedule.frames[0]!.hex,
    });
    let j = advanceJournal(sent, 'ge', { kind: 'open' });
    j = answer(answer(answer(j)));
    j = answer(answer(j, 'yP5'));
    expect(j.exchange?.prompt).toBe('yN6');
    for (let i = 0; i < 12 && j.exchange?.prompt && j.exchange.prompt !== 'yO7'; i++) j = answer(j);
    return j;
  }
  const stopped = advance(1);
  expect(stopped.exchange?.prompt).toBeNull();
  expect(stopped.exchange?.responses.at(-1)?.remaining?.[0]?.path).toEqual(['yO7']);
  expect(JSON.stringify(project(stopped, 'b'))).not.toContain('Paused before residual');
  let reviewed = stopped;
  for (const response of stopped.exchange!.responses) {
    reviewed = advanceJournal(reviewed, 'am', { kind: 'reveal' });
    expect(project(reviewed, 'a')).toMatchObject({ groups: response.remaining });
    expect(project(reviewed, 'b')).not.toHaveProperty('groups');
  }
  expect(JSON.stringify(project(reviewed, 'a'))).toContain('Paused before residual fire at O7');
  const continued = advance(36);
  expect(continued.exchange?.prompt).toBe('yO7');
  expect(provisional(continued, 'am')).toEqual([]);
  expect(() => advance(0)).toThrow();
});

it('revalidates the mobile member of a split stack when return on break and pin are off', () => {
  const plan = planMovement(game, 'am', [groups[2], groups[1]], {
    ...defaultHandoff,
    break: false,
    pin: false,
  });
  const submission = advanceJournal(start, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let j = advanceJournal(submission, 'ge', { kind: 'open' });
  while (j.exchange?.prompt && j.exchange.prompt !== 'yL7') j = answer(j);
  j = answer(j, 'yP6');
  j = answer(j);
  const active = j.exchange!.responses.find((r) => r.moverText.startsWith('yL7'))!.remaining![0]!;
  expect(active.units).toHaveLength(1);
  const loc = at(j).pieces[active.units[0]!]!.loc;
  expect(loc).not.toMatchObject({ hex: 'yL7' });
});

it('plays the J8 stack into known residual at N7 on its final step', () => {
  const state: typeof game.state = {
    ...game.state,
    hexMarkers: { ...game.state.hexMarkers, yN7: { residualFp: 2 } },
  };
  const marked = { engine, state };
  const queue = planMovement(marked, 'am', [groups[2]!], defaultHandoff);
  const sent = advanceJournal(start, 'am', {
    kind: 'submit',
    ...queue,
    prompt: queue.schedule.frames[0]!.hex,
  });
  let j = advanceJournal(sent, 'ge', { kind: 'open' });
  const position = () => provisional(j, 'ge').reduce((s, a) => engine.submit(s, a).state, state);
  for (let i = 0; i < 4; i++) {
    const pass = fireOptions({ engine, state: position() }, 'ge').findIndex(
      (a) => a.type === 'defPass',
    );
    j = advanceJournal(j, 'ge', respond(marked, j, 'ge', pass));
  }
  expect(provisional(j, 'ge')).toContainEqual(
    expect.objectContaining({ type: 'move.step', to: 'yN7' }),
  );
  expect(position().rng).not.toEqual(state.rng);
});

it('only pauses for an increase that meets the residual threshold', () => {
  const marked = (fp: number) => ({
    ...game.state,
    hexMarkers: { ...game.state.hexMarkers, yN7: { residualFp: fp } },
  });
  const settings = { ...defaultHandoff, minimumFP: 4 };
  expect(pauseBefore(marked(4), 'yN7', settings, marked(2))).toBe(true);
  expect(pauseBefore(marked(4), 'yN7', settings, marked(4))).toBe(false);
  expect(pauseBefore(marked(2), 'yN7', settings, marked(1))).toBe(false);
});

it('preserves Assault Movement in the referee start action', () => {
  const route = { ...groups[0]!, doubleTime: false, assault: true, path: ['yL8'] };
  const frame = planMovement(game, 'am', [route]).schedule.frames[0]!;
  expect(frame.actions[0]).toMatchObject({ type: 'move.start', assault: true });
  expect(() => planMovement(game, 'am', [{ ...route, doubleTime: true }])).toThrow();
});

it('shows only the mover the complete active path through a reveal', () => {
  const passed = advanceJournal(answer(opened), 'ge', {
    kind: 'answer',
    response: { actions: [], moverText: 'Pass', defenderText: 'Pass' },
    nextPrompt: null,
  });
  const revealed = advanceJournal(passed, 'am', { kind: 'reveal' });
  expect(project(revealed, 'a')).toMatchObject({ reviewRoute: { ...groups[0], completed: 1 } });
  expect(project(revealed, 'b')).not.toHaveProperty('reviewRoute');
});

it('splits the M9 stack after moving together and preserves the waiting squad', () => {
  const units = Object.values(game.state.pieces)
    .filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yM9')
    .map((p) => p.id);
  expect(units).toHaveLength(2);
  const commands = [
    { type: 'move.start', units },
    { type: 'move.step', to: 'yM8' },
    { type: 'move.split', units: [units[1]] },
    { type: 'move.step', to: 'yN7' },
  ].map((a) => JSON.stringify(a));
  const g = { id: 'split', units, from: 'yM9', path: [], commands, doubleTime: false };
  const preview = previewSpecial(engine, game.state, commands);
  expect(preview.invalid).toBeFalsy();
  const plan = planMovement(game, 'am', [g]);
  const sent = advanceJournal(start, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let j = advanceJournal(sent, 'ge', { kind: 'open' });
  for (let i = 0; i < 5 && j.exchange?.prompt; i++) j = answer(j);
  expect(at(j)).toEqual(preview.state);
  expect(at(j).pieces[units[0]!]!.loc).toMatchObject({ hex: 'yN7' });
  expect(at(j).pieces[units[1]!]!.loc).toMatchObject({ hex: 'yM8' });
});

it.each(['move.smoke', 'move.recover'])(
  'submits %s without previewing the roll or continuing past it',
  (type) => {
    const g = groups[0]!;
    const unit = g.units[0]!;
    const sw = Object.values(game.state.pieces).find(
      (p) => p.loc.kind === 'held' && p.loc.by === unit,
    )!.id;
    const commands = [
      { type: 'move.start', units: g.units },
      ...(type === 'move.recover'
        ? [
            { type: 'move.drop', sw },
            { type, unit, sw },
          ]
        : [{ type, unit, target: g.from }]),
    ].map((a) => JSON.stringify(a));
    const prior = previewSpecial(engine, game.state, commands.slice(0, -1));
    const preview = previewSpecial(engine, game.state, commands);
    expect(preview.labels).not.toContain(
      'Review required. Remove the last order or use individual movement.',
    );
    expect(preview.terminal).toBe(true);
    expect(preview.state).toEqual(prior.state);
    const order = { ...g, path: [], doubleTime: false, commands };
    const { schedule } = planMovement(game, 'am', [order]);
    const actions = schedule.frames[0]?.actions ?? schedule.tail;
    expect(actions.at(-1)?.type).toBe(type);
    expect(() =>
      planMovement(game, 'am', [{ ...order, commands: [...commands, '{"type":"move.end"}'] }]),
    ).toThrow();
  },
);

it('retains the mobile part of a command group and leaves the next squad intact', () => {
  const orders = [groups[2]!, groups[1]!].map((g) => ({
    ...g,
    doubleTime: false,
    path: [],
    commands: [
      JSON.stringify({ type: 'move.start', units: g.units, doubleTime: true }),
      ...g.path.map((to) => JSON.stringify({ type: 'move.step', to })),
      '{"type":"move.end"}',
    ],
  }));
  const plan = planMovement(game, 'am', orders);
  const submission = advanceJournal(start, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let review = advanceJournal(submission, 'ge', { kind: 'open' });
  review = answer(review);
  expect(review.exchange?.prompt).toBe('yL7');
  review = answer(answer(review, 'yP6'));
  const remaining = review.exchange!.responses.at(-1)!.remaining!;
  expect(remaining[0]?.units).toHaveLength(1);
  expect(remaining[1]).toEqual(orders[1]);
  expect(planMovement({ engine, state: at(review) }, 'am', remaining).schedule.frames[0]?.hex).toBe(
    'yM7',
  );
});

it('rejects a detached step when its original group was removed from the draft', () => {
  const first = answer(opened);
  const state = first.exchange!.responses[0]!.actions.reduce(
    (s, a) => engine.submit(s, a).state,
    game.state,
  );
  const order = {
    ...groups[0]!,
    from: 'yL8',
    doubleTime: false,
    path: [],
    commands: [JSON.stringify({ type: 'move.step', to: 'yM8' })],
  };
  const resumed = { engine, state };
  expect(planMovement(resumed, 'am', [order]).schedule.frames[0]?.hex).toBe('yM8');
  expect(() => planMovement(resumed, 'am', [{ ...order, units: groups[1]!.units }])).toThrow();
  expect(() => planMovement(resumed, 'am', [{ ...order, from: 'yK8' }])).toThrow();
  expect(() =>
    planMovement(game, 'am', [
      {
        ...order,
        from: 'yK8',
        units: groups[1]!.units,
        commands: [
          JSON.stringify({ type: 'move.start', units: groups[0]!.units }),
          JSON.stringify({ type: 'move.step', to: 'yL8' }),
        ],
      },
    ]),
  ).toThrow();
});

it('resumes the second M9 squad from M8 after the first finishes at N7', () => {
  const units = Object.values(game.state.pieces)
    .filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yM9')
    .map((p) => p.id);
  const orders = [
    { type: 'move.start', units },
    { type: 'move.step', to: 'yM8' },
    { type: 'move.step', units: [units[0]], to: 'yN7' },
    { type: 'move.end' },
    { type: 'move.step', to: 'yL8' },
    { type: 'move.end' },
  ].map((a) => JSON.stringify(a));
  const preview = previewSpecial(engine, game.state, orders);
  expect(preview.resumed).toEqual([{ offset: 4, units: [units[1]], from: 'yM8' }]);
  expect(preview.invalid).toBeFalsy();
  const parent = {
    id: 'one',
    units,
    from: 'yM9',
    path: [],
    commands: orders.slice(0, 4),
    doubleTime: false,
  };
  const child = {
    ...parent,
    id: 'two',
    units: [units[1]!],
    from: 'yM8',
    commands: orders.slice(4),
  };
  const plan = planMovement(game, 'am', [parent, child]);
  const sent = advanceJournal(start, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let j = advanceJournal(sent, 'ge', { kind: 'open' });
  for (let i = 0; i < 8 && j.exchange?.prompt; i++) j = answer(j);
  expect(at(j)).toEqual(preview.state);
});

it('drops the stopped subgroup’s remaining commands when fire resumes a waiting unit', () => {
  const stack = groups[2]!;
  const { engine, state } = newGame(DEMO_SCENARIO, 'split3');
  const fixture = new FixtureBuilder(engine, state);
  fixture.until('MPh');
  const game = { engine, state: fixture.state };
  const squad = stack.units.find((id) => game.state.pieces[id]!.defId === 'am.747')!;
  const waiting = stack.units.filter((id) => id !== squad);
  const parent = {
    ...stack,
    doubleTime: false,
    path: [],
    commands: [
      { type: 'move.start', units: stack.units },
      { type: 'move.step', to: 'yK8' },
      { type: 'move.step', units: [squad], to: 'yL7' },
      { type: 'move.end' },
    ].map((a) => JSON.stringify(a)),
  };
  const child = {
    ...parent,
    id: 'waiting',
    from: 'yK8',
    units: waiting,
    commands: [
      JSON.stringify({ type: 'move.step', to: 'yL8' }),
      JSON.stringify({ type: 'move.end' }),
    ],
  };
  const plan = planMovement(game, 'am', [parent, child]);
  const sent = advanceJournal(start, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let j = advanceJournal(sent, 'ge', { kind: 'open' });
  const position = () =>
    provisional(j, 'ge').reduce((s, a) => engine.submit(s, a).state, game.state);
  const pass = () => advanceJournal(j, 'ge', respond(game, j, 'ge', { type: 'defPass' }));
  j = pass();
  expect(j.exchange?.prompt).toBe('yL7');
  const target = position();
  const shot = fireOptions({ engine, state: target }, 'ge').find((a) => {
    const unit = (a.decl as { units: string[] } | undefined)?.units[0];
    const loc = unit && target.pieces[unit]?.loc;
    return loc && loc.kind === 'hex' && loc.hex === 'yP6';
  });
  expect(shot).toBeDefined();
  j = advanceJournal(j, 'ge', respond(game, j, 'ge', shot!));
  if (j.exchange?.prompt) j = pass();
  expect(position().pieces[squad]!.tags.moved).toBe(true);
  expect(j.exchange!.responses.at(-1)!.remaining).toEqual([child]);
  expect(planMovement({ engine, state: position() }, 'am', [child]).schedule.frames[0]?.hex).toBe(
    'yL8',
  );
});
