import { it, expect } from 'vitest';
import {
  specialOptions,
  previewSpecial,
  queueExercise,
  newGame,
  FixtureBuilder,
  defaultHandoff,
} from '@asl/content';
import { planMovement, fireOptions, respond, provisional } from '../src/lib/movementQueue';
import { advanceJournal, initialJournal, project } from '../src/lib/correspondence';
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
  let after = advanceJournal(opened, defender, respond(game, opened, defender, selected));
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
    const pass = fireOptions({ engine, state: position }, defender).findIndex(
      (a) => a.type === 'defPass',
    );
    expect(pass).toBeGreaterThanOrEqual(0);
    review = advanceJournal(review, defender, respond(game, review, defender, pass));
  }
  expect(review.exchange?.prompt).toBeNull();
  expect(review.exchange?.responses.length).toBe(1);
});
