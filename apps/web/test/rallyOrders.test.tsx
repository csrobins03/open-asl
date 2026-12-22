// @vitest-environment jsdom
import type { Session } from '../src/game/session';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { DEMO_SCENARIO, newGame } from '@asl/content';
import { RallyOrders } from '../src/correspondence/RallyOrders';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const call = vi.hoisted(() => vi.fn());
vi.mock('firebase/functions', () => ({ httpsCallable: () => call }));
vi.mock('../src/firebase', () => ({ functions: {}, errorOf: (e: Error) => e }));

vi.mock('../src/GameScreen', () => ({
  GameScreen: ({
    session,
    rallyPlanner,
    onQuit,
  }: {
    session: Session;
    rallyPlanner: ReactNode;
    onQuit: () => void;
  }) => (
    <>
      <button
        onClick={() =>
          session.act({ type: 'rally.transfer', sw: 'ge.0.0.ge.467.1.sw1', to: 'ge.4.0.ge.L81.1' })
        }
      >
        Pass LMG
      </button>
      <button onClick={onQuit}>Back to match</button>
      {rallyPlanner}
    </>
  ),
}));

it('keeps a transfer local across a reopen until the defender submits it', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const { engine, state } = newGame(DEMO_SCENARIO, 'pbem10');
  call.mockResolvedValue({
    data: { target: '1', runtime: 'test', revision: 0, orders: [], finish: true },
  });
  const click = async (label: string) =>
    act(async () => {
      const button = Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent === label,
      );
      expect(button?.disabled, label).toBe(false);
      button!.click();
    });
  const open = () =>
    act(async () => {
      root.render(
        <RallyOrders
          scenario={DEMO_SCENARIO}
          close={() => root.render(null)}
          announce={() => {}}
          uid="b"
          side="ge"
          engine={engine}
          state={state}
          matchId="game"
          count={0}
          target="1"
        />,
      );
    });
  try {
    await open();
    const ids = ['ge.0.0.ge.467.1.sw1', 'ge.4.0.ge.L81.1'];
    await click('Pass LMG');
    expect(call).toHaveBeenCalledTimes(1);
    await click('Back to match');
    await open();
    expect(document.querySelector('label')?.textContent).toContain('End Rally after queued orders');
    expect(document.querySelector('li')?.textContent).toContain('Transfer weapon');
    await click('Submit orders');
    expect(call).toHaveBeenLastCalledWith({
      kind: 'save',
      revision: 0,
      count: 0,
      target: '1',
      matchId: 'game',
      plan: { orders: [{ type: 'rally.transfer', ids, hex: 'yP5' }], finish: 'afterOrders' },
    });
    expect(
      localStorage.getItem(
        'asl.correspondence.v1.' + JSON.stringify(['b', 'game', 'ge', 'orders']),
      ),
    ).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
  }
});
