import { expect, it } from 'vitest';
import { FixtureBuilder } from '@asl/content';
import { crossroads, play, editing, retained, type Answer } from '../src/correspondence/exchange';

const { engine, state, routes } = crossroads();
const pass: Answer = 'Pass';
const shots: Answer[] = [pass, pass, pass, 'Fire', pass, pass, pass, pass, pass, 'Fire'];

it('matches independent step-by-step Live decisions when both players pass', () => {
  const f = new FixtureBuilder(engine, state);
  for (const r of routes) {
    f.act({ type: 'move.start', units: r.units, doubleTime: true });
    for (const to of r.path) {
      f.act({ type: 'move.step', to });
      f.settle('am');
    }
    f.act({ type: 'move.end' });
    f.settle('am');
  }
  const p = play(engine, state, routes);
  expect(p.error).toBeUndefined();
  expect(p.state).toEqual(f.state);
  expect(p.responses.length).toBeGreaterThanOrEqual(15);
  expect(p.rows[1]!.before.pieces[routes[0]!.units[0]!]!.loc).toMatchObject({ hex: 'yN6' });
});
it('reveals only the current step, then stops at the pin', () => {
  const first = play(engine, state, routes, []);
  expect(first.prompt?.label).toContain('L8');
  expect(first.responses).toHaveLength(0);
  const p = play(engine, state, routes, shots);
  expect(p.error).toBeUndefined();
  expect(p.responses[3]!.label).toContain('4+3 · 3+1 · Continues');
  expect(p.responses.at(-1)!.label).toContain('Pinned');
  expect(p.prompt).toBeUndefined();
  expect(p.rows).toHaveLength(2);
  expect(p.responses.at(-1)!.remaining).toEqual(routes.slice(2));
});
it('can change course at O7, keep only C, and retain the first roll', () => {
  const shot = play(engine, state, routes, shots).responses[3]!;
  const [a, , c] = shot.remaining;
  expect(a?.path).toEqual(['yN6']);
  const options = editing(engine, shot.state, { ...a!, path: [] });
  const to = options.find((h) => h !== 'yN6')!;
  expect(to).toBeTruthy();
  const revised = play(engine, shot.state, [{ ...a!, path: [to] }, c!]);
  expect(revised.error).toBeUndefined();
  expect(revised.state.rng).toEqual(shot.state.rng);
  expect(revised.state.pieces[routes[1]!.units[0]!]!.loc).toMatchObject({ hex: 'yL9' });
  expect(revised.state.pieces[c!.units[0]!]!.loc).toMatchObject({ hex: 'yN7' });
});
it('stops projection at an invalid retained route', () => {
  const p = play(engine, state, [routes[0]!, { ...routes[1]!, path: ['yP1'] }, routes[2]!]);
  expect(p.error).toBeTruthy();
  expect(p.rows).toHaveLength(2);
});

it('revalidates an early end and offers the final First Fire decision', () => {
  const first = play(engine, state, routes, ['Pass']).responses[0]!;
  const ended = { ...first.remaining[0]!, path: [] };
  const pending = play(engine, first.state, [ended], []);
  expect(pending.prompt?.label).toContain('Move over');
  expect(play(engine, first.state, [ended], ['Pass']).responses[0]!.remaining).toEqual([]);
});

it('preserves the pin when C moves after B is stopped', () => {
  const pin = play(engine, state, routes, shots).responses.at(-1)!;
  const rest = play(engine, pin.state, pin.remaining);
  expect(rest.error).toBeUndefined();
  expect(rest.state.pieces[routes[1]!.units[0]!]!.tags['pinned']).toBe(true);
  expect(rest.state.pieces[routes[2]!.units[0]!]!.loc).toMatchObject({ hex: 'yN7' });
});

it('keeps unit choices in execution order, including a required end for the active unit', () => {
  const shot = play(engine, state, routes, shots).responses[3]!;
  const [a, b, c] = shot.remaining;
  expect(retained(shot.remaining, [c!.name, a!.name])).toEqual([a, c]);
  expect(retained(shot.remaining, [b!.name])).toEqual([{ ...a, path: [] }, b]);
  expect(retained(shot.remaining, [])).toEqual([{ ...a, path: [] }]);
});

it('replays the accepted prefix plus a new route without the provisional pin', () => {
  const shot = play(engine, state, routes, shots).responses[3]!;
  const [a, , c] = shot.remaining;
  const revised = play(engine, shot.state, [{ ...a!, path: ['yO6'] }, c!]);
  expect(revised.error).toBeUndefined();
  const log = [...shot.actions, ...revised.actions];
  expect(log.filter((a) => a.type === 'defFire')).toHaveLength(1);
  expect(log.reduce((s, a) => engine.submit(s, a).state, state)).toEqual(revised.state);
});

it('keeps the final step cost when residual fire stops the stack', () => {
  const { engine, state, routes } = crossroads('pbem2');
  const marked = { ...state, hexMarkers: { ...state.hexMarkers, yN7: { residualFp: 12 } } };
  const preview = play(engine, marked, [routes[2]!]);
  expect(preview.error).toBeUndefined();
  expect(preview.rows[0]?.costs).toEqual([2, 2, 1, 2, 1]);
});
