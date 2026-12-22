import { rallyFields, rallyHex, type RallyOrder, type RallyType } from '@asl/content';
import type { Action, Engine, GameState } from '@asl/engine';
import type { Session } from '../game/session';

// Ask the normal Rally menus about this seat's current view. Never advance the
// live game or predict intervening Close Combat, Rally rolls or transfers.
export function defenderRallyView(board: GameState, side: string, target: string): GameState {
  const attacker = board.sides.find((s) => s !== side)!;
  return {
    ...board,
    phase: 'RPh',
    turn: Number(target),
    attacker,
    decisions: [
      {
        kind: 'phase',
        owner: side,
        id: 'draft-rally-' + target,
        deadlineClass: 'turn',
        data: { side },
      },
    ],
  };
}

export function rallyPlanningSession(
  engine: Engine,
  state: GameState,
  orders: RallyOrder[],
  append: (orders: RallyOrder[]) => string | null,
): Session {
  const { owner: side, id: decisionId } = engine.currentDecision(state)!;
  const check: Session['check'] = (a) => {
    if (
      typeof a.type !== 'string' ||
      (!Object.hasOwn(rallyFields, a.type) && a.type !== 'rally.rallyAll')
    )
      return 'Only defender Rally orders can be queued.';
    const reason = engine.validate(state, { ...a, side, decisionId } as Action);
    return reason ? String(reason) : null;
  };
  return {
    engine,
    state,
    mySide: side,
    log: [],
    actionCount: 0,
    canUndo: false,
    undo() {},
    replayError: null,
    check,
    act(a) {
      const error = check(a);
      if (error) return error;
      const actions =
        a.type === 'rally.rallyAll'
          ? engine.legalActions(state, side, ['rally.rally']).filter((x) => x.leader === a.leader)
          : [a];
      const additions: RallyOrder[] = [];
      for (const action of actions) {
        const type = action.type as RallyType;
        const ids =
          type === 'rally.recombine'
            ? [...(action.units as string[]), action.leader as string]
            : rallyFields[type].map((field) => action[field] as string);
        const hex = rallyHex(state, ids[0]!);
        if (!hex || !ids.every((id) => id === 'ma' || rallyHex(state, id) === hex))
          return 'Select counters in the same hex.';
        if (
          !orders.some(
            (o) => o.type === type && o.hex === hex && o.ids.every((id, i) => id === ids[i]),
          )
        )
          additions.push({ type, ids, hex });
      }
      if (!additions.length) return 'Already queued.';
      if (orders.length + additions.length > 16) return 'Queue up to 16 Rally orders.';
      return append([...orders, ...additions]);
    },
  };
}
