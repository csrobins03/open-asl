import { expect, it } from 'vitest';
import {
  actor,
  advance,
  describe,
  finished,
  hasOrder,
  opening,
  options,
  passTrace,
  step,
  take,
  type Turn,
} from '../src/correspondence/rally';

function choose(t: Turn, part: string) {
  const a = options(t).find((x) => describe(t.state, x).includes(part));
  if (!a) throw Error('Missing ' + part);
  return advance(take(t, a));
}

it('SK §3.1 skips empty windows without manufacturing a defender handoff', () => {
  const t = advance(opening('empty'));
  expect(finished(t)).toBe(true);
  expect(t.state.phase).toBe('PFPh');
  expect(t.handoffs).toBe(0);
  expect(t.log).toHaveLength(12);
  expect(t.log.every((l) => l.endsWith('Empty'))).toBe(true);
});

it('§3.1a always asks for placement, even in unattended mode', () => {
  const t = advance(opening('entry'), true);
  expect(step(t).title).toBe('Reinforcements');
  expect(() => take(t, 'Done')).toThrow('Placement required');
  for (const a of options(t)) {
    const q = advance(take(t, a));
    expect(q.state.phase).toBe('PFPh');
    expect(q.actions[0]?.type).toBe('setup.offboard');
  }
});

it('§3.1b–d gives both sides recovery before repair and blocks a freshly recovered weapon', () => {
  let t = advance(opening('mixed'));
  expect(actor(t)).toBe('am');
  t = choose(t, 'K8');
  expect(actor(t)).toBe('ge');
  expect(options(t)).toHaveLength(2);
  expect(t.log.join(' ')).not.toContain('Repaired');
  t = choose(t, '4-6-7');
  expect(step(t).title).toBe('Repair');
  t = choose(t, 'MMG');
  t = choose(t, 'LMG');
  expect(t.log.some((l) => l.endsWith('Repaired'))).toBe(true);
  expect(t.log.some((l) => l.endsWith('Lost'))).toBe(true);
  expect(options(t).map((a) => describe(t.state, a))).toEqual(['Pass MMG · M9 to 6-6-7 · M9']);
  t = advance(take(t, 'Done'));
  expect(step(t).title).toBe('Self-rally');
});

it('§3.1d distinguishes an optional transfer from a forced pass and allows an override before reveal', () => {
  const base = opening('transfer');
  const t = advance({ ...base, orders: { am: [], ge: ['Transfer'] } });
  expect(actor(t)).toBe('ge');
  expect(hasOrder(t)).toBe(true);
  expect(() => take(t, 'Empty')).toThrow('choice remains');
  expect(passTrace(base).handoffs).toBe(2);
  expect(advance(take(t, 'Standing pass')).handoffs).toBe(2);
  const passed = advance(t, true);
  expect(passed.handoffs).toBe(0);
  expect(passed.log).toContain('German · Transfer · Standing pass');
  const transferred = choose(t, '8-1');
  expect(hasOrder(transferred)).toBe(false);
  expect(transferred.state.pieces['ge.0.0.ge.467.1.sw1']!.loc).toEqual({
    kind: 'held',
    by: 'ge.4.0.ge.L81.1',
  });
  expect(passed.state.pieces['ge.0.0.ge.467.1.sw1']!.loc).toEqual({
    kind: 'held',
    by: 'ge.0.0.ge.467.1',
  });
});

it('§3.1e–f recalculates leader assistance and rejects a stale self-rally', () => {
  const base = opening('leader');
  const t = advance(base);
  const old = options(t)[0]!;
  const rallied = choose(t, '9-1');
  expect(step(rallied).title).toBe('Unit rallies');
  expect(() => take(rallied, old)).toThrow('Stale');
  const end = choose(rallied, '7-4-7');
  expect(finished(end)).toBe(true);
  expect(end.actions.reduce((s, a) => t.engine.submit(s, a).state, base.state)).toEqual(end.state);
});

it('§3.1h permits revising a voluntary DM decision until the step closes', () => {
  const dm = advance(take(advance(opening('dm')), 'Done'));
  expect(step(dm).title).toBe('DM removal');
  const remove = choose(dm, 'Remove DM');
  const keep = choose(remove, 'Keep DM');
  expect(advance(take(remove, 'Done')).state.pieces['am.6.0.am.666.2']!.tags['dm']).toBeFalsy();
  expect(advance(take(keep, 'Done')).state.pieces['am.6.0.am.666.2']!.tags['dm']).toBe(true);
});

it('counts changes of human responsibility, including return to Prep Fire', () => {
  const t = opening('mixed');
  expect(passTrace(t).handoffs).toBe(6);
  expect(passTrace({ ...t, orders: { am: [], ge: ['Recovery', 'Repair'] } }).handoffs).toBe(2);
});

it('keeps a DM override in effect for the whole step', () => {
  const t = opening('dm');
  const dm = advance(take(advance({ ...t, orders: { am: ['DM removal'], ge: [] } }), 'Done'));
  expect(hasOrder(dm)).toBe(true);
  const remove = choose(dm, 'Remove DM');
  expect(hasOrder(remove)).toBe(false);
  expect(advance(remove, true)).toBe(remove);
  expect(() => take(remove, 'Standing pass')).toThrow('No pending order');
});

it('does not count exhausted opportunities as empty', () => {
  const t = choose(advance(opening('leader')), '9-1');
  expect(t.log).not.toContain('American · Self-rally · Empty');
});
