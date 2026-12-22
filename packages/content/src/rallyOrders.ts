import type { GameState } from '@asl/engine';

// Named operands only. The referee supplies the side and current decision.
export const rallyFields = {
  'rally.recover': ['unit', 'sw'],
  'rally.repair': ['unit', 'sw'],
  'rally.transfer': ['sw', 'to'],
  'rally.rally': ['leader', 'unit'],
  'rally.selfRally': ['unit'],
  'rally.dmKeep': ['unit'],
  'rally.dmRemove': ['unit'],
  'rally.deploy': ['unit'],
  'rally.recombine': ['first', 'second', 'leader'],
  'vehicle.repair': ['vehicle', 'weapon'],
} as const;
export type RallyType = keyof typeof rallyFields;
export interface RallyOrder {
  type: RallyType;
  ids: string[];
  hex: string;
}
export interface RallyPlan {
  orders: RallyOrder[];
  // Older submitted plans used true to authorize only an empty Rally.
  // Empty 'afterOrders' plans were withdrawals. Only 'done' explicitly
  // declines optional actions without queueing any orders.
  finish: boolean | 'afterOrders' | 'done';
}
export interface SavedRally extends RallyPlan {
  revision: number;
  target: string;
  runtime: string;
}

export function parseRally(value: unknown): RallyPlan {
  const { orders, finish } = value as RallyPlan;
  if (
    !Array.isArray(orders) ||
    orders.length > 16 ||
    (finish === 'done'
      ? orders.length !== 0
      : typeof finish !== 'boolean' && finish !== 'afterOrders')
  )
    throw Error('Invalid plan');
  const token = (s: string) => typeof s === 'string' && s.length > 0 && s.length <= 128;
  return {
    finish,
    orders: orders.map(({ type, ids, hex }) => {
      if (
        typeof type !== 'string' ||
        !Object.hasOwn(rallyFields, type) ||
        !token(hex) ||
        !Array.isArray(ids) ||
        ids.length !== rallyFields[type].length ||
        !ids.every(token)
      )
        throw Error('Invalid order');
      return { type, ids, hex };
    }),
  };
}

export function rallyTarget(
  s: Pick<GameState, 'turn' | 'attacker' | 'phase'>,
  side: string,
  first: string,
) {
  if (s.attacker === side && ['APh', 'CCPh'].includes(s.phase))
    return String(s.turn + (side === first ? 0 : 1));
  if (s.attacker !== side && s.phase === 'RPh') return String(s.turn);
  return null;
}

export function rallyHex(state: GameState, id: string) {
  const loc = state.pieces[id]?.loc;
  const at = loc?.kind === 'held' ? state.pieces[loc.by]?.loc : loc;
  return at?.kind === 'hex' ? at.hex : undefined;
}
