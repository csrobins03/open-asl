import { setupPreview } from '../src/game/setupPreview';
import { setupHip } from '../src/game/gunHip';
import { it, expect } from 'vitest';
import {
  scenarioById,
  SK_S30,
  DEMO_PACIFIC_SCENARIO,
  DEMO_VEHICLES_SCENARIO,
  DEMO_SCENARIO,
  ASL_TESTBED_SCENARIO,
  ASL_TESTBED_DEMOLITION_SCENARIO,
  ASL_TESTBED_CONCEALMENT_SCENARIO,
  newGame,
} from '@asl/content';
import {
  defaultPlacement,
  defaultSwAssignment,
  piecesToPlace,
  swHeldBy,
  fortifiableLocations,
  defaultFortPlacement,
  fortPlaceIllegal,
  setDcPool,
  FORTIFY_DECISION,
  type ScenarioDef,
} from '@asl/rules';
import { openSetup, retireSetup, setupKey } from '../src/game/setupRecovery';
import type { SetupChoices } from '../src/game/setupChoices';

function exercise(scenario: ScenarioDef, kind = 'setup') {
  const { engine, state } = newGame(scenario, 'draft');
  let s = state;
  for (let i = 0; i < 6 && engine.currentDecision(s)?.kind !== kind; i++) {
    const decision = engine.currentDecision(s)!;
    s = engine.submit(s, engine.legalActions(s, decision.owner)[0]!).state;
  }
  const d = engine.currentDecision(s)!;
  expect(d.kind).toBe(kind);
  const env = engine.env(s);
  const units = kind === FORTIFY_DECISION ? [] : piecesToPlace(env, d);
  const weapons = units.flatMap((u) => swHeldBy(s, u.id));
  const key = setupKey('user', 'game', d.owner);
  let value: string | null = null;
  const store = {
    getItem: () => value,
    setItem: (_: string, v: string) => {
      value = v;
    },
    removeItem: () => {
      value = null;
    },
  };
  const open = (next = s) => openSetup(key, engine.env(next), d, units, weapons, store, engine);
  function check(choices: SetupChoices, place = true) {
    if (choices.forts)
      expect(fortPlaceIllegal(env, d.owner, choices.forts, choices.belts)).toBeNull();
    const swAssign = place ? defaultSwAssignment(env, units, {}) : {};
    const pending = place ? defaultPlacement(env, d.owner, units, {}, swAssign)! : {};
    expect(pending).toBeTruthy();
    const draft = { pending, swAssign, hidden: [], choices };
    expect(open().save(draft)).toBe('saved');
    expect(open().draft).toEqual(draft);
    return draft;
  }
  return { s, d, env, units, weapons, key, store, open, engine, check };
}
it('SK2 restores crew assignments, open guns and covered arcs', () => {
  const { weapons, check } = exercise(scenarioById('demo-gun-line')!);
  const gun = weapons[0]!.id;
  check({ ca: { [gun]: 2 }, openGuns: [gun] });
});
it('SK3 restores turret facing separately from hull facing, CE and dug-in choices', () => {
  const { units, check } = exercise({
    ...DEMO_VEHICLES_SCENARIO,
    forces: DEMO_VEHICLES_SCENARIO.forces.map((f, i) =>
      i === 0 ? { ...f, setup: { kind: 'area', hexes: ['yS4', 'yS6'], description: 'test' } } : f,
    ),
  });
  const [a, b] = units;
  check({ ca: { [a!.id]: 2, [b!.id]: 3 }, tca: { [a!.id]: 4 }, ce: [a!.id], dugIn: [b!.id] });
});
it('SK4 restores concealed and hidden counters', () => {
  const { units, check, open } = exercise(DEMO_PACIFIC_SCENARIO);
  const draft = check({ concealed: [units[0]!.id] });
  draft.hidden = [units[1]!.id];
  open().save(draft);
  expect(open().draft).toEqual(draft);
});
it('restores an offboard entry formation', () => {
  const { check } = exercise(
    {
      ...DEMO_SCENARIO,
      forces: DEMO_SCENARIO.forces.map((f) =>
        f.setup.kind === 'enter' ? { ...f, setup: { ...f.setup, turn: 1 } } : f,
      ),
    },
    'offboardSetup',
  );
  check({});
});
it('restores a partial secret designation before any units are placed', () => {
  const { env, d, check } = exercise(ASL_TESTBED_SCENARIO, FORTIFY_DECISION);
  const picks = fortifiableLocations(env, d.owner).slice(0, 2);
  expect(picks).toHaveLength(2);
  check({ fortPicks: picks }, false);
});
it('keeps personnel across the intermediate fort.place action and drops recorded forts', () => {
  const { s, d, env, units, engine, key, store, open, check } = exercise(ASL_TESTBED_SCENARIO);
  const forts = defaultFortPlacement(env, d.owner);
  expect(forts.length).toBeGreaterThan(0);
  const draft = check({ forts, beneath: [units[0]!.id], commissars: [] });
  const next = engine.submit(s, {
    type: 'fort.place',
    side: d.owner,
    decisionId: d.id,
    counters: forts,
  }).state;
  expect(engine.currentDecision(next)?.id).toBe(d.id);
  retireSetup(key, next.seq, store, next.decisions);
  expect(open(next).draft?.pending).toEqual(draft.pending);
  expect(open(next).draft?.choices?.forts).toBeUndefined();
});
it('recovers an unfinished Set DC before selecting a detonator', () => {
  const { env, d, check } = exercise(ASL_TESTBED_DEMOLITION_SCENARIO);
  check({ charges: [{ dc: setDcPool(env, d.owner)[0]!.id, loc: 'uO6', detonator: '' }] }, false);
});
it('keeps dummy size, claim and facing before any real counters are placed', () => {
  const { check } = exercise(ASL_TESTBED_CONCEALMENT_SCENARIO);
  check(
    {
      dummies: { uO6: 2 },
      dummies58: { uL1: { claim: 'gun', ca: 3, n: 2 } },
      big: ['uM3'],
      bigCa: { uM3: 1 },
    },
    false,
  );
});

it('recovers a Known mine belt before unit placement', () => {
  const { check } = exercise(ASL_TESTBED_SCENARIO);
  check(
    {
      belts: [{ id: 'belt1', from: 'uL4', to: 'uL5', grain: 'hex' }],
      forts: [
        { kind: 'mines', hex: 'uL4', hidden: false, mines: { ap: 6, known: true }, belt: 'belt1' },
        {
          kind: 'mines',
          hex: 'uL5',
          hidden: false,
          mines: { known: true, dummy: true },
          belt: 'belt1',
        },
      ],
    },
    false,
  );
});

it('keeps the remaining assignments after a Set DC leaves the tray', () => {
  const { s, d, env, units, engine, open, check } = exercise(ASL_TESTBED_DEMOLITION_SCENARIO);
  const dc = setDcPool(env, d.owner)[0]!.id;
  const placements = [
    { dc, loc: 'uO6', detonator: units.find((u) => u.defId === 'ru.447')!.id, hidden: true },
  ];
  const draft = check({ charges: placements });
  expect(draft.swAssign[dc]).toBeTruthy();
  const next = engine.submit(s, {
    type: 'dcSet.place',
    decisionId: d.id,
    side: d.owner,
    placements,
  }).state;
  const restored = open(next).draft;
  expect(restored?.pending).toEqual(draft.pending);
  expect(restored?.swAssign[dc]).toBeUndefined();
  expect(restored?.choices?.charges).toBeUndefined();
});

it('refuses corrupt facing data', () => {
  const { open, weapons } = exercise(scenarioById('demo-gun-line')!);
  open().save({ pending: {}, swAssign: {}, hidden: [], choices: { ca: { [weapons[0]!.id]: 6 } } });
  expect(open().draft).toBeNull();
});

it('S30 restores HIP guns and crews privately and shares only public weapons', () => {
  const { weapons, env, check, open } = exercise(SK_S30);
  const guns = weapons.filter((w) => w.defId === 'ge.AT75L').map((w) => w.id);
  check({ ca: { [guns[0]!]: 2 } });
  const { pending, swAssign } = open().draft!;
  const hexes = Object.fromEntries(guns.map((id) => [id, pending[swAssign[id]!]!]));
  const hip = setupHip(env, guns, hexes, new Set());
  expect(hip.size).toBeGreaterThan(0);
  const [privateWeapon, publicWeapon] = weapons
    .filter((w) => !guns.includes(w.id))
    .map((w) => w.id);
  const concealed = swAssign[privateWeapon!]!;
  const shared = setupPreview(pending, swAssign, hip, [concealed]);
  for (const id of [...hip, privateWeapon!]) {
    expect(shared[id]).toBeUndefined();
    expect(shared[swAssign[id]!]).toBeUndefined();
  }
  expect(shared[publicWeapon!]).toBeTruthy();
  expect(shared[publicWeapon!]).toEqual(pending[swAssign[publicWeapon!]!]);
  expect(open().draft?.choices?.ca).toEqual({ [guns[0]!]: 2 });
});
