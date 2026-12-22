import type { Engine, GameState, Action, LoggedEvent } from '@asl/engine';
import { moveState } from '@asl/rules';
import {
  movementHex,
  boardOrder,
  validCommands,
  projectMovement,
  previewSpecial,
} from '@asl/content';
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

// Only split inside an existing command list. An already separated branch
// keeps its identity on refresh and never gets a second start declaration.
export function splitResumedOrders(
  groups: Group[],
  resumed: ReturnType<typeof previewSpecial>['resumed'],
) {
  if (!resumed.length) return groups;
  let offset = 0;
  return groups.flatMap((group) => {
    const commands = group.commands;
    if (!commands) return [group];
    const start = offset;
    offset += commands.length;
    const branches: Group[] = [];
    let current = group;
    let first = 0;
    for (const branch of resumed) {
      if (branch.offset <= start || branch.offset >= offset) continue;
      const end = branch.offset - start;
      branches.push({ ...current, commands: commands.slice(first, end) });
      first = end;
      current = {
        id: crypto.randomUUID(),
        from: branch.from,
        units: branch.units,
        doubleTime: false,
        path: [],
        commands: commands.slice(first),
      };
    }
    return [...branches, current];
  });
}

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
      const from = movementHex(loc);
      if (!from) return unsupported;
      return change({
        id: crypto.randomUUID(),
        from,
        units,
        path: [],
        doubleTime: !!a.doubleTime,
        ...(a.assault ? { assault: true } : {}),
      });
    },
  };
}

export type BoardMove = { count: number; action: Parameters<Session['act']>[0] };

// The match board shows the confirmed position. Replace the mover's private
// intentions at that point, never append a second start after its old route.
export function replaceBoardMove(
  engine: Engine,
  board: GameState,
  groups: Group[],
  action: BoardMove['action'],
): { groups: Group[]; editing: string; original?: Group } | string {
  const moving = moveState(engine.env(board));
  const units =
    moving?.units ??
    (action.units as string[] | undefined) ??
    (typeof action.vehicle === 'string' ? [action.vehicle] : []);
  const loc = board.pieces[units[0]!]?.loc;
  const from = movementHex(loc);
  if (!boardOrder(action) || !from) return 'Choose a unit to start movement.';
  // A new stack can combine units that were previously queued separately.
  // Keep their earliest slot, and leave other members on their own routes.
  const matches = groups.filter((g) => g.units.some((id) => units.includes(id)));
  const previous = matches[0];
  const index = previous ? groups.indexOf(previous) : moving ? 0 : groups.length;
  const earlier = groups.slice(0, index);
  const later: Group[] = [];
  let original = matches.length === 1 ? previous : undefined;
  for (const group of groups.slice(index)) {
    if (!matches.includes(group)) {
      later.push(group);
      continue;
    }
    const left = group.units.filter((id) => !units.includes(id));
    if (!left.length) continue;
    original = undefined;
    const retained = {
      ...group,
      id: group === previous ? crypto.randomUUID() : group.id,
      units: left,
    };
    if (group.commands) {
      // A path converted for a mixed queue can be split exactly like a plain
      // path. Don't silently reassign a weapon, split or Smoke attempt.
      const [start, ...tail] = group.commands;
      const first = JSON.parse(start!);
      if (
        first.type !== 'move.start' ||
        first.dtUnits ||
        tail.some((key) => {
          const order = JSON.parse(key);
          return !(order.type === 'move.end' || (order.type === 'move.step' && !order.units));
        })
      )
        return 'Edit the split stack in the queue before changing its units.';
      retained.commands = [JSON.stringify({ ...first, units: left }), ...tail];
    }
    later.push(retained);
  }
  const id = previous?.id ?? crypto.randomUUID();
  const fresh: Group = { id, from, units, path: [], doubleTime: false };
  if (!groups[0]?.commands && action.type === 'move.start' && !action.dtUnits) {
    const replacement = {
      ...fresh,
      doubleTime: !!action.doubleTime,
      ...(action.assault ? { assault: true } : {}),
    };
    const prefix = [...earlier, replacement];
    const preview = projectMovement(engine, board, prefix, index);
    if (!preview.state) return preview.labels[index] || 'Review the earlier moves first.';
    return { groups: [...prefix, ...later], editing: id, original };
  }
  const next = appendOrder([...earlier, ...later], undefined, false, action, fresh);
  if (!next) return 'Cannot add this order.';
  next.splice(index, 0, next.pop()!);
  const preview = previewSpecial(
    engine,
    board,
    next.slice(0, index + 1).flatMap((g) => g.commands!),
  );
  if (preview.invalid) return 'Review the earlier orders first.';
  const finished = action.type === 'move.end' || action.type === 'vmove.end';
  return { groups: next, editing: !finished && later.length ? id : '' };
}
