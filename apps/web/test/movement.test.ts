import { defaultHandoff } from '@asl/content';
import { it, expect } from 'vitest';
import { crossroads, play, retained } from '../src/correspondence/exchange';
import { groups, reviewMovement, type Choice, type Version } from '../src/correspondence/movement';
const { engine, state, routes } = crossroads();
const run = (answers: Choice[], v: Version = 'v2') =>
  reviewMovement(engine, state, routes, answers, v);
const passes: Choice[] = ['Pass', 'Pass', 'Pass'];
const p5 = run(passes).prompt!.options.find((o) => o.sources.includes('yP5'))!.index;
const fired = [...passes, p5];
const finished: Choice[] = [...fired, 'Pass'];
it('finishes fire at one expenditure before returning the private queue', () => {
  const first = run(fired);
  expect(first.responses.every((r) => !r.canResume)).toBe(true);
  expect(run(finished).responses.at(-1)?.canResume).toBe(true);
  expect(first.prompt?.hex).toBe('yO7');
  expect(first.prompt?.log.join(' ')).toContain('passed');
  const second = run([...fired, 0]);
  expect(second.prompt?.hex).toBe('yO7');
  expect(second.prompt?.log.join(' ')).toContain('Attack 2');
  const result = run([...fired, 0, 'Pass']);
  expect(result.error).toBeUndefined();
  expect(result.prompt).toBeUndefined();
  expect(result.responses).toHaveLength(4);
  expect(result.responses.at(-1)?.remaining).toEqual([
    { ...routes[0], ongoing: true, from: 'yO7', path: ['yN6'] },
    ...routes.slice(1),
  ]);
});
it('offers a friendly handback after firing but not on an ordinary pass', () => {
  expect(run([], 'v3').prompt?.canReturn).toBe(false);
  expect(run(fired, 'v3').prompt?.canFinishAndContinue).toBe(true);
  expect(run(fired, 'v2').prompt?.canFinishAndContinue).toBe(false);
  expect(run(finished, 'v3').prompt?.handoff).toBe('step');
  expect(run([...finished, 'Return'], 'v3').state).toEqual(run(finished).state);
  const continued: Choice[] = [...finished, 'Continue'];
  expect(run(continued, 'v3').prompt?.hex).toBe('yN6');
  expect(run(continued, 'v3').prompt?.canReturn).toBe(false);
});
it('pauses privately before B enters the new residual at O7', () => {
  const changed = [routes[0]!, { ...routes[1]!, path: ['yL8', 'yM8', 'yN7', 'yO7'] }];
  const x = reviewMovement(
    engine,
    state,
    changed,
    [...finished, 'Continue', 'Pass', ...passes],
    'v3',
  );
  expect(x.error).toContain('residual');
  expect(x.prompt).toBeUndefined();
  expect(x.responses.at(-1)?.remaining[0]?.path).toEqual(['yO7']);
  expect(x.state.pieces[changed[1]!.units[0]!]!.loc).toMatchObject({ hex: 'yN7' });
  const paused = x.responses.at(-1)!;
  const kept = retained(paused.remaining, [changed[1]!.name]);
  const resumed = reviewMovement(engine, paused.state, kept, [], 'v3');
  expect(resumed.error).toBeUndefined();
  expect(resumed.actions).toContainEqual(expect.objectContaining({ type: 'move.step', to: 'yO7' }));
  const cleared = retained(paused.remaining, []);
  const ending = reviewMovement(engine, paused.state, cleared, [], 'v3');
  expect(ending.prompt?.hex).toBe('yN7');
  expect(ending.prompt?.label).toContain('Move over');
  const ended = reviewMovement(engine, paused.state, cleared, ['Pass'], 'v3');
  expect(ended.error).toBeUndefined();
  expect(ended.actions.map((a) => a.type)).toEqual(['move.end', 'defPass']);
  expect(ended.state.pieces[changed[1]!.units[0]!]!.loc).toMatchObject({ hex: 'yN7' });
});
it('lets the defender hand back at a pin or continue to C', () => {
  const before: Choice[] = [...finished, 'Continue', 'Pass', ...passes, 'Pass'];
  const p1 = run(before, 'v3').prompt!.options.find((o) => o.sources.includes('yP1'))!.index;
  expect(run([...before, p1], 'v3').prompt?.canFinishAndContinue).toBeFalsy();
  const x = run([...before, p1, 'Pass'], 'v3');
  expect(x.responses.at(-1)?.label).toContain('Pinned');
  expect(x.prompt?.handoff).toBe('nextGroup');
  const returned = run([...before, p1, 'Pass', 'Return'], 'v3');
  expect(returned.responses.at(-1)?.remaining).toEqual([routes[2]]);
  expect(returned.responses.at(-1)?.stopped).toBe(true);
  const continued = run([...before, p1, 'Pass', 'Continue'], 'v3');
  expect(continued.prompt?.hex).toBe('yK8');
  expect(continued.state.pieces[routes[1]!.units[0]!]!.tags['pinned']).toBe(true);
});
it('supports moving the squad and leader separately or together', () => {
  const [, , stack, squad, leader] = groups(routes);
  expect(stack!.units).toEqual([...squad!.units, ...leader!.units]);
  expect(play(engine, state, [squad!]).error).toContain('lacks the MF');
  const short = { ...squad!, path: ['yK8', 'yL7'] };
  for (const queue of [[stack!], [short, leader!]]) {
    const planned = play(engine, state, queue);
    expect(planned.error).toBeUndefined();
    expect(planned.rows.every((row, i) => row.costs.length === queue[i]!.path.length)).toBe(true);
    const actual = reviewMovement(
      engine,
      state,
      queue,
      planned.responses.map(() => 'Pass'),
      'v2',
    );
    expect(actual.error).toBeUndefined();
    expect(actual.state).toEqual(planned.state);
  }
});
it('reuses the unedited remainder after the immediate handoff', () => {
  const shot = run(finished).responses.at(-1)!;
  const resumed = reviewMovement(engine, shot.state, shot.remaining, Array(20).fill('Pass'), 'v2');
  expect(resumed.error).toBeUndefined();
  expect(resumed.prompt).toBeUndefined();
  expect(resumed.state.pieces[routes[2]!.units[0]!]!.loc).toMatchObject({ hex: 'yN7' });
  expect(resumed.state.rng).toEqual(shot.state.rng);
});
it('skips the broken squad’s remaining step when return on break is off', () => {
  const demo = crossroads('pbem1');
  const replay = (v: Version, choices: Choice[]) =>
    reviewMovement(
      demo.engine,
      demo.state,
      demo.routes,
      choices,
      v,
      v === 'v3' ? { ...defaultHandoff, break: false } : undefined,
    );
  expect(replay('v2', finished).prompt).toBeUndefined();
  expect(replay('v3', finished).prompt?.handoff).toBe('nextGroup');
  const next = replay('v3', [...finished, 'Continue']);
  expect(next.prompt?.hex).toBe('yL8');
  const a = next.state.pieces[demo.routes[0]!.units[0]!]!;
  expect(a.tags['broken']).toBe(true);
  expect(a.loc).toMatchObject({ hex: 'yO7' });
});
it('logs the 9-1 stack crossing M7 without asking for a pass after P6 fires', () => {
  const before: Choice[] = [...finished, 'Continue', 'Pass', ...passes, 'Pass'];
  const p6 = run(before, 'v3').prompt!.options.find(
    (o) => o.sources.includes('yP6') && o.label.includes('HMG'),
  )!;
  const choices: Choice[] = [...before, p6.index, 'Pass', 'Continue'];
  expect(run(choices.slice(0, -1), 'v3').responses.at(-1)?.label).toContain('Broken');
  const continueAfterBreak = (answers: Choice[]) =>
    reviewMovement(engine, state, routes, answers, 'v3', { ...defaultHandoff, break: false });
  expect(continueAfterBreak(choices).prompt?.hex).toBe('yK8');
  const result = continueAfterBreak([...choices, 'Pass']);
  expect(result.prompt?.hex).toBe('yN6');
  expect(result.responses.at(-1)?.label).toContain(
    'M7 · Step 3 · 1 MF · No First Fire opportunity',
  );
  for (const id of routes[2]!.units) {
    expect(result.responses.at(-1)?.state.pieces[id]!.loc).toMatchObject({ hex: 'yM7' });
  }
});
it('treats pin and break as independent return instructions', () => {
  const demo = crossroads('pbem1');
  const broken = (stop: boolean) =>
    reviewMovement(demo.engine, demo.state, demo.routes, finished, 'v3', {
      ...defaultHandoff,
      break: stop,
      pin: !stop,
    });
  expect(broken(true).responses.at(-1)?.stopped).toBe(true);
  expect(broken(false).prompt?.handoff).toBe('nextGroup');
  const before: Choice[] = [...finished, 'Continue', 'Pass', ...passes, 'Pass'];
  const p1 = run(before, 'v3').prompt!.options.find((o) => o.sources.includes('yP1'))!.index;
  const pinned = (stop: boolean) =>
    reviewMovement(engine, state, routes, [...before, p1, 'Pass'], 'v3', {
      ...defaultHandoff,
      pin: stop,
      break: !stop,
    });
  expect(pinned(true).responses.at(-1)?.stopped).toBe(true);
  expect(pinned(false).prompt?.handoff).toBe('nextGroup');
});
