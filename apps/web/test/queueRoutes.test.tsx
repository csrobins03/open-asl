// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DEMO_SCENARIO } from '@asl/content';
import { crossroads } from '../src/correspondence/exchange';
import MovementQueue, { type Position } from '../src/correspondence/MovementQueue';
import { routeDisplays } from '../src/correspondence/routeDisplay';
import type { Group } from '../src/correspondence/planningSession';

vi.mock('../src/board/BoardView', () => ({ BoardView: () => null }));
vi.mock('../src/GameScreen', () => ({
  GameScreen: ({ movementQueue: q }: { movementQueue: { button: ReactNode; plan: unknown } }) => (
    <>
      {q.button}
      <output>{JSON.stringify(q.plan)}</output>
    </>
  ),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function orders(id: string, from: string, units: string[], actions: object[]): Group {
  return {
    id,
    from,
    units,
    path: [],
    doubleTime: false,
    commands: actions.map((a) => JSON.stringify(a)),
  };
}

it('connects waiting units at the split hex, including splits implicit in a step', () => {
  const child = orders('child', 'yM8', ['b'], [{ type: 'move.start', units: ['b'] }]);
  const other = { ...child, id: 'other', units: ['c'] };
  for (const split of [
    { type: 'move.split', units: ['b'] },
    { type: 'move.step', to: 'yN7', units: ['a'] },
  ]) {
    const parent = orders('parent', 'yL8', ['a', 'b'], [{ type: 'move.step', to: 'yM8' }, split]);
    const routes = routeDisplays([parent, other, child]);
    expect(routes.map((r) => r.splitFrom)).toEqual([undefined, undefined, 1]);
    expect(routes[0]!.parts[2]).toEqual({ kind: 'action', text: 'Split · wait b' });
    expect(routeDisplays([other, parent, child])[2]!.splitFrom).toBe(2);
    expect(routeDisplays([parent, { ...child, from: 'yN7' }])[1]!.splitFrom).toBeUndefined();
  }
});

it('shows all orders and toggles only the selected path without changing the queue', async () => {
  const { engine, state, routes } = crossroads();
  const groups = [
    orders('first', 'yK8', routes[0]!.units, [
      { type: 'move.start', doubleTime: true },
      { type: 'move.step', to: 'yL8' },
    ]),
    orders(
      'tank',
      'yL1',
      ['tank'],
      [
        { type: 'vmove.start' },
        { type: 'move.step', to: 'yM2' },
        { type: 'vmove.turn', vca: 0 },
        { type: 'vmove.turret', tca: 1 },
        { type: 'vmove.stop' },
        { type: 'vmove.delay', mp: 2 },
        { type: 'vmove.bff', shot: { target: 'yP5' } },
      ],
    ),
  ];
  const data: Position = {
    side: state.attacker,
    runtime: 'test',
    count: 1,
    revision: 1,
    decisionId: 'd',
    stage: 'waiting',
    turn: false,
    groups,
    confirmedBoard: state,
  };
  const call = vi.fn(async () => ({ data }));
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    await act(async () =>
      root.render(
        <MovementQueue
          normalBoard
          matchId="test"
          seat={state.attacker}
          scenario={DEMO_SCENARIO}
          engine={engine}
          connect={async () => ({ uid: 'test', call })}
        />,
      ),
    );
    const panel = node.querySelectorAll<HTMLButtonElement>('.queue-route')[1]!;
    expect([...panel.querySelectorAll('.route-action')].map((e) => e.textContent)).toEqual([
      'Start',
      'VCA ↗',
      'TCA →',
      'Stop',
      'Delay 2 MP',
      'BFF → P5',
    ]);
    const plan = () => JSON.parse(node.querySelector('output')!.textContent!);
    const before = plan();
    act(() => panel.click());
    expect(plan().arrows).toMatchObject([{ from: 'yL1', to: 'yM2' }]);
    expect(plan().badges).toMatchObject([{ hex: 'yL1', text: '2' }]);
    expect(panel.getAttribute('aria-pressed')).toBe('true');
    act(() => panel.click());
    expect(plan()).toEqual(before);
    expect(call).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});
