import type { Engine, GameState, Action } from '@asl/engine';
import type { Session } from '../game/session';

export type Group = {
  commands?: string[];
  id: string;
  units: string[];
  from: string;
  path: string[];
  doubleTime: boolean;
  assault?: boolean;
};

// Construct from the private projection only. Never inherit online callbacks (including focus).
export function planningSession(
  engine: Engine,
  state: GameState,
  selected: Group | undefined,
  change: (group: Group | null) => string | null,
): Session {
  const unsupported = 'Use individual movement on the match board for this action.';
  const check: Session['check'] = (a) => {
    const decision = engine.currentDecision(state);
    if (!decision || decision.owner !== state.attacker || decision.kind !== 'phase')
      return unsupported;
    const fields = selected
      ? a.type === 'move.step'
        ? ['to']
        : a.type === 'move.end'
          ? []
          : null
      : a.type === 'move.start'
        ? ['units', 'assault', 'doubleTime']
        : null;
    if (
      !fields ||
      Object.keys(a).some((k) => !['type', 'decisionId', 'side', ...fields].includes(k))
    )
      return unsupported;
    if (a.type === 'move.end' && !selected?.path.length) return 'Plot a step or cancel the path.';
    const reason = engine.validate(state, {
      ...a,
      side: decision.owner,
      decisionId: decision.id,
    } as Action);
    return reason ? String(reason) : null;
  };
  return {
    engine,
    state,
    log: [],
    mySide: state.attacker,
    actionCount: 0,
    replayError: null,
    canUndo: false,
    undo() {},
    check,
    act(a) {
      const error = check(a);
      if (error) return error;
      if (a.type === 'move.end') return change(null);
      if (selected) return change({ ...selected, path: [...selected.path, a.to as string] });
      const units = a.units as string[];
      const loc = state.pieces[units[0]!]!.loc;
      if (loc.kind !== 'hex') return unsupported;
      return change({
        id: crypto.randomUUID(),
        from: loc.hex,
        units,
        path: [],
        doubleTime: !!a.doubleTime,
        ...(a.assault ? { assault: true } : {}),
      });
    },
  };
}
