// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DEMO_SCENARIO } from '@asl/content';
import { crossroads } from '../src/correspondence/exchange';
import MovementQueue, { type Position } from '../src/correspondence/MovementQueue';
import { planningSession } from '../src/correspondence/planningSession';
import { GameScreen } from '../src/GameScreen';

vi.mock('../src/board/BoardView', () => ({ BoardView: () => null }));
vi.mock('../src/GameScreen', () => ({
  GameScreen: ({ session, movementQueue }: ComponentProps<typeof GameScreen>) => (
    <section data-phase={session.state.phase} data-locked={!!movementQueue?.readOnly}>
      {movementQueue?.button}
    </section>
  ),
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
