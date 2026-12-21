import { it, expect } from 'vitest';
import { queueExercise, newGame, FixtureBuilder, defaultHandoff } from '@asl/content';
import { planMovement, fireOptions, respond, provisional } from '../src/lib/movementQueue';
import { advanceJournal, initialJournal, project } from '../src/lib/correspondence';
import type { MatchDoc } from '@asl/platform';
it.each(['sk2', 'sk3', 'sk4'])('opens real %s defense and hands back voluntarily', (kit) => {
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
  const returned = advanceJournal(opened, defender, respond(game, opened, defender, pass, true));
  expect(returned.exchange?.prompt).toBeNull();
  expect(provisional(returned, 'am')).toEqual([]);
  expect(returned.exchange?.responses[0]?.remaining?.at(-1)?.id).toBe(groups.at(-1)?.id);
});
