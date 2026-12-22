// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DEMO_SCENARIO, newGame } from '@asl/content';
import { RallyOrders } from '../src/correspondence/RallyOrders';

const call = vi.hoisted(() => vi.fn());
vi.mock('firebase/functions', () => ({ httpsCallable: () => call }));
vi.mock('../src/firebase', () => ({ functions: {}, errorOf: (e: Error) => e }));
vi.mock('../src/GameScreen', () => ({
  GameScreen: ({ rallyPlanner }: { rallyPlanner: ReactNode }) => <>{rallyPlanner}</>,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('submits just Done from an empty checked queue and can withdraw it after reopening', async () => {
  const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
  const saved = { orders: [], finish: true, revision: 0, target: '1', runtime: 'test' };
  const close = vi.fn(),
    announce = vi.fn();
  const node = document.createElement('div');
  const root = createRoot(node);
  const open = async (key: number) =>
    act(async () =>
      root.render(
        <RallyOrders
          key={key}
          scenario={DEMO_SCENARIO}
          uid="b"
          side="ge"
          matchId="match"
          count={0}
          target="1"
          engine={engine}
          state={state}
          close={close}
          announce={announce}
        />,
      ),
    );
  try {
    call.mockResolvedValue({ data: saved });
    await open(0);
    const submit = node.querySelector<HTMLButtonElement>('button.primary')!;
    const checkbox = node.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    expect(checkbox.checked).toBe(true);
    expect(submit.disabled).toBe(false);
    act(() => checkbox.click());
    expect(submit.disabled).toBe(true);
    act(() => checkbox.click());
    await act(async () => submit.click());
    expect(call).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'save', plan: { orders: [], finish: 'done' } }),
    );
    expect(announce).toHaveBeenCalledWith('End Rally submitted.');
    expect(close).toHaveBeenCalledOnce();
    call.mockResolvedValue({ data: { ...saved, revision: 1, finish: 'done' } });
    await open(1);
    const withdraw = [...node.querySelectorAll('button')].find(
      (b) => b.textContent === 'Withdraw orders',
    )!;
    await act(async () => withdraw.click());
    expect(call).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'save', revision: 1, plan: { orders: [], finish: true } }),
    );
    expect(announce).toHaveBeenLastCalledWith('Rally orders withdrawn.');
  } finally {
    act(() => root.unmount());
    localStorage.clear();
  }
});
