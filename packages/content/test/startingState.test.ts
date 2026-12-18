import { describe, expect, it } from 'vitest';
import type { ScenarioDef } from '@asl/rules';
import { T3 } from '@asl/rules';
import { ASL_TESTBED_HOB_SCENARIO, newGame, scenarioById } from '../src';

const unit = (state: ReturnType<typeof newGame>['state'], side: string, defId: string) =>
  Object.values(state.pieces).find((p) => p.side === side && p.defId === defId)!;

describe('scenario opening setup state', () => {
  it('starts the Tutorial 20 American squad broken without DM in a fully fixed setup', () => {
    const game = newGame(scenarioById('jay-example-20')!, 'tutorial-20-opening');
    const squad = unit(game.state, 'am', 'am.666');

    expect(game.state).toMatchObject({ turn: 1, phase: 'RPh', attacker: 'ge' });
    expect(squad.loc).toEqual({ kind: 'hex', hex: 'vP7' });
    expect(squad.tags).toMatchObject({ broken: true });
    expect(squad.tags['dm']).toBeUndefined();
    expect(game.events.filter((e) => e.type === 'ssr.setUpBroken')).toHaveLength(1);
  });

  it('still applies set-up-broken after a player completes an area setup', () => {
    const tutorial = scenarioById('jay-example-20')!;
    const scenario: ScenarioDef = {
      ...tutorial,
      forces: tutorial.forces.map((force) =>
        force.side === 'am' && force.units.some((u) => u.def === 'am.666')
          ? { ...force, setup: { kind: 'area', description: 'test setup area', hexes: ['vP7'] } }
          : force,
      ),
    };
    const game = newGame(scenario, 'tutorial-20-area-setup');
    const decision = game.engine.currentDecision(game.state)!;
    expect(decision.kind).toBe('setup');
    const action = game.engine.legalActions(game.state, decision.owner, ['setup.place'])[0]!;
    const placed = game.engine.submit(game.state, action);
    const squad = unit(placed.state, 'am', 'am.666');

    expect(placed.state.phase).toBe('RPh');
    expect(squad.tags).toMatchObject({ broken: true });
    expect(squad.tags['dm']).toBeUndefined();
    expect(placed.events.filter((e) => e.type === 'ssr.setUpBroken')).toHaveLength(1);
  });

  it('starts Tutorial 22’s German Pz IVH immobilized in a fully fixed setup', () => {
    const game = newGame(scenarioById('jay-example-22')!, 'tutorial-22-opening');
    const pziv = unit(game.state, 'ge', 'ge.pzivh');

    expect(game.state.phase).toBe('RPh');
    expect(pziv.loc).toEqual({ kind: 'hex', hex: 'uV2' });
    expect(pziv.tags[T3.immob]).toBe(true);
    expect(game.events.filter((e) => e.type === 'ssr.setUpImmobilized')).toHaveLength(1);
  });

  it('starts fixed-on-board vehicles in Motion only when the setup explicitly says so', () => {
    const movement = newGame(scenarioById('jay-example-17')!, 'tutorial-17-opening');
    const m4 = unit(movement.state, 'am', 'am.M4A2L');
    expect(m4.loc).toEqual({ kind: 'hex', hex: 'vO7' });
    expect(m4.tags).toMatchObject({ [T3.vca]: 4, [T3.motion]: true });

    const terrain = newGame(scenarioById('jay-example-24')!, 'tutorial-24-opening');
    const t34 = unit(terrain.state, 'ru', 'ru.T34M41');
    const pziv = unit(terrain.state, 'ge', 'ge.pzivh');
    expect(t34.tags).toMatchObject({ [T3.vca]: 0, [T3.motion]: true });
    expect(pziv.tags[T3.vca]).toBe(3);
    expect(pziv.tags[T3.motion]).toBeUndefined();
  });

  it('applies fixed-setup Heat of Battle SSRs as Player Turn 1 begins', () => {
    const scenario: ScenarioDef = {
      ...ASL_TESTBED_HOB_SCENARIO,
      id: 'fixed-setup-hob-test',
      forces: [
        { side: 'ru', units: [{ def: 'ru.447', count: 1 }], setup: { kind: 'hexes', hexes: ['uO7'] } },
        { side: 'ge', units: [{ def: 'ge.L80', count: 1 }], setup: { kind: 'hexes', hexes: ['uU4'] } },
      ],
      ssr: [
        { module: 'set-up-berserk', params: { side: 'ru', hexes: ['uO7'] }, text: 'Test fixed-setup berserk.' },
        { module: 'heroic', params: { side: 'ge', defs: ['ge.L80'] }, text: 'Test fixed-setup hero.' },
        { module: 'set-up-wounded', params: { side: 'ge', hexes: ['uU4'] }, text: 'Test fixed-setup wound.' },
      ],
    };
    const game = newGame(scenario, 'fixed-setup-hob');
    // Full ASL: each side places its Sniper before play begins (ASLRB A14.2), the units being in fixed hexes.
    const events = [...game.events];
    for (let guard = 0; guard < 10 && game.state.phase === 'setup'; guard++) {
      const d = game.engine.currentDecision(game.state)!;
      const r = game.engine.submit(game.state, game.engine.legalActions(game.state, d.owner)[0]!);
      game.state = r.state;
      events.push(...r.events);
    }
    const squad = unit(game.state, 'ru', 'ru.447');
    const leader = unit(game.state, 'ge', 'ge.L80');

    expect(game.state.phase).toBe('RPh');
    expect(squad.tags['berserk']).toBe(true);
    expect(leader.tags['heroic']).toBe(true);
    expect(leader.tags['wounds']).toBe(1);
    expect(events.filter((e) => e.type === 'ssr.setUpHob')).toHaveLength(1);
  });
});
