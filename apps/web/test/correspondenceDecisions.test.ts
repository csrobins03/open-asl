import { expect, it } from 'vitest';
import { DEMO_SCENARIO, FixtureBuilder, newGame } from '@asl/content';
import { describeEvents } from '../src/game/describe';

function opening() {
  const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
  return new FixtureBuilder(engine, state);
}

it('SK1 3.1 keeps a defender transfer available even with no rally targets', () => {
  const f = opening();
  f.pass();
  expect(f.state.phase).toBe('RPh');
  expect(f.decision.owner).toBe('ge');
  const types = f.engine.legalActions(f.state, 'ge').map((a) => a.type);
  expect(types).toContain('endPhase');
  expect(types).not.toContain('rally.rally');
  // At P5 the weapon can pass to the leader. The menu validates this directly.
  const sw = 'ge.0.0.ge.467.1.sw1';
  const to = 'ge.4.0.ge.L81.1';
  f.act({ type: 'rally.transfer', sw, to });
  expect(f.state.pieces[sw]?.loc).toEqual({ kind: 'held', by: to });
  f.pass();
  expect(f.state.phase).toBe('PFPh');
  expect(f.state.pieces[sw]?.loc).toEqual({ kind: 'held', by: to });
});

it('SK1 3.6 and 3.8 enter empty Rout and Close Combat without handing off', () => {
  const f = opening();
  const prompts: string[] = [];
  for (let i = 0; i < 12 && f.state.attacker === 'am'; i++) {
    prompts.push(f.state.phase + '/' + f.decision.owner);
    f.pass();
  }
  expect(prompts).toEqual(['RPh/am', 'RPh/ge', 'PFPh/am', 'MPh/am', 'DFPh/ge', 'AFPh/am', 'APh/am']);
  const phases = f.events.filter((e) => e.type === 'turn.phaseStarted')
    .map((e) => (e.payload as { phase: string }).phase);
  expect(phases).toContain('RtPh');
  expect(phases).toContain('CCPh');
  expect(f.state.phase).toBe('RPh');
  expect(f.state.attacker).toBe('ge');
});

it('labels automatic Rally passes without changing the replay event sequence', () => {
  const f = opening();
  f.pass();
  const before = f.events.length;
  f.pass();
  const events = f.events.slice(before);
  const original = events.map((e) => e.seq);
  Object.assign(events[0]!, { automaticSide: 'ge' });
  const lines = describeEvents(f.engine.env(f.state), events);
  expect(lines.filter((l) => l.text.includes('no legal Rally action'))).toHaveLength(1);
  Object.assign(events[0]!, { queuedRally: true });
  const ordered = describeEvents(f.engine.env(f.state), events);
  expect(ordered.some((l) => l.text.includes('ended Rally as ordered'))).toBe(true);
  expect(ordered.some((l) => l.text.includes('no legal Rally action'))).toBe(false);
  expect(events.map((e) => e.seq)).toEqual(original);
});

it('shows private Rally skip notes in order without creating replay events', () => {
  const f = opening();
  f.pass();
  const events = structuredClone(f.events);
  const notes = ['Rally order 1 · Leader eliminated', 'Rally order 2 · Weapon destroyed'];
  Object.assign(events.at(-1)!, { rallyNotes: notes });
  const env = f.engine.env(f.state);
  expect(describeEvents(env, events, 'ge').slice(-2).map(l => l.text)).toEqual(notes);
  expect(describeEvents(env, f.events, 'am').some(l => notes.includes(l.text))).toBe(false);
  expect(events.map(e => e.seq)).toEqual(f.events.map(e => e.seq));
});
