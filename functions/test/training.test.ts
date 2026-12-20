import { describe, expect, it, vi } from 'vitest';
import { ALL_SCENARIOS, isTraining } from '@asl/content';

vi.mock('../src/lib/app', async (orig) => {
  const real = await orig<typeof import('../src/lib/app')>();
  const doc = (path: string) => ({ id: path.split('/').pop(), path });
  return { ...real, db: { collection: (c: string) => ({ doc: (id: string) => doc(`${c}/${id}`) }) } };
});

/**
 * Training scenarios (Open ASL's demos and the tutorial examples) are played to learn the rules: a game of one is always
 * friendly, counting for no Elo, wins, losses or decorations, against a player or the computer.
 */
describe('training scenarios', () => {
  it('are the demo and tutorial-example products, and the decorations catalogue holds none of them', async () => {
    const { serviceScenarios } = await import('@asl/content');
    const training = ALL_SCENARIOS.filter(isTraining).map((s) => s.id);
    expect(training).toEqual(expect.arrayContaining(['demo-crossroads', 'demo-armor', 'jay-example-1']));
    expect(training).not.toContain('sk-s7');
    expect(serviceScenarios().filter(isTraining)).toEqual([]);
  });

  /** Scores a finished online match of `scenarioId` created ranked, through a transaction that records its writes. */
  const score = async (scenarioId: string) => {
    const { applyMatchResult } = await import('../src/matches');
    const updates: { path: string; data: Record<string, unknown> }[] = [];
    const sets: { path: string; data: Record<string, unknown> }[] = [];
    const tx = {
      update: (ref: { path: string }, data: Record<string, unknown>) => void updates.push({ path: ref.path, data }),
      set: (ref: { path: string }, data: Record<string, unknown>) => void sets.push({ path: ref.path, data }),
      create: (ref: { path: string }, data: Record<string, unknown>) => void sets.push({ path: ref.path, data }),
    };
    const col = (base: string) => (c: string) => ({ doc: (id: string) => ({ id, path: `${base}${c}/${id}` }) });
    const matchDoc = { id: 'm1', path: 'matches/m1', collection: col('matches/m1/'), firestore: { collection: col('') } };
    const scenario = ALL_SCENARIOS.find((s) => s.id === scenarioId)!;
    const [a, b] = scenario.sides.map((s) => s.side) as [string, string];
    const user = { elo: 1200, wins: 0, losses: 0, draws: 0, onlineGames: 0, streak: 0, xp: 0, scenariosCompleted: [], medals: [], activeMatchId: 'm1' };
    const players = { u1: { ref: { path: 'users/u1' }, data: user }, u2: { ref: { path: 'users/u2' }, data: user } };
    const match = {
      mode: 'online', competition: 'ranked', visibility: 'public', scenarioId, scenarioTitle: scenario.title, balance: [], playerIds: ['u1', 'u2'],
      seats: { [a]: { uid: 'u1', displayName: 'Able' }, [b]: { uid: 'u2', displayName: 'Baker' } },
      summary: { turn: scenario.turns, phase: 'CCPh', attacker: b, seq: 100, toMove: null },
    };
    const r = applyMatchResult(tx as never, matchDoc as never, match as never, players as never, { winner: a, reason: 'victory conditions' });
    return { r, updates, sets };
  };

  it('a match of one created ranked is scored as a friendly: no Elo, record or decorations', async () => {
    const { r, updates, sets } = await score('jay-example-1');
    expect(r.result.eloDelta).toBeUndefined();
    expect(updates.find((u) => u.path === 'matches/m1')!.data).toMatchObject({ competition: 'friendly' });
    for (const uid of ['u1', 'u2']) {
      const u = updates.find((x) => x.path === `users/${uid}`)!.data;
      expect(u, uid).toMatchObject({ elo: 1200, wins: 0, losses: 0, draws: 0, streak: 0 });
      expect(u['service'], uid).toBeUndefined();
      expect(u['betaScenarios'], uid).toEqual([]);
    }
    expect(sets.find((s) => s.path === 'publicResults/m1')!.data).toMatchObject({ competition: 'friendly' });
    expect(sets.find((s) => s.path.startsWith('scenarioStats/'))!.data).toMatchObject({ rankedResults: expect.anything() });
  });

  it('a ranked match of a real scenario still moves Elo and the record (the control)', async () => {
    const { r, updates } = await score('sk-s7');
    expect(r.result.eloDelta).toBeGreaterThan(0);
    expect(updates.find((x) => x.path === 'users/u1')!.data).toMatchObject({ wins: 1 });
    expect(updates.find((x) => x.path === 'users/u1')!.data['service']).toBeDefined();
  });
});
