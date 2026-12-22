import {
  replaceBoardMove,
  appendOrder,
  reviewLog,
  planningSession,
  type Group,
} from '../src/correspondence/planningSession';
import { queueOverlay, reviewOverlay } from '../src/correspondence/paths';
import { crossroads } from '../src/correspondence/exchange';
import {
  logLabel,
  pathLabel,
  pathArrows,
  plannedBoard,
  stepLabel,
} from '../src/correspondence/paths';
import { expect, it } from 'vitest';
import { FixtureBuilder, newGame, queueExercise } from '@asl/content';
import { previewPaths, projectMovement } from '@asl/content';

it('keeps one copy of each revealed event across refresh and acceptance', () => {
  const events = [1, 2, 3, 4].map((seq) => ({ seq, type: 'dice.rolled', payload: {} }));
  const history = events.slice(0, 2);
  const steps = [{ events: events.slice(2, 3) }];
  expect(reviewLog(2, events)).toEqual(history);
  expect(reviewLog(3, history, steps)).toEqual(events.slice(0, 3));
  expect(reviewLog(3, events, steps)).toEqual(events.slice(0, 3));
  expect(reviewLog(4, events, [...steps, { events: events.slice(3) }])).toEqual(events);
});

it.each(['sk1', 'sk2', 'sk3', 'sk4'])(
  'estimates %s MF and flags impossible steps without moving counters',
  (kit) => {
    const { scenario, sample } = queueExercise(kit);
    const { engine, state } = newGame(scenario, 'pbem10');
    const f = new FixtureBuilder(engine, state);
    while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
    f.until('MPh');
    const g = {
      ...(sample(f.state)[0] ?? {
        from: 'yK8',
        units: Object.values(f.state.pieces)
          .filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yK8')
          .map((p) => p.id),
        path: ['yL8'],
      }),
      doubleTime: true,
    };
    const original = JSON.stringify(f.state);
    expect(previewPaths(engine, f.state, [g])[0]).toContain(' MF');
    expect(previewPaths(engine, f.state, [{ ...g, path: [g.from] }])[0]).not.toContain(' MF');
    expect(JSON.stringify(f.state)).toBe(original);
  },
);

it('lists every hex and draws only the links within each queued route', () => {
  const leader = { from: 'yJ8', path: ['yK8', 'yL7', 'yM7', 'yN6', 'yN7'] };
  expect(pathLabel(leader)).toBe('J8 → K8 → L7 → M7 → N6 → N7');
  const steps = pathArrows([leader, { from: 'yK8', path: ['yL8'] }]);
  expect(steps).toHaveLength(6);
  expect(steps[2]).toMatchObject({ from: 'yL7', to: 'yM7' });
  expect(stepLabel(steps)).toBe('J8 → K8 → L7 → M7 → N6 → N7 · K8 → L8');
});

it('shows a single MF total for J8 to N7 and board labels in the log', () => {
  const { engine, state, routes } = crossroads();
  expect(previewPaths(engine, state, [{ ...routes[2]!, doubleTime: true }])).toEqual([
    '8 MF spent',
  ]);
  expect(logLabel('yK8 · CX at yJ8')).toBe('K8 · CX at J8');
  expect(logLabel('Fire attack on yN7')).toBe('Fire attack on N7');
});

it('projects only through the group being edited, even after reordering', () => {
  const { state, routes } = crossroads();
  const locations = (order: typeof routes, index?: number) => {
    const board = plannedBoard(state, order, index);
    return routes.flatMap((r) => r.units.map((id) => board.pieces[id]!.loc));
  };
  const hexes = (...ids: string[]) => ids.map((hex) => ({ hex }));
  expect(locations(routes, 0)).toMatchObject(hexes('yN6', 'yL9', 'yJ8', 'yJ8'));
  expect(locations(routes, 1)).toMatchObject(hexes('yN6', 'yO8', 'yJ8', 'yJ8'));
  expect(locations([...routes].reverse(), 0)).toMatchObject(hexes('yK8', 'yL9', 'yN7', 'yN7'));
  expect(locations(routes)).toMatchObject(hexes('yN6', 'yO8', 'yN7', 'yN7'));
});

it('projects the whole stack and updates only its planned location after an edit', () => {
  const { state, routes } = crossroads();
  const [a, b, c] = routes;
  const preview = plannedBoard(state, routes);
  const trimmed = { ...c!, path: c!.path.slice(0, 3) };
  const changed = plannedBoard(state, [a!, b!, trimmed]);
  const cleared = plannedBoard(state, [a!, b!, { ...trimmed, path: [] }]);
  expect(c!.units).toHaveLength(2);
  for (const id of c!.units) {
    expect(preview.pieces[id]!.loc).toMatchObject({ hex: 'yN7' });
    expect(changed.pieces[id]!.loc).toMatchObject({ hex: 'yM7' });
    expect(cleared.pieces[id]!.loc).toMatchObject({ hex: 'yJ8' });
    expect(state.pieces[id]!.loc).toMatchObject({ hex: 'yJ8' });
  }
  expect(changed.pieces[a!.units[0]!]!.loc).toMatchObject({ hex: 'yN6' });
  expect(changed.pieces[b!.units[0]!]!.loc).toMatchObject({ hex: 'yO8' });
  expect(changed.rng).toBe(state.rng);
});

it('plans both M9 squads with their weapons separately, reordered and together', () => {
  const { engine, state } = crossroads();
  const units = Object.values(state.pieces)
    .filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yM9' && p.side === state.attacker)
    .map((p) => p.id);
  expect(units).toHaveLength(2);
  const routes = units.map((unit, i) => ({
    id: 'squad' + i,
    from: 'yM9',
    units: [unit],
    path: [i ? 'yN9' : 'yM8'],
    doubleTime: false,
  }));
  const reversed = [...routes].reverse();
  expect(queueOverlay(reversed).palette).toEqual(queueOverlay(routes).palette.reverse());
  expect(queueOverlay(reversed).badges).toEqual([
    { hex: 'yM9', centerIfEmpty: true, text: '1 · 2' },
  ]);
  for (const order of [routes, reversed, [{ ...routes[0]!, units }]]) {
    const board = projectMovement(engine, state, order).state!;
    for (const g of order)
      for (const id of g.units) {
        expect(board.pieces[id]?.loc).toMatchObject({ hex: g.path[0] });
        expect(
          Object.values(board.pieces).some((p) => p.loc.kind === 'held' && p.loc.by === id),
        ).toBe(true);
        expect(state.pieces[id]?.loc).toMatchObject({ hex: 'yM9' });
      }
  }
});

it('routes board declarations and steps only into the private draft and stops at uncertainty', () => {
  const { engine, state, routes } = crossroads();
  let draft: Group | null = null;
  const session = (board = state) =>
    planningSession(engine, board, draft ?? undefined, (g) => {
      draft = g;
      return null;
    });
  const start = session();
  expect(start.sendFocus).toBeUndefined();
  expect(start.publishDraft).toBeUndefined();
  expect(start.act({ type: 'endPhase' })).toBeTruthy();
  expect(start.act({ type: 'move.start', units: routes[0]!.units, assault: true })).toBeNull();
  function current(): Group {
    if (!draft) throw Error('Expected a draft');
    return draft;
  }
  expect(current().assault).toBe(true);
  const moving = () => projectMovement(engine, state, [current()], 0).state!;
  expect(session(moving()).act({ type: 'move.step', to: 'yP1' })).toBeTruthy();
  expect(session(moving()).act({ type: 'move.step', to: 'yL8' })).toBeNull();
  expect(current().path).toEqual(['yL8']);
  expect(
    projectMovement(engine, { ...state, hexMarkers: { yL8: { residualFp: 2 } } }, [current()])
      .state,
  ).toBeUndefined();
  expect(session(moving()).act({ type: 'move.end' })).toBeNull();
  expect(draft).toBeNull();
});

it('replays only through the edited path and restores the plan on cancel', () => {
  const { engine, state, routes } = crossroads();
  const groups = routes.map((g) => ({ ...g, doubleTime: true }));
  const first = projectMovement(engine, state, groups, 0).state!;
  for (const g of groups.slice(1))
    expect(first.pieces[g.units[0]!]!.loc).toMatchObject({ hex: g.from });
  const c = groups[2]!;
  const short = [...groups.slice(0, 2), { ...c, path: c.path.slice(0, 3) }];
  expect(projectMovement(engine, state, short, 2).state!.pieces[c.units[0]!]!.loc).toMatchObject({
    hex: 'yM7',
  });
  expect(projectMovement(engine, state, groups).state!.pieces[c.units[0]!]!.loc).toMatchObject({
    hex: 'yN7',
  });
});

it('extends a private CX path with a split and never declares CX on a resumed move', () => {
  const { routes } = crossroads();
  const stack = { ...routes[2]!, id: 'stack', path: ['yK8'], doubleTime: true };
  const split = { type: 'move.split', units: [stack.units[1]] };
  const orders = (ongoing: boolean) =>
    appendOrder([stack], stack, ongoing, split)![0]!.commands!.map((k) => JSON.parse(k));
  expect(orders(false)).toEqual([
    { type: 'move.start', units: stack.units, doubleTime: true },
    { type: 'move.step', to: 'yK8' },
    split,
  ]);
  expect(orders(true)).toEqual([{ type: 'move.step', to: 'yK8' }, split]);
  expect(appendOrder([stack], stack, false, { type: 'move.doubleTime' })).toBeUndefined();
  expect(appendOrder([stack], stack, false, { type: 'endPhase' })).toBeUndefined();
});

it('marks only the revealed portion of a looping route as travelled', () => {
  const { arrows } = reviewOverlay({ from: 'yK8', path: ['yL8', 'yK8', 'yL8'], completed: 1 });
  expect(arrows.map((a) => a.dashed)).toEqual([false, true, true]);
  expect(arrows[0]?.color).not.toBe(arrows[2]?.color);
});

it('keeps a restart in its group and edits a longer sequence without changing the next tank', () => {
  const tank = (id: string): Group => ({
    id,
    units: [id],
    from: 'yL1',
    path: [],
    doubleTime: false,
  });
  let groups = appendOrder([], undefined, false, { type: 'vmove.begin', vehicle: 'A' }, tank('A'))!;
  for (let i = 0; i < 25; i++)
    groups = appendOrder(groups, undefined, false, { type: 'vmove.delay', mp: 1 })!;
  groups = appendOrder(groups, undefined, false, { type: 'vmove.start', vehicle: 'A' })!;
  expect(groups).toHaveLength(1);
  expect(groups[0]!.commands).toHaveLength(27);
  groups = appendOrder(groups, undefined, false, { type: 'vmove.end' })!;
  groups = appendOrder(groups, undefined, false, { type: 'vmove.begin', vehicle: 'B' }, tank('B'))!;
  const second = groups[1]!;
  const trimmed = { ...groups[0]!, commands: groups[0]!.commands!.slice(0, 2) };
  const revised = appendOrder([trimmed, second], trimmed, false, { type: 'vmove.end' })!;
  expect(revised[0]!.commands).toHaveLength(3);
  expect(revised[1]).toEqual(second);
});

it('replaces the chosen route in place and keeps the following unit available for planning', () => {
  const { engine, state, routes } = crossroads();
  const [first, second] = routes.map((g) => ({ ...g, id: g.name, doubleTime: true })) as [
    Group,
    Group,
  ];
  const result = replaceBoardMove(engine, state, [first, second], {
    type: 'move.start',
    units: first.units,
    assault: true,
  });
  if (typeof result === 'string') throw Error(result);
  expect(result.original).toEqual(first);
  expect(result.editing).toBe(first.id);
  expect(result.groups).toEqual([
    {
      id: first.id,
      units: first.units,
      from: first.from,
      path: [],
      assault: true,
      doubleTime: false,
    },
    second,
  ]);
  const projected = projectMovement(engine, state, result.groups, 0).state!;
  let changed: Group | null = null;
  const session = planningSession(engine, projected, result.groups[0], (g) => {
    changed = g;
    return null;
  });
  expect(session.act({ type: 'move.step', to: 'yL8' })).toBeNull();
  expect(changed).toMatchObject({ id: first.id, path: ['yL8'] });
  expect(first.path.length).toBeGreaterThan(1);
  const added = replaceBoardMove(engine, state, [first], {
    type: 'move.start',
    units: second.units,
  });
  if (typeof added === 'string') throw Error(added);
  expect(added.groups[0]).toBe(first);
  expect(added.groups[1]).toMatchObject({ units: second.units, id: added.editing, path: [] });
});

it('restarts an earlier Sherman order without attaching later commands to that tank', () => {
  const { scenario } = queueExercise('sk3');
  const { engine, state } = newGame(scenario, 'pbem10');
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until('MPh');
  const groups = engine
    .legalActions(f.state, 'am', ['vmove.begin'])
    .filter((a) => a.type === 'vmove.begin')
    .slice(0, 2)
    .map((a) => {
      const vehicle = String(a.vehicle);
      const loc = f.state.pieces[vehicle]!.loc;
      return {
        id: vehicle,
        from: loc.kind === 'hex' ? loc.hex : '',
        units: [vehicle],
        path: [],
        doubleTime: false,
        commands: [
          JSON.stringify({ type: 'vmove.begin', vehicle }),
          '{"type":"vmove.delay","mp":2}',
          '{"type":"vmove.end"}',
        ],
      };
    });
  const start = { type: 'vmove.start', vehicle: groups[0]!.id };
  const result = replaceBoardMove(engine, f.state, groups, start);
  if (typeof result === 'string') throw Error(result);
  expect(result.groups[0]!.commands).toEqual([JSON.stringify(start)]);
  expect(result.editing).toBe(groups[0]!.id);
  const next = appendOrder(result.groups, result.groups[0], false, { type: 'vmove.stop' })!;
  expect(next[0]!.commands).toHaveLength(2);
  expect(next[1]).toEqual(groups[1]);
});

it('combines two previously separate M9 squads once and preserves unrelated routes', () => {
  const { engine, state, routes } = crossroads();
  const units = Object.values(state.pieces)
    .filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yM9')
    .map((p) => p.id);
  const squads = units.map((id) => ({
    id,
    units: [id],
    from: 'yM9',
    path: ['yM8'],
    doubleTime: false,
  }));
  const other = { ...routes[0]!, id: 'other', doubleTime: true };
  const result = replaceBoardMove(engine, state, [squads[0]!, other, squads[1]!], {
    type: 'move.start',
    units,
  });
  if (typeof result === 'string') throw Error(result);
  expect(result.groups).toEqual([{ ...squads[0]!, path: [], units }, other]);
  const split = replaceBoardMove(engine, state, [{ ...squads[0]!, units }, other], {
    type: 'move.start',
    units: [units[0]],
  });
  if (typeof split === 'string') throw Error(split);
  expect(split.groups).toMatchObject([
    { units: [units[0]], path: [] },
    { units: [units[1]], path: ['yM8'] },
    other,
  ]);
});

it('uses a step from the confirmed moving stack without replaying the start or spent path', () => {
  const { engine, state, routes } = crossroads();
  const first = { ...routes[0]!, id: 'first', doubleTime: true };
  const other = { ...routes[1]!, id: 'second', doubleTime: true };
  const board = projectMovement(engine, state, [{ ...first, path: ['yL8'] }], 0).state!;
  const old = { ...first, from: 'yL8', path: first.path.slice(1) };
  const step = { type: 'move.step', to: 'yM8' };
  const result = replaceBoardMove(engine, board, [old, other], step);
  if (typeof result === 'string') throw Error(result);
  expect(result.groups[0]!.commands).toEqual([JSON.stringify(step)]);
  expect(result.editing).toBe('first');
  expect(result.groups[1]).toMatchObject({ id: 'second', from: other.from, units: other.units });
  expect(board.pieces[first.units[0]!]!.loc).toMatchObject({ hex: 'yL8' });
});
