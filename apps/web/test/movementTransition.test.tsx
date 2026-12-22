// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DEMO_SCENARIO, FixtureBuilder, newGame, SK_S30, previewSpecial } from '@asl/content';
import { crossroads } from '../src/correspondence/exchange';
import MovementQueue, { type Position } from '../src/correspondence/MovementQueue';
import { planningSession } from '../src/correspondence/planningSession';
import { GameScreen } from '../src/GameScreen';

const screen = vi.hoisted(() => ({}) as { props: ComponentProps<typeof GameScreen> });
vi.mock('../src/board/BoardView', () => ({ BoardView: () => null }));
vi.mock('../src/GameScreen', () => ({
  GameScreen: (props: ComponentProps<typeof GameScreen>) => {
    screen.props = props;
    const { session, movementQueue } = props;
    return (
      <section data-phase={session.state.phase} data-locked={!!movementQueue?.readOnly}>
        {movementQueue?.button}
      </section>
    );
  },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('keeps the Prep board mounted through confirmation, the private read and Movement planning', async () => {
  const { engine, state } = crossroads();
  const session = planningSession(engine, state, undefined, () => null);
  const node = document.createElement('div');
  const root = createRoot(node);
  let finish!: (response: { data: Position }) => void;
  const call = vi.fn(
    () =>
      new Promise<{ data: Position }>((resolve) => {
        finish = resolve;
      }),
  );
  const render = async (mode: 'closed' | 'saving' | 'open') =>
    act(async () => {
      const current =
        mode === 'closed' ? { ...session, state: { ...state, phase: 'PFPh' } } : session;
      root.render(
        <MovementQueue
          normalBoard
          mode={mode}
          matchScreen={<GameScreen session={current} scenario={DEMO_SCENARIO} onQuit={() => {}} />}
          matchId="transition"
          seat={state.attacker}
          engine={engine}
          scenario={DEMO_SCENARIO}
          connect={async () => ({ uid: 'mover', call })}
        />,
      );
    });
  try {
    await render('closed');
    const board = node.firstElementChild!;
    expect(board.getAttribute('data-phase')).toBe('PFPh');
    await render('saving');
    expect(call).not.toHaveBeenCalled();
    expect(node.firstElementChild).toBe(board);
    expect(board.getAttribute('data-locked')).toBe('true');
    await render('open');
    expect(call).toHaveBeenCalledOnce();
    expect(node.firstElementChild).toBe(board);
    expect(board.getAttribute('data-phase')).toBe('MPh');
    expect(board.getAttribute('data-locked')).toBe('true');
    await act(async () =>
      finish({
        data: {
          stage: 'idle',
          turn: true,
          side: state.attacker,
          runtime: 'test',
          decisionId: 'move',
          count: 1,
          revision: 0,
          confirmedBoard: state,
        },
      }),
    );
    expect(node.firstElementChild).toBe(board);
    expect(board.getAttribute('data-locked')).toBe('false');
    expect(board.textContent).toContain('Send queue');
  } finally {
    act(() => root.unmount());
  }
});

it('consumes a match board start once and restores the revised draft after a refresh', async () => {
  const { engine, state, routes } = crossroads();
  const [unit, other] = routes;
  const groups = [unit!, other!].map((g) => ({ ...g, id: g.name, doubleTime: true }));
  const input = {
    current: { count: 3, action: { type: 'move.start', units: unit!.units, assault: true } },
  };
  const data: Position = {
    stage: 'idle',
    turn: true,
    side: state.attacker,
    runtime: 'test',
    decisionId: 'move',
    count: 3,
    revision: 1,
    confirmedBoard: state,
    groups,
  };
  const call = vi.fn(async () => ({ data }));
  const node = document.createElement('div');
  const root = createRoot(node);
  const render = async (signal: string) =>
    act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          boardMove={input}
          signal={signal}
          matchId="from-board"
          seat={state.attacker}
          engine={engine}
          scenario={DEMO_SCENARIO}
          connect={async () => ({ uid: 'mover', call })}
        />,
      ),
    );
  const previous = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  try {
    await render('initial');
    expect(input.current).toBeUndefined();
    const panels = () => [...node.querySelectorAll('.queue-route')].map((p) => p.textContent);
    expect(panels()).toHaveLength(2);
    expect(panels()[0]).toContain('AM');
    expect(panels()[0]).not.toContain('L8');
    expect(panels()[1]).toContain('O8');
    expect(node.textContent).toContain('Cancel edits');
    const before = panels();
    await render('refreshed');
    expect(panels()).toEqual(before);
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'read' }));
  } finally {
    act(() => root.unmount());
    localStorage.clear();
    Element.prototype.scrollIntoView = previous;
  }
});

it('waits for board art and Live effects before advancing each location', async () => {
  const { engine, state, routes } = crossroads();
  const units = routes[0]!.units;
  const f = new FixtureBuilder(engine, state);
  f.act({ type: 'move.start', units, doubleTime: true });
  for (const to of ['yL8', 'yM8']) {
    f.act({ type: 'move.step', to });
    f.settle('am');
  }
  let current = state;
  const steps = f.actions.map((action) => {
    const t = engine.submit(current, action);
    current = t.state;
    return { events: t.events };
  });
  const data: Position = {
    stage: 'defend',
    side: 'ge',
    revision: 1,
    count: 1,
    runtime: 'test',
    turn: true,
    decisionId: 'defense',
    playbackBase: state,
    snapshot: { state: current },
    steps,
  };
  const call = vi.fn(async () => ({ data }));
  const root = createRoot(document.createElement('div'));
  const location = () => screen.props.session.state.pieces[units[0]!]!.loc;
  const tick = (ms = 400) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  vi.useFakeTimers();
  try {
    await act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          matchId="steps"
          seat="ge"
          engine={engine}
          scenario={DEMO_SCENARIO}
          connect={async () => ({ uid: 'defender', call })}
        />,
      ),
    );
    tick(5000);
    expect(location()).toMatchObject({ hex: 'yK8' });
    act(() => screen.props.movementQueue!.onBoardReady!());
    tick();
    tick();
    expect(location()).toMatchObject({ hex: 'yL8' });
    act(() => screen.props.onResolvingChange!(true));
    tick(5000);
    expect(location()).toMatchObject({ hex: 'yL8' });
    expect(screen.props.movementQueue?.readOnly).toBe(true);
    act(() => screen.props.onResolvingChange!(false));
    for (const _ of steps) tick();
    expect(location()).toMatchObject({ hex: 'yM8' });
    expect(screen.props.movementQueue?.readOnly).toBe(false);
    expect(call).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it('finishes an empty review before sending End Phase', async () => {
  const { engine, state } = crossroads();
  const session = planningSession(engine, state, undefined, () => null);
  const data: Position = {
    stage: 'review',
    side: state.attacker,
    revision: 1,
    count: 0,
    runtime: 'test',
    turn: true,
    decisionId: 'move',
    confirmedBoard: state,
    groups: [],
    responses: ['Pass'],
    canReveal: false,
  };
  const call = vi.fn(async ({ kind }: Record<string, unknown>) => ({
    data: kind === 'commit' ? { ...data, stage: 'idle' as const } : data,
  }));
  const end = vi.fn(() => null);
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          endMovement={end}
          matchScreen={<GameScreen session={session} scenario={DEMO_SCENARIO} onQuit={() => {}} />}
          matchId="end"
          seat={state.attacker}
          engine={engine}
          scenario={DEMO_SCENARIO}
          connect={async () => ({ uid: 'mover', call })}
        />,
      ),
    );
    expect(screen.props.movementQueue?.canEndPhase).toBe(true);
    await act(async () => {
      screen.props.session.act({ type: 'endPhase' });
    });
    expect(call).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'commit' }));
    expect(end).toHaveBeenCalledOnce();
    expect(screen.props.movementQueue?.canEndPhase).toBe(true);
  } finally {
    act(() => root.unmount());
    localStorage.clear();
  }
});

it('stops continuous replay at the first private response', async () => {
  const { engine, state } = crossroads();
  const data: Position = {
    stage: 'review',
    side: state.attacker,
    turn: true,
    count: 2,
    revision: 0,
    runtime: 'test',
    decisionId: 'review',
    confirmedBoard: state,
    canReveal: true,
    replaying: true,
    responses: [],
  };
  const call = vi.fn(async ({ kind }: Record<string, unknown>) => {
    if (kind === 'reveal') {
      if (!data.replaying) throw Error('Unexpected private confirmation');
      data.revision++;
      data.replaying = data.revision < 2;
    }
    return { data: { ...data } };
  });
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    await act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          matchId="stop"
          seat={state.attacker}
          engine={engine}
          scenario={DEMO_SCENARIO}
          connect={async () => ({ uid: 'mover', call })}
        />,
      ),
    );
    const play = [...node.querySelectorAll('button')].find(
      (b) => b.textContent === 'Play recorded movement',
    );
    await act(async () => play!.click());
    expect(call).toHaveBeenCalledOnce();
    await act(async () => screen.props.movementQueue!.onBoardReady!());
    expect(call).toHaveBeenCalledTimes(3);
    expect(node.textContent).toContain('Reveal next');
  } finally {
    act(() => root.unmount());
    localStorage.clear();
  }
});

it('plots S30 infantry and a CE Sherman from the American entry row', async () => {
  const { engine, state } = newGame(SK_S30, 'pbem10');
  const f = new FixtureBuilder(engine, state);
  while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
  f.until('MPh');
  const units = engine.legalActions(f.state, 'am', ['move.start'])[0]!.units as string[];
  const vehicle = String(engine.legalActions(f.state, 'am', ['vmove.ce'])[0]!.vehicle);
  const data: Position = {
    stage: 'idle',
    side: 'am',
    turn: true,
    count: 1,
    revision: 0,
    runtime: 'test',
    decisionId: 'start',
    confirmedBoard: f.state,
  };
  const call = vi.fn(async () => ({ data }));
  const node = document.createElement('div');
  const root = createRoot(node);
  const issue = (action: { type: string; [key: string]: unknown }) =>
    act(() => {
      expect(screen.props.session.act(action)).toBeNull();
    });
  const previous = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  const steps = () =>
    engine.legalActions(screen.props.session.state, 'am', ['move.step']).map((a) => a.to);
  try {
    await act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          matchId="s30"
          seat="am"
          engine={engine}
          scenario={SK_S30}
          connect={async () => ({ uid: 'mover', call })}
        />,
      ),
    );
    issue({ type: 'move.start', units });
    expect(steps()).toContain('vI6');
    issue({ type: 'move.step', to: 'vI6' });
    issue({ type: 'move.end' });
    issue({ type: 'vmove.ce', vehicle, ce: true });
    expect(screen.props.session.state.pieces[vehicle]!.tags.ce).toBe(true);
    issue({ type: 'vmove.start', vehicle });
    expect(steps()).toContain('vI6');
    issue({ type: 'move.step', to: 'vI6' });
    expect(screen.props.session.state.pieces[vehicle]!.loc).toMatchObject({
      kind: 'hex',
      hex: 'vI6',
    });
    const routes = node.querySelectorAll('.queue-route');
    expect(routes).toHaveLength(2);
    expect(routes[1]?.textContent).toContain('CE');
    expect(routes[1]?.textContent).toContain('I6');
    expect(call).toHaveBeenCalledOnce();
  } finally {
    Element.prototype.scrollIntoView = previous;
    act(() => root.unmount());
    localStorage.clear();
  }
});

it('separates a resumed squad at M8, restores it and edits it with other orders in place', async () => {
  const { engine, state } = crossroads();
  const units = Object.values(state.pieces)
    .filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yM9')
    .map((p) => p.id);
  const data: Position = {
    stage: 'idle',
    side: 'am',
    turn: true,
    count: 3,
    revision: 0,
    runtime: 'test',
    decisionId: 'split',
    confirmedBoard: state,
  };
  const call = vi.fn(async () => ({ data }));
  const node = document.createElement('div');
  const root = createRoot(node);
  const previous = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  const render = (signal: string) =>
    act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          matchId="split"
          signal={signal}
          seat="am"
          engine={engine}
          scenario={DEMO_SCENARIO}
          connect={async () => ({ uid: 'mover', call })}
        />,
      ),
    );
  const issue = (action: { type: string; [key: string]: unknown }) =>
    act(() => {
      expect(screen.props.session.act(action)).toBeNull();
    });
  const panels = () => [...node.querySelectorAll('.queue-route')];
  try {
    await render('first');
    issue({ type: 'move.start', units });
    issue({ type: 'move.step', to: 'yM8' });
    issue({ type: 'move.split', units: [units[1]] });
    issue({ type: 'move.step', to: 'yN7' });
    issue({ type: 'move.end' });
    issue({ type: 'move.step', to: 'yL8' });
    expect(panels()).toHaveLength(2);
    expect(panels()[1]?.textContent).toContain('Split from #1 at M8');
    issue({ type: 'move.end' });
    await render('reload');
    act(() => panels()[1]!.click());
    expect(screen.props.movementQueue!.plan!.arrows).toMatchObject([{ from: 'yM8', to: 'yL8' }]);
    const edit = [...panels()[1]!.parentElement!.querySelectorAll('button')].find(
      (b) => b.textContent === 'Edit orders',
    );
    act(() => edit!.click());
    const pieces = screen.props.session.state.pieces;
    expect(pieces[units[0]!]!.tags.moved).toBe(true);
    expect(pieces[units[1]!]!.tags.moved).toBeFalsy();
  } finally {
    act(() => root.unmount());
    Element.prototype.scrollIntoView = previous;
    localStorage.clear();
  }
});

it('can continue the current stack without deleting the later command queue', async () => {
  const { engine, state, routes } = crossroads();
  const current = routes[0]!;
  const other = routes[1]!;
  const board = previewSpecial(engine, state, [
    JSON.stringify({ type: 'move.start', units: current.units }),
    JSON.stringify({ type: 'move.step', to: 'yL8' }),
  ]).state;
  const later = {
    id: 'later',
    units: other.units,
    from: other.from,
    doubleTime: false,
    path: [],
    commands: [
      JSON.stringify({ type: 'move.start', units: other.units }),
      JSON.stringify({ type: 'move.step', to: 'yL8' }),
      JSON.stringify({ type: 'move.end' }),
    ],
  };
  const data: Position = {
    stage: 'idle',
    turn: true,
    runtime: 'test',
    side: 'am',
    decisionId: 'continued',
    count: 5,
    revision: 1,
    confirmedBoard: board,
    groups: [later],
  };
  const call = vi.fn(async () => ({ data }));
  const node = document.createElement('div');
  const root = createRoot(node);
  const previous = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  try {
    await act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          matchId="continued"
          seat="am"
          engine={engine}
          scenario={DEMO_SCENARIO}
          connect={async () => ({ uid: 'mover', call })}
        />,
      ),
    );
    const button = [...node.querySelectorAll('button')].find(
      (b) => b.textContent === 'Continue current stack at L8',
    );
    expect(button).toBeDefined();
    act(() => button!.click());
    act(() => {
      expect(screen.props.session.act({ type: 'move.step', to: 'yM8' })).toBeNull();
    });
    act(() => {
      expect(screen.props.session.act({ type: 'move.end' })).toBeNull();
    });
    const routes = node.querySelectorAll('.queue-route');
    expect(routes).toHaveLength(2);
    expect(routes[0]?.textContent).toContain('L8→ M8');
    expect(routes[1]?.textContent).toContain('L9→ L8');
    const send = [...node.querySelectorAll('button')].find((b) => b.textContent === 'Send queue');
    await act(async () => send!.click());
    expect(call).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'submit',
        groups: [
          expect.objectContaining({
            units: current.units,
            from: 'yL8',
            commands: [
              JSON.stringify({ type: 'move.step', to: 'yM8' }),
              JSON.stringify({ type: 'move.end' }),
            ],
          }),
          later,
        ],
      }),
    );
  } finally {
    act(() => root.unmount());
    Element.prototype.scrollIntoView = previous;
    localStorage.clear();
  }
});
