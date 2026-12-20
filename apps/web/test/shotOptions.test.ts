import { describe, expect, it } from 'vitest';
import { CZ5_DEF, CZ5_DEF_ID, CZ_CA, CZ_CLAIM, CZ_DEF, CZ_DEF_ID, aslConcealmentModules, aslCoreModules, piecesModule, redactState, sk1CoreModules, sk2CoreModules, sk3CoreModules, turnModule } from '@asl/rules';
import { GE_VS_BR, RU_VS_GE, act, makeEngine, type PieceSpec } from '../../../packages/rules/test/fixtures';
import { ASL_TESTBED_SMOKE_SCENARIO, fixtureActions, newGame, scenarioById } from '@asl/content';
import { directedShotOptions, fireMenuHint, shotOptions } from '../src/game/ordnance';

const extra = [...sk2CoreModules, ...sk3CoreModules];
const t34 = (tags: Record<string, string | number | boolean> = {}): PieceSpec => ({ id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'yM8', tags: { vca: 0, ca: 0, ...tags } });
const options = (pieces: PieceSpec[]) => {
  const { engine, state } = makeEngine({ pieces, scenario: { ...RU_VS_GE, firstSide: 'ge' }, extra, startPhase: 'DFPh' });
  return shotOptions(engine.env(state), 't34', 'final');
};

describe('vehicle Main Armament fire options', () => {
  it('a CE crew in a Restricted Slow Traverse turret has every option disabled, saying why (SK4 7.2)', () => {
    const opts = options([t34({ ce: true }), { id: 'sq', def: 'ge.467', side: 'ge', hex: 'yM5' }]);
    expect(opts.length).toBeGreaterThan(0);
    for (const o of opts) {
      expect(o.available).toBe(false);
      expect(o.hint).toMatch(/Restricted Slow Traverse/);
    }
  });

  it('Buttoned Up it may fire; the Vehicle Target Type waits for an enemy vehicle in sight', () => {
    const noTank = options([t34(), { id: 'sq', def: 'ge.467', side: 'ge', hex: 'yM5' }]);
    expect(noTank.find((o) => o.type === 'ITT')?.available).toBe(true);
    for (const o of noTank.filter((o) => o.type === 'VTT')) expect(o.hint).toMatch(/No enemy vehicle/);
    const tank = options([t34(), { id: 'pziv', def: 'ge.pzivf2', side: 'ge', hex: 'yM5', tags: { vca: 3, ca: 3 } }]);
    expect(tank.find((o) => o.type === 'VTT')?.available).toBe(true);
  });
});

describe('full ASL: the Vehicle Target Type at a 5/8" "?" stack (C3.31, A12.2, A12.11)', () => {
  it('offered with no vehicle in sight when an enemy 5/8" stack stands on the map, read from the firing side\'s view', () => {
    const q5 = (id: string): PieceSpec => ({ id, def: CZ5_DEF_ID, side: 'ge', hex: 'yM5', tags: { [CZ_CLAIM]: 'vehicle', [CZ_CA]: 3 } });
    const { engine, state } = makeEngine({
      pieces: [t34(), q5('d1'), q5('d2'), { id: 'far', def: 'ge.467', side: 'ge', hex: 'yA1' }],
      scenario: { ...RU_VS_GE, firstSide: 'ge', date: '20 August 1942', month: 8 } as never,
      modules: [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules],
      counters: { [CZ_DEF_ID]: CZ_DEF, [CZ5_DEF_ID]: CZ5_DEF },
      // In woods: out of Concealment Terrain a stack claiming a vehicle would lose its "?" in the T-34's LOS (Case H).
      terrain: { yM5: { terrain: 'woods' } },
      startPhase: 'DFPh',
    });
    const view = redactState(engine, state, 'ru');
    const vtt = shotOptions(engine.env(view), 't34', 'final').filter((o) => o.type === 'VTT');
    expect(vtt.length).toBeGreaterThan(0);
    expect(vtt.some((o) => o.available)).toBe(true);
  });
});

describe('Smoke options after other fire (SK4 6.2, ASLRB C8.5)', () => {
  it("once one vehicle's MGs fire, every friendly MA's Smoke entry stays listed but disabled, saying why; HE stays available", () => {
    const { engine, state } = makeEngine({
      pieces: [
        { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'yM8', tags: { vca: 0, ca: 0 } },
        { id: 'pz2', def: 'ge.pzivf2', side: 'ge', hex: 'yM9', tags: { vca: 0, ca: 0 } },
        { id: 'r', def: 'ru.447', side: 'ru', hex: 'yM6' },
      ],
      scenario: { ...RU_VS_GE, firstSide: 'ge' },
      extra,
      startPhase: 'PFPh',
      dice: [3, 4],
    });
    const smokeOf = (s: typeof state, id: string) => shotOptions(engine.env(s), id, 'prep').find((o) => o.ammo === 'SMOKE')!;
    expect(smokeOf(state, 'pz').available).toBe(true);
    expect(smokeOf(state, 'pz2').available).toBe(true);
    const s = act(engine, state, { type: 'fire', decl: { units: [], sw: ['pz.bmg', 'pz.cmg'], target: 'yM6' } }).state;
    for (const id of ['pz', 'pz2']) {
      expect(smokeOf(s, id)).toMatchObject({ available: false, hint: expect.stringMatching(/Smoke and WP are fired before any other fire this phase/) });
      expect(shotOptions(engine.env(s), id, 'prep').find((o) => o.type === 'ITT' && o.ammo === undefined)?.available).toBe(true);
    }
  });
});

describe('LATW fire options', () => {
  const baz = (pieces: PieceSpec[], terrain: Record<string, { terrain: string; buildingId?: string }> = {}) => {
    const { engine, state } = makeEngine({
      pieces: [{ id: 'u', def: 'ge.467', side: 'ge', hex: 'yK5' }, { id: 'z', def: 'ge.BAZ43', side: 'ge', heldBy: 'u' }, ...pieces],
      scenario: { ...RU_VS_GE, firstSide: 'ge' },
      extra,
      terrain,
      startPhase: 'PFPh',
    });
    return shotOptions(engine.env(state), 'z', 'prep');
  };

  it('a Bazooka may aim at an enemy vehicle in sight (SK4 4.4)', () => {
    expect(baz([{ id: 'sq', def: 'ru.458', side: 'ru', hex: 'yM5' }]).find((o) => o.type === 'VTT')?.hint).toMatch(/No enemy vehicle/);
    const opts = baz([t34()]);
    expect(opts.find((o) => o.type === 'VTT')).toMatchObject({ available: true, hint: expect.stringMatching(/HEAT TK 13/) });
  });

  it("each option reads out the counter's own To Hit Table by range (SK4 4.4)", () => {
    for (const o of baz([t34()])) expect(o.hint).toMatch(/^TH 11\/9\/8\/7\/4 at range 0–4; /);
  });

  it('from a building the vehicle shot also chooses +2 To Hit or the Backblast (SK4 4.4.3)', () => {
    const opts = baz([t34()], { yK5: { terrain: 'building-stone', buildingId: 'b1' } }).filter((o) => o.type === 'VTT');
    expect(opts.map((o) => o.backblast)).toEqual([false, true]);
  });

  it('from a building the shot at Infantry chooses +2 To Hit or the Backblast too; from a PTO hut there is no Backblast (SK4 8.2.1)', () => {
    expect(baz([], { yK5: { terrain: 'building-stone', buildingId: 'b1' } }).filter((o) => o.type === 'ITT').map((o) => o.backblast)).toEqual([false, true]);
    const hut = baz([t34()], { yK5: { terrain: 'hut', buildingId: 'h1' } });
    expect(hut.map((o) => [o.type, o.backblast])).toEqual([['ITT', undefined], ['VTT', undefined]]);
  });

  it('a PIAT has no Backblast: from a building it simply fires, at Infantry or at a vehicle (SK4 4.4.3)', () => {
    const { engine, state } = makeEngine({
      pieces: [{ id: 'u', def: 'br.L80', side: 'br', hex: 'yK5' }, { id: 'p', def: 'br.PIAT', side: 'br', heldBy: 'u' }, { ...t34(), side: 'ge', def: 'ge.pzivf2' }],
      scenario: { ...GE_VS_BR, firstSide: 'br' },
      extra,
      terrain: { yK5: { terrain: 'building-stone', buildingId: 'b1' } },
      startPhase: 'PFPh',
    });
    const opts = shotOptions(engine.env(state), 'p', 'prep');
    expect(opts.map((o) => [o.type, o.backblast])).toEqual([['ITT', undefined], ['VTT', undefined]]);
    expect(opts.every((o) => !/Backblast/.test(o.label))).toBe(true);
    // No X#: a PIAT's B10 malfunctions it (SK4 4.4.5).
    expect(opts.find((o) => o.type === 'ITT')!.hint).toMatch(/^TH 11\/9\/7\/5 at range 0–3; .*B10: malfunctions on an original TH DR ≥ 10$/);
  });
});

describe('Machine Gun fire options vs AFV (SK4 4.1)', () => {
  const mg = (pieces: PieceSpec[]) => {
    const { engine, state } = makeEngine({
      pieces: [{ id: 'u', def: 'ge.467', side: 'ge', hex: 'yK5' }, { id: 'm', def: 'ge.LMG', side: 'ge', heldBy: 'u' }, ...pieces],
      scenario: { ...RU_VS_GE, firstSide: 'ge' },
      extra,
      startPhase: 'PFPh',
    });
    return shotOptions(engine.env(state), 'm', 'prep');
  };

  it('a MG is offered as ordnance only on the Vehicle Target Type, AP, saying its limits', () => {
    const opts = mg([t34()]);
    expect(opts.map((o) => [o.type, o.ammo])).toEqual([['VTT', undefined]]);
    expect(opts[0]).toMatchObject({ available: true, hint: expect.stringMatching(/normal range \(8 hexes\) and without halved FP .*no Critical Hit/) });
    expect(mg([{ id: 'sq', def: 'ru.458', side: 'ru', hex: 'yM5' }])[0]?.hint).toMatch(/No enemy vehicle/);
  });
});

describe('a leader directing ordnance SW from the wheel (SK4 4.5, 4.4; ASLRB A7.531)', () => {
  const AM_VS_GE = {
    firstSide: 'am',
    sides: [
      { side: 'am', name: 'American', nationality: 'am', elr: 5 },
      { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
    ],
  } as never;

  it('a Light Mortar lists each shot again directed by the leader in its hex', () => {
    const { engine, state } = makeEngine({
      pieces: [
        { id: 'hs', def: 'am.336', side: 'am', hex: 'yK5' },
        { id: 'm', def: 'am.MTR', side: 'am', heldBy: 'hs' },
        { id: 'l', def: 'am.L91', side: 'am', hex: 'yK5' },
        { id: 'far', def: 'am.L80', side: 'am', hex: 'yK2' },
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'yK9' },
      ],
      scenario: AM_VS_GE,
      extra,
      startPhase: 'PFPh',
    });
    const env = engine.env(state);
    const opts = directedShotOptions(env, 'm', shotOptions(env, 'm', 'prep'));
    const he = opts.filter((o) => o.type === 'ATT' && o.ammo === undefined);
    expect(he.map((o) => o.director ?? null)).toEqual([null, 'l']);
    expect(he[1]).toMatchObject({ available: true, label: expect.stringMatching(/directed by 9-1/) });
    // A leader in another hex is never listed.
    expect(opts.some((o) => o.director === 'far')).toBe(false);
  });

  it('a PIAT does too; a broken leader is listed greyed, saying why', () => {
    const { engine, state } = makeEngine({
      pieces: [
        { id: 'u', def: 'br.458', side: 'br', hex: 'yK5' },
        { id: 'p', def: 'br.PIAT', side: 'br', heldBy: 'u' },
        { id: 'l', def: 'br.L81', side: 'br', hex: 'yK5' },
        { id: 'b', def: 'br.L80', side: 'br', hex: 'yK5', tags: { broken: true } },
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'yM5' },
      ],
      scenario: { ...GE_VS_BR, firstSide: 'br' },
      extra,
      startPhase: 'PFPh',
    });
    const env = engine.env(state);
    const itt = directedShotOptions(env, 'p', shotOptions(env, 'p', 'prep')).filter((o) => o.type === 'ITT');
    expect(itt.find((o) => o.director === 'l')).toMatchObject({ available: true, label: expect.stringMatching(/directed by 8-1/) });
    expect(itt.find((o) => o.director === 'b')).toMatchObject({ available: false, hint: expect.stringMatching(/Good Order/) });
  });

  it("a Gun gets no directed entries (a leader never modifies a Gun's To Hit DR)", () => {
    const { engine, state } = makeEngine({
      pieces: [t34(), { id: 'l', def: 'ru.L81', side: 'ru', hex: 'yM8' }, { id: 'sq', def: 'ge.467', side: 'ge', hex: 'yM5' }],
      scenario: { ...RU_VS_GE, firstSide: 'ru' },
      extra,
      startPhase: 'PFPh',
    });
    const env = engine.env(state);
    const base = shotOptions(env, 't34', 'prep');
    expect(directedShotOptions(env, 't34', base)).toEqual(base);
    expect(fireMenuHint(env, 't34')).toBe('Choose how the Gun fires, then pick the target');
  });

  it('a hero is no leader: his PSK gets no "directed by" entries of his (A15.2; Q&A to A7.531 & A15.24)', () => {
    const g = newGame(scenarioById('asl-testbed-hob')!, 'hero-psk');
    let s = g.state;
    for (const a of fixtureActions(g.engine, s, 'hob-hero-psk')) s = g.engine.submit(s, a).state;
    const env = g.engine.env(s);
    const hero = Object.values(s.pieces).find((p) => p.defId === 'ge.hero')!;
    const psk = Object.values(s.pieces).find((p) => p.loc.kind === 'held' && p.loc.by === hero.id)!;
    const base = shotOptions(env, psk.id, 'prep');
    expect(base.length).toBeGreaterThan(0);
    expect(directedShotOptions(env, psk.id, base)).toEqual(base);
    // Its "Fire PSK…" menu is worded for the SW, a Gun's for a Gun.
    expect(fireMenuHint(env, psk.id)).toBe('Choose how the PSK fires, then pick the target');
  });
});

describe('the ordnance WP option says who takes the NMC', () => {
  it('in full ASL every unit in the Location, friendly ones too, but a buttoned-up CT AFV (ASLRB A24.31)', () => {
    const g = newGame(ASL_TESTBED_SMOKE_SCENARIO, 'wp-hint');
    let s = g.state;
    for (const a of fixtureActions(g.engine, s, 'wp-ordnance')) s = g.engine.submit(s, a).state;
    const mtr = Object.values(s.pieces).find((p) => p.side === 'am' && p.defId === 'am.MTR81s')!.id;
    const wp = shotOptions(g.engine.env(s), mtr, 'prep').find((o) => o.ammo === 'WP')!;
    expect(wp.hint).toMatch(/every unit in the Location, friendly ones too, takes a NMC \(not a buttoned-up CT AFV\)/);
    expect(wp.hint).not.toMatch(/units hit take a NMC/);
  });
});
