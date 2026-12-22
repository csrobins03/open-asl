import { it, expect } from 'vitest';
import { defaultHandoff, pauseBefore, DEMO_SCENARIO, FixtureBuilder, newGame } from '@asl/content';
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
