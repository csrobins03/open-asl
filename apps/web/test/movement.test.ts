import { it, expect } from 'vitest';
import { crossroads, play } from '../src/correspondence/exchange';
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
it('lets Friendly players return now or after one more safe step', () => {
  expect(run(finished, 'v3').prompt?.handoff).toBe(true);
  expect(run([...finished, 'Return'], 'v3').state).toEqual(run(finished).state);
  const continued: Choice[] = [...finished, 'Continue'];
  expect(run(continued, 'v3').prompt?.hex).toBe('yN6');
  expect(run([...continued, 'Return'], 'v3').responses.at(-1)?.stopped).toBe(true);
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
});
it('stops on a pin even in Friendly play', () => {
  const before: Choice[] = [...finished, 'Continue', 'Pass', ...passes, 'Pass'];
  const p1 = run(before, 'v3').prompt!.options.find((o) => o.sources.includes('yP1'))!.index;
  const x = run([...before, p1, 'Pass'], 'v3');
  expect(x.responses.at(-1)?.label).toContain('Pinned');
  expect(x.prompt).toBeUndefined();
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
