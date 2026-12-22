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
