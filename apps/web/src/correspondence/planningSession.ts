import type { Engine, GameState, Action, LoggedEvent } from '@asl/engine';
import { boardOrder, validCommands } from '@asl/content';
import type { Session } from '../game/session';

// Live treats the first log as history. Seed it before revealing the first step,
// dropping any overlap if the match listener has already received the commit.
export function reviewLog(
  seq: number,
  history: LoggedEvent[] = [],
  steps: { events: LoggedEvent[] }[] = [],
) {
  const events = steps.flatMap((step) => step.events);
  const base = events.length ? events[0]!.seq - 1 : seq;
  return [...history.filter((event) => event.seq <= base), ...events];
}

export type Group = {
  commands?: string[];
  id: string;
  units: string[];
  from: string;
  path: string[];
  doubleTime: boolean;
  assault?: boolean;
};

// Preserve group identities when upgrading simple infantry paths to declarations.
// A restart after stopping belongs to the same vehicle until its MPh ends.
export function appendOrder(
  groups: Group[],
  editing: Group | undefined,
  active: boolean,
  action: Record<string, unknown>,
  start?: Group,
) {
  if (!boardOrder(action)) return;
  const next: Group[] = groups.map((g, i) => {
    if (g.commands) return g;
    const commands = [
      ...(active && i === 0
        ? []
        : [
            JSON.stringify({
              type: 'move.start',
              units: g.units,
              doubleTime: g.doubleTime,
              assault: g.assault,
            }),
          ]),
      ...g.path.map((to) => JSON.stringify({ type: 'move.step', to })),
      ...(g === editing ? [] : [JSON.stringify({ type: 'move.end' })]),
    ];
    return { id: g.id, from: g.from, units: g.units, doubleTime: false, path: [], commands };
  });
  if (start) next.push({ ...start, commands: [] });
  const index = !start && editing ? groups.indexOf(editing) : next.length - 1;
  const target = next[index];
  if (!target?.commands) return;
  const commands = [...target.commands, JSON.stringify(action)];
  if (!validCommands(commands)) return;
  next[index] = { ...target, commands };
  return next;
}

// Construct from the private projection only. Never inherit online callbacks (including focus).
export function planningSession(
  engine: Engine,
  state: GameState,
  selected: Group | undefined,
  change: (group: Group | null) => string | null,
  order?: { sequence: boolean; append: Session['act'] },
): Session {
  const unsupported = 'Use individual movement on the match board for this action.';
  const useOrder = (a: Parameters<Session['act']>[0]) =>
    order &&
    boardOrder(a) &&
    (order.sequence ||
      (a.type !== 'move.start' && a.type !== 'move.step' && a.type !== 'move.end') ||
      (a.type === 'move.step' &&
        (!selected || Object.keys(a).some((k) => !['type', 'to'].includes(k)))) ||
      (a.type === 'move.end' && !selected) ||
      !!a.dtUnits);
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
      !useOrder(a) &&
      (!fields ||
        Object.keys(a).some((k) => !['type', 'decisionId', 'side', ...fields].includes(k)))
    )
      return unsupported;
    if (!useOrder(a) && a.type === 'move.end' && !selected?.path.length)
      return 'Plot a step or cancel the path.';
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
      if (useOrder(a)) return order!.append(a);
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
