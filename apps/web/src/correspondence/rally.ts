import { DEMO_SCENARIO, staticsFor } from '@asl/content';
import { Engine, buildRuleset, type Action, type GameState, type RuleModule } from '@asl/engine';
import {
  askPhaseOwner,
  defOf,
  isWeaponDef,
  piecesModule,
  sk1CoreModules,
  turnModule,
} from '@asl/rules';

// Only this local game alternates players within §3.1. endPhase already hands the
// attacker’s decision to the defender. Return without firing the phase cleanup hooks.
const returnToAttacker: RuleModule = {
  id: 'demo.rally',
  requires: ['sk1.rally'],
  install(r) {
    r.action<Action>({
      type: 'demo.nextRallyStep',
      decisionKinds: ['phase'],
      validate: (env, a) =>
        env.state.phase === 'RPh' && a.side !== env.state.attacker
          ? null
          : 'Not a defender Rally step',
      resolve(ctx) {
        ctx.popDecision();
        askPhaseOwner(ctx, ctx.state.attacker, { side: ctx.state.attacker });
      },
    });
  },
};

export const examples = {
  mixed: 'Both sides · weapons and rallies',
  transfer: 'P5 · transfer only',
  leader: 'J8 · broken leader and squad',
  dm: 'L8 · voluntary DM',
  entry: 'Reinforcements · south edge',
  empty: 'No decisions',
};
export type Example = keyof typeof examples;
const entry = { title: 'Reinforcements', types: ['setup.offboard'] };
export const orderLabels: Record<string, string> = {
  Recovery: 'Decline recovery',
  Repair: 'Decline repairs',
  Transfer: 'Decline transfers',
  'DM removal': 'Keep optional DM',
};
export const steps = [
  { title: 'Recovery', types: ['rally.recover'] },
  { title: 'Repair', types: ['rally.repair'] },
  { title: 'Transfer', types: ['rally.transfer'] },
  { title: 'Self-rally', types: ['rally.selfRally'] },
  { title: 'Unit rallies', types: ['rally.rally', 'rally.rallyAll'] },
  { title: 'DM removal', types: ['rally.dmRemove', 'rally.dmKeep'] },
];
const rules = buildRuleset('demo-rally', [
  piecesModule,
  turnModule,
  ...sk1CoreModules,
  returnToAttacker,
]);
export const sides = ['am', 'ge'] as const;
export const names = { am: 'American', ge: 'German' };
type Side = (typeof sides)[number];
export type Orders = Record<Side, string[]>;
export interface Turn {
  engine: Engine;
  state: GameState;
  index: number;
  acted: boolean;
  actions: Action[];
  log: string[];
  last: Side;
  handoffs: number;
  orders: Orders;
}
export function opening(example: Example, seed = 'rally-1'): Turn {
  // Fixed infantry exercise. Keep the Crossroads map and counters, with only
  // the weapons used by the exercise. No scenario-specific interrupts.
  const mixed = example === 'mixed';
  const scenario = {
    ...DEMO_SCENARIO,
    forces: DEMO_SCENARIO.forces
      .filter((f) => f.setup.kind === 'hexes' || example === 'entry')
      .map((f) => ({
        ...f,
        setup: f.setup.kind === 'enter' ? { ...f.setup, turn: 1 } : f.setup,
        units: f.units.map((u) => ({
          ...u,
          withSw: u.withSw?.filter(
            (sw) =>
              (mixed && ['am.LMG', 'am.MMG', 'ge.HMG'].includes(sw)) ||
              ((mixed || example === 'transfer') && sw === 'ge.LMG'),
          ),
        })),
      })),
  };
  const engine = new Engine(rules, staticsFor(scenario));
  const { state } = engine.createGame({
    scenarioId: scenario.id,
    sides: [...sides],
    attacker: 'am',
    seed,
  });
  const pieces = structuredClone(state.pieces);
  for (const p of Object.values(pieces)) {
    if ((mixed || example === 'leader') && p.loc.kind === 'hex' && p.loc.hex === 'yJ8')
      p.tags['broken'] = true;
    if ((mixed || example === 'dm') && p.loc.kind === 'hex' && p.loc.hex === 'yL9') {
      p.loc = { kind: 'hex', hex: 'yL8' };
      p.tags['broken'] = true;
      p.tags['dm'] = true;
    }
    if (mixed) {
      if (p.defId === 'am.LMG' && p.loc.kind === 'held') {
        const holder = state.pieces[p.loc.by]!;
        if (holder.loc.kind === 'hex' && holder.loc.hex === 'yK8')
          p.loc = { kind: 'hex', hex: 'yK8' };
      }
      if (p.defId === 'ge.HMG') p.loc = { kind: 'hex', hex: 'yP6' };
      if (p.defId === 'am.MMG' || p.defId === 'ge.LMG') p.tags['malf'] = true;
      if (p.defId === 'ge.L81' || (p.loc.kind === 'hex' && p.loc.hex === 'yP1'))
        p.tags['broken'] = true;
    }
  }
  return {
    engine,
    state: { ...state, pieces },
    acted: false,
    index: example === 'entry' ? -1 : 0,
    actions: [],
    log: [],
    last: 'am',
    handoffs: 0,
    orders: { am: [], ge: [] },
  };
}

export function unitLabel(state: GameState, id: string) {
  const p = state.pieces[id]!;
  const loc = p.loc.kind === 'held' ? state.pieces[p.loc.by]!.loc : p.loc;
  const code = p.defId.split('.')[1]!;
  const label =
    code === 'L81'
      ? '8-1'
      : code === 'L91'
        ? '9-1'
        : /^\d{3}$/.test(code)
          ? code.split('').join('-')
          : code;
  return label + ' · ' + (loc.kind === 'hex' ? loc.hex.slice(1) : 'offboard');
}

export function describe(state: GameState, a: Action) {
  const label = (key: string) => unitLabel(state, String(a[key]));
  switch (a.type) {
    case 'setup.offboard':
      return Object.entries(a['placements'] as Record<string, string>)
        .map(([id, h]) => unitLabel(state, id).split(' · ')[0] + ' → ' + h.slice(1))
        .join(', ');
    case 'rally.recover':
      return 'Recover ' + label('sw') + ' with ' + label('unit');
    case 'rally.repair':
      return 'Repair ' + label('sw') + ' held by ' + label('unit');
    case 'rally.transfer':
      return 'Pass ' + label('sw') + ' to ' + label('to');
    case 'rally.selfRally':
      return 'Self-rally ' + label('unit');
    case 'rally.rally':
      return label('leader') + ' rallies ' + label('unit');
    case 'rally.rallyAll':
      return label('leader') + ' rallies all';
    case 'rally.dmRemove':
      return 'Remove DM at phase end · ' + label('unit');
    case 'rally.dmKeep':
      return 'Keep DM · ' + label('unit');
    default:
      throw Error('Unknown Rally action');
  }
}

// Never interpret an empty generated list as proof that no player choice exists.
// The fixture has no guns, hidden units, SSR, or other optional actions.
export function options({ engine, state, index }: Turn): Action[] {
  const d = engine.currentDecision(state);
  if (index === -1) {
    if (d?.kind !== 'offboardSetup' || d.owner !== 'am')
      throw Error('Expected reinforcement placement');
    const defaults = engine.legalActions(state, d.owner, ['setup.offboard']);
    if (!defaults.length) throw Error('No preset placement available');
    const placements = defaults[0]!['placements'] as Record<string, string>;
    const hexes = Object.values(placements).reverse();
    const swap = {
      ...defaults[0]!,
      placements: Object.fromEntries(Object.keys(placements).map((id, i) => [id, hexes[i]])),
    };
    return engine.validate(state, swap) ? defaults : [...defaults, swap];
  }
  if (state.phase !== 'RPh' || d?.kind !== 'phase' || d.owner !== sides[index % 2])
    throw Error('Unexpected decision. Stop Rally review.');
  const types = steps[Math.floor(index / 2)]!.types;
  const choices = engine.legalActions(state, d.owner, types);
  const add = (type: string, fields: Record<string, string>) => {
    const a = { type, side: d.owner, decisionId: d.id, ...fields };
    if (!engine.validate(state, a)) choices.push(a);
  };
  const all = Object.values(state.pieces);
  const personnel = all.filter(
    (p) => p.side === d.owner && p.loc.kind === 'hex' && !isWeaponDef(defOf(engine, p)),
  );
  for (const u of personnel) {
    if (types.includes('rally.dmKeep')) add('rally.dmKeep', { unit: u.id });
    for (const s of all) {
      if (!isWeaponDef(defOf(engine, s))) continue;
      if (types.includes('rally.recover') && s.loc.kind === 'hex')
        add('rally.recover', { unit: u.id, sw: s.id });
      if (s.loc.kind !== 'held') continue;
      if (types.includes('rally.repair') && u.id === s.loc.by)
        add('rally.repair', { unit: u.id, sw: s.id });
      if (types.includes('rally.transfer') && u.id !== s.loc.by)
        add('rally.transfer', { sw: s.id, to: u.id });
    }
  }
  return choices;
}

export const finished = (t: Turn) => t.index === steps.length * 2;
export const actor = (t: Turn) => (t.index < 0 ? 'am' : sides[t.index % 2]!);
export const step = (t: Turn) => (t.index < 0 ? entry : steps[Math.floor(t.index / 2)]!);
export function hasOrder(t: Turn) {
  return (
    !finished(t) &&
    !t.acted &&
    !!orderLabels[step(t).title] &&
    t.orders[actor(t)].includes(step(t).title)
  );
}
export function take(
  t: Turn,
  choice: Action | 'Done' | 'Standing pass' | 'Empty',
  unattended = false,
) {
  const side = actor(t);
  const actions = options(t);
  const order = hasOrder(t);
  if (t.index === -1 && typeof choice === 'string') throw Error('Placement required');
  if (choice === 'Empty' && actions.length) throw Error('A choice remains');
  if (choice === 'Standing pass' && (!order || !actions.length)) throw Error('No pending order');
  const finish = typeof choice === 'string';
  const lastStep = t.index === steps.length * 2 - 1;
  const action = finish
    ? {
        type: side === 'ge' && !lastStep ? 'demo.nextRallyStep' : 'endPhase',
        side,
        decisionId: t.engine.currentDecision(t.state)!.id,
      }
    : choice;
  if (!finish && !actions.some((a) => JSON.stringify(a) === JSON.stringify(action)))
    throw Error('Stale or out-of-step action');
  const { state, events } = t.engine.submit(t.state, action);
  const manual = choice !== 'Empty' && !(choice === 'Standing pass' && unattended);
  const last = manual ? side : t.last;
  const handoffs =
    t.handoffs + Number(last !== t.last) + Number(finish && lastStep && last === 'ge');
  const result = events.flatMap((e) => {
    if (e.type === 'dice.rolled') return [(e.payload as { dice: number[] }).dice.join('+')];
    if (e.type === 'sk1.check') return [(e.payload as { outcome: string }).outcome];
    return [];
  });
  if (!finish && action.type === 'rally.repair') {
    const sw = state.pieces[String(action['sw'])]!;
    result.push(
      sw.loc.kind === 'eliminated' ? 'Lost' : sw.tags['malf'] ? 'Still malfunctioning' : 'Repaired',
    );
  }
  if (!finish && action.type === 'rally.recover')
    result.push(state.pieces[String(action['sw'])]!.loc.kind === 'held' ? 'Recovered' : 'Failed');
  const line = [
    names[side],
    step(t).title,
    finish ? choice : describe(t.state, action),
    ...result,
  ].join(' · ');
  return {
    ...t,
    state,
    index: t.index + Number(finish || t.index === -1),
    actions: [...t.actions, action],
    // Exhausting the options after an action is not a skipped opportunity.
    log: t.acted && choice === 'Empty' ? t.log : [...t.log, line],
    acted: !finish && t.index >= 0,
    last,
    handoffs,
  };
}

export function skipEmpty(t: Turn) {
  while (!finished(t) && !options(t).length) t = take(t, 'Empty');
  return t;
}

// Authorizing uninterrupted playback is optional. In review mode the order
// remains editable until the player continues, before the next board is built.
export function advance(t: Turn, unattended = false) {
  t = skipEmpty(t);
  while (unattended && hasOrder(t)) {
    t = skipEmpty(take(t, 'Standing pass', true));
  }
  return t;
}

export function passTrace(start: Turn) {
  let t = advance(start, true);
  while (!finished(t)) t = advance(take(t, t.index === -1 ? options(t)[0]! : 'Done'), true);
  return t;
}
