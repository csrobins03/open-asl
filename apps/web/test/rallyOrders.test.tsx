// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { DEMO_SCENARIO, newGame } from '@asl/content';
import { RallyOrders } from '../src/correspondence/RallyOrders';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const call = vi.hoisted(() => vi.fn());
vi.mock('firebase/functions', () => ({ httpsCallable: () => call }));
vi.mock('../src/firebase', () => ({ functions: {}, errorOf: (e: Error) => e }));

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
  function choose(index: number, value: string) {
    const select = document.querySelectorAll('select')[index]!;
    act(() => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(select.value).toBe(value);
  }
  try {
    act(() =>
      root.render(
        <RallyOrders
          uid="b"
          side="ge"
          engine={engine}
          state={state}
          matchId="game"
          count={0}
          target="1"
        />,
      ),
    );
    await click('Prepare defender Rally');
    choose(0, 'yP5');
    choose(1, 'rally.transfer');
    const ids = ['ge.0.0.ge.467.1.sw1', 'ge.4.0.ge.L81.1'];
    choose(2, ids[0]!);
    choose(3, ids[1]!);
    await click('Add order');
    expect(call).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[role=dialog]')).toBeNull();
    await click('Prepare defender Rally');
    expect(document.querySelector('li')?.textContent).toContain('Transfer weapon');
    await click('Submit orders');
    expect(call).toHaveBeenLastCalledWith({
      kind: 'save',
      revision: 0,
      count: 0,
      target: '1',
      matchId: 'game',
      plan: { orders: [{ type: 'rally.transfer', ids, hex: 'yP5' }], finish: true },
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
