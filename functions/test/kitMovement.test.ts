import { it, expect } from 'vitest';
import {
  specialOptions,
  SK_S30,
  previewSpecial,
  queueExercise,
  newGame,
  FixtureBuilder,
  defaultHandoff,
} from '@asl/content';
import { planMovement, fireOptions, respond, provisional } from '../src/lib/movementQueue';
import {
  advanceJournal,
  initialJournal,
  project,
  journalJson,
  parseJournal,
} from '../src/lib/correspondence';
import type { MatchDoc } from '@asl/platform';
it.each(['sk2', 'sk3', 'sk4'])('rejects %s handback on a plain pass', (kit) => {
  const { scenario, sample } = queueExercise(kit);
  const { engine, state } = newGame(scenario, 'pbem10');
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until('MPh');
  const game = { engine, state: f.state };
  const groups = sample(f.state).map((g) => ({ ...g, id: g.name, doubleTime: true }));
  expect(engine.ruleset.id).toBe('asl-' + kit);
  const plan = planMovement(game, 'am', groups, defaultHandoff);
  const defender = kit === 'sk4' ? 'ja' : 'ge';
  const match = {
    mode: 'online',
    model: 'views',
    competition: 'friendly',
    status: 'active',
    seats: { am: { uid: 'a' }, [defender]: { uid: 'b' } },
    actionCount: 0,
  } as unknown as MatchDoc;
  const j = initialJournal(
    match,
    { count: 0, runtime: 'test', actor: 'am', decisionId: 'initial' },
    engine.ruleset.id,
  );
  const sent = advanceJournal(j, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  const opened = advanceJournal(sent, defender, { kind: 'open' });
  expect(project(opened, 'b')).not.toHaveProperty('handoff');
  expect(project(opened, 'a')).toHaveProperty('handoff', defaultHandoff);
  const position = provisional(opened, defender).reduce(
    (s, a) => engine.submit(s, a).state,
    f.state,
  );
  const options = fireOptions({ engine, state: position }, defender);
  expect(options.map((a) => a.type)).toContain('defFire.ordnance');
  const special = kit === 'sk2' ? 'defFire.ordnance' : kit === 'sk3' ? 'defMotion' : 'conceal.drop';
  const selected = options.findIndex((a) => a.type === special);
  expect(selected).toBeGreaterThanOrEqual(0);
  const declaration = options[selected]!;
  const composed = respond(game, opened, defender, declaration);
  expect(composed).toEqual(respond(game, opened, defender, selected));
  let after = advanceJournal(opened, defender, composed);
  expect(provisional(after, 'am')).toEqual([]);
  const actual = provisional(after, defender).reduce((s, a) => engine.submit(s, a).state, f.state);
  expect(actual).toEqual(engine.submit(position, declaration).state);
  expect(provisional(after, defender).some((a) => a.type === special)).toBe(true);
  if (kit === 'sk4') {
    const next = provisional(after, defender).reduce((s, a) => engine.submit(s, a).state, f.state);
    const pass = fireOptions({ engine, state: next }, defender).findIndex(
      (a) => a.type === 'defPass',
    );
    after = advanceJournal(after, defender, respond(game, after, defender, pass));
    expect(after.exchange?.prompt).toBeNull();
    expect(after.exchange?.responses.at(-1)?.moverText).toContain('Hidden information');
  }
  const pass = options.findIndex((a) => a.type === 'defPass');
  expect(() => respond(game, opened, defender, pass, true)).toThrow();
  const passed = advanceJournal(opened, defender, respond(game, opened, defender, pass));
  expect(provisional(passed, 'am')).toEqual([]);
  expect(passed.exchange?.responses[0]?.remaining?.at(-1)?.id).toBe(groups.at(-1)?.id);
});

it.each(['sk3', 'sk4'])('validates an engine-generated %s special sequence', (kit) => {
  const { scenario } = queueExercise(kit);
  const { engine, state } = newGame(scenario, 'jungle', { los: 'pixel' });
  const side = kit === 'sk3' ? 'am' : 'ja';
  let s = state;
  for (let i = 0; i < 300 && !(s.attacker === side && s.phase === 'MPh'); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine
      .legalActions(s, d.owner)
      .filter((a) => a.type !== 'concede' && !engine.validate(s, a));
    const next = legal.find((a) =>
      d.kind === 'phase' ? a.type === 'endPhase' : /pass|arranged|keep|declared/i.test(a.type),
    );
    s = engine.submit(s, next ?? legal[0]!).state;
  }
  const game = { engine, state: s };
  const first = specialOptions(engine, s).find((o) =>
    kit === 'sk3'
      ? o.action.type === 'vmove.start'
      : o.action.type === 'banzai.declare' && o.action['target'] === 'oW8',
  )!;
  const unit = String(first.action['vehicle'] ?? first.action['leader']);
  const commands = [first.key];
  s = engine.submit(s, first.action).state;
  while (commands.length < 20 && engine.currentDecision(s)?.kind === 'phase') {
    const o = specialOptions(engine, s).find((o) =>
      ['banzai.step', 'banzai.window', 'banzai.end', 'move.step'].includes(o.action.type),
    );
    if (!o) break;
    commands.push(o.key);
    s = engine.submit(s, o.action).state;
  }
  const preview = previewSpecial(engine, game.state, commands);
  expect(preview.steps.map((step) => step.to)).toEqual(
    commands.map((k) => JSON.parse(k).to).filter(Boolean),
  );
  if (kit === 'sk3') {
    const step = preview.options.find((o) => o.action.type === 'move.step')!;
    expect(step).toBeDefined();
    const moving = previewSpecial(engine, game.state, [...commands, step.key]);
    expect(moving.steps).toEqual([
      { from: (game.state.pieces[unit]!.loc as { hex: string }).hex, to: step.action['to'] },
    ]);
  }
  const g = { id: 'special', from: 'start', units: [unit], path: [], doubleTime: false, commands };
  expect(() => planMovement(game, side, [{ ...g, commands: ['fake'] }])).toThrow();
  const plan = planMovement(game, side, [g]);
  expect(plan.schedule.frames[0]?.actions.map((a) => a.type)).toContain(first.action.type);
  const defender = kit === 'sk3' ? 'ge' : 'am';
  const match = {
    mode: 'online',
    model: 'views',
    competition: 'friendly',
    status: 'active',
    seats: { [side]: { uid: 'a' }, [defender]: { uid: 'b' } },
    actionCount: 0,
  } as unknown as MatchDoc;
  const j = initialJournal(
    match,
    { count: 0, runtime: 'test', actor: side, decisionId: 'base' },
    engine.ruleset.id,
  );
  const sent = advanceJournal(j, side, {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let review = advanceJournal(sent, defender, { kind: 'open' });
  for (let i = 0; i < 20 && review.exchange?.prompt; i++) {
    const position = provisional(review, defender).reduce(
      (s, a) => engine.submit(s, a).state,
      game.state,
    );
    const pass = fireOptions({ engine, state: position }, defender).find(
      (a) => a.type === 'defPass',
    )!;
    expect(pass).toBeDefined();
    review = advanceJournal(review, defender, respond(game, review, defender, { type: 'defPass' }));
    expect(provisional(review, side)).toEqual([]);
  }
  expect(review.exchange?.prompt).toBeNull();
  expect(review.exchange?.responses.length).toBe(1);
  const revealed = advanceJournal(review, side, { kind: 'reveal' });
  expect(provisional(revealed, side)).toEqual(provisional(review, defender));
  const replayed = provisional(revealed, side).reduce(
    (s, a) => engine.submit(s, a).state,
    game.state,
  );
  while (engine.currentDecision(s)?.kind === 'firstFire') {
    const pass = engine.legalActions(s, defender).find((a) => a.type === 'defPass')!;
    s = engine.submit(s, pass).state;
  }
  expect(replayed).toEqual(s);
});

it('plans vehicle Delay, start, VCA change and stop, then returns after Bounding First Fire', () => {
  const { scenario } = queueExercise('sk3');
  const { engine, state } = newGame(scenario, 'pbem10');
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until('MPh');
  const orders: string[] = [];
  const preview = () => previewSpecial(engine, f.state, orders);
  const append = (type: string) => {
    const action = engine.legalActions(preview().state, 'am', [type]).find((a) => a.type === type)!;
    expect(action, type).toBeDefined();
    const { side, decisionId, ...fields } = action;
    orders.push(JSON.stringify(type === 'vmove.delay' ? { ...fields, mp: 2 } : fields));
    expect(preview().invalid, type).toBeFalsy();
    return action;
  };
  const vehicle = String(append('vmove.begin').vehicle);
  append('vmove.delay');
  append('vmove.start');
  append('vmove.turn');
  append('vmove.stop');
  const before = preview().state;
  append('vmove.bff');
  expect(preview().terminal).toBe(true);
  expect(preview().state).toEqual(before);
  const game = { engine, state: f.state };
  const group = {
    id: 'tank',
    units: [vehicle],
    path: [],
    doubleTime: false,
    from: 'start',
    commands: orders,
  };
  const plan = planMovement(game, 'am', [group]);
  const match = {
    mode: 'online',
    model: 'views',
    competition: 'friendly',
    status: 'active',
    seats: { am: { uid: 'a' }, ge: { uid: 'b' } },
    actionCount: 0,
  } as unknown as MatchDoc;
  const j = initialJournal(
    match,
    { count: 0, runtime: 'test', actor: 'am', decisionId: 'initial' },
    engine.ruleset.id,
  );
  const sent = advanceJournal(j, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  let review = advanceJournal(sent, 'ge', { kind: 'open' });
  for (let i = 0; i < 12 && review.exchange?.prompt; i++)
    review = advanceJournal(review, 'ge', respond(game, review, 'ge', { type: 'defPass' }));
  expect(review.exchange?.prompt).toBeNull();
  expect(provisional(review, 'ge').at(-1)?.type).toBe('vmove.bff');
  expect(review.actor).toBe('am');
});

function armorReview(seed = 'pbem10', handoff = defaultHandoff) {
  const { scenario } = queueExercise('sk3');
  const { engine, state } = newGame(scenario, seed);
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until('MPh');
  const game = { engine, state: f.state };
  const groups = engine
    .legalActions(f.state, 'am', ['vmove.begin'])
    .filter((a) => a.type === 'vmove.begin')
    .map((a) => {
      const vehicle = String(a.vehicle);
      const loc = f.state.pieces[vehicle]!.loc;
      return {
        id: vehicle,
        units: [vehicle],
        from: loc.kind === 'hex' ? loc.hex : '',
        path: [],
        doubleTime: false,
        commands: [
          JSON.stringify({ type: 'vmove.begin', vehicle }),
          ...(Array(10).fill('{"type":"vmove.delay","mp":1}') as string[]),
          '{"type":"vmove.end"}',
        ],
      };
    });
  const plan = planMovement(game, 'am', groups, handoff);
  const match = {
    mode: 'online',
    model: 'views',
    competition: 'friendly',
    status: 'active',
    seats: { am: { uid: 'a' }, ge: { uid: 'b' } },
    actionCount: 0,
  } as unknown as MatchDoc;
  const j = initialJournal(
    match,
    { count: 0, runtime: 'test', actor: 'am', decisionId: 'initial' },
    engine.ruleset.id,
  );
  const sent = advanceJournal(j, 'am', {
    kind: 'submit',
    ...plan,
    prompt: plan.schedule.frames[0]!.hex,
  });
  return { groups, game, opened: advanceJournal(sent, 'ge', { kind: 'open' }) };
}

it.each(['destruction6', 'immob8'])(
  'returns four private groups after the Sherman stops moving (%s)',
  (seed) => {
    const { game, groups, opened } = armorReview(seed, {
      ...defaultHandoff,
      fire: seed === 'immob8',
    });
    const shot = {
      type: 'defFire.ordnance',
      shot: { weapon: 'ge.2.0.ge.stgiiig.1', target: 'yL1', targetType: 'VTT' },
    };
    let review = advanceJournal(opened, 'ge', respond(game, opened, 'ge', shot));
    if (review.exchange?.prompt)
      review = advanceJournal(review, 'ge', respond(game, review, 'ge', { type: 'defPass' }));
    const recorded = provisional(review, 'ge').reduce(
      (s, a) => game.engine.submit(s, a).state,
      game.state,
    );
    const target = recorded.pieces[groups[0]!.id]!;
    if (seed === 'immob8') {
      expect(target.tags.immob).toBe(true);
      expect(target.tags.wreck).toBeFalsy();
    } else expect(target.tags.wreck || target.loc.kind === 'eliminated').toBe(true);
    const remaining = review.exchange?.responses.at(-1)?.remaining;
    expect(remaining).toEqual(groups.slice(1));
    expect(review.actor).toBe('am');
    const revealed = advanceJournal(review, 'am', { kind: 'reveal' });
    expect(project(revealed, 'a')).toMatchObject({ groups: remaining });
    expect(project(revealed, 'b')).not.toHaveProperty('groups');
    const restored = parseJournal(journalJson(revealed));
    const draft = advanceJournal(restored, 'am', {
      kind: 'commit',
      actor: 'am',
      decisionId: 'after-fire',
      count: provisional(restored, 'am').length,
    });
    expect(draft.exchange).toBeNull();
    expect(draft.returned?.groups).toEqual(groups.slice(1));
    expect(project(draft, 'b')).not.toHaveProperty('groups');
    const resumed = planMovement({ ...game, state: recorded }, 'am', draft.returned?.groups);
    expect(resumed.schedule.frames[0]?.hex).toBe(groups[1]!.from);
  },
);
it('advances multiple vehicle groups across the action write limit', () => {
  const { game, groups, opened } = armorReview();
  let review = opened;
  for (let i = 0; i < 100 && review.exchange?.prompt; i++)
    review = advanceJournal(review, 'ge', respond(game, review, 'ge', { type: 'defPass' }));
  expect(review.exchange?.responses).toHaveLength(55);
  expect(parseJournal(journalJson(review))).toEqual(review);
  expect(journalJson(review).length).toBeLessThan(JSON.stringify(review).length);
  expect(provisional(review, 'ge').length).toBeGreaterThan(80);
  expect(review.exchange?.responses.at(-1)?.remaining).toEqual([]);
}, 30000);

it('validates S30 offboard origins and plays the crew change before entry', () => {
  const { engine, state } = newGame(SK_S30, 'pbem10');
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until('MPh');
  const game = { engine, state: f.state };
  const units = engine.legalActions(f.state, 'am', ['move.start'])[0]!.units as string[];
  const vehicle = String(engine.legalActions(f.state, 'am', ['vmove.ce'])[0]!.vehicle);
  const squad = { id: 'squad', from: 'vI7', units, path: ['vI6'], doubleTime: false };
  expect(() => planMovement(game, 'am', [{ ...squad, from: 'vI6' }])).toThrow();
  const infantry = planMovement(game, 'am', [squad]);
  expect(infantry.schedule.tail).toContainEqual(
    expect.objectContaining({ type: 'move.step', to: 'vI6' }),
  );
  const commands = [
    { type: 'vmove.ce', vehicle, ce: true },
    { type: 'vmove.start', vehicle },
    { type: 'move.step', to: 'vI6' },
  ].map((a) => JSON.stringify(a));
  const tank = { ...squad, id: 'tank', units: [vehicle], commands, path: [] };
  const plan = planMovement(game, 'am', [tank]);
  const entry = plan.schedule.tail;
  expect(entry.map((a) => a.type)).toEqual(['vmove.ce', 'vmove.start', 'move.step']);
  const after = entry.reduce((s, a) => engine.submit(s, a).state, f.state);
  expect(after.pieces[vehicle]!.tags.ce).toBe(true);
  expect(after.pieces[vehicle]!.loc).toMatchObject({ kind: 'hex', hex: 'vI6' });
});
