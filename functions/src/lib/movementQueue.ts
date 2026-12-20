import type { Action, Engine, GameState } from '@asl/engine';
import { moveState, secretsInPlay } from '@asl/rules';
import type { Frame, Group, Journal, Schedule, Transition } from './correspondence';

export interface Game {
  engine: Engine;
  state: GameState;
}
export const MAX_ACTIONS = 80;
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Unsupported movement queue');
}
const token = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;
function parseGroups(raw: unknown): Group[] {
  check(Array.isArray(raw) && raw.length > 0 && raw.length <= 12);
  const seen = new Set<string>();
  let steps = 0;
  return raw.map(({ id, units, path, from, doubleTime }: Group) => {
    check(token(id) && !seen.has(id) && token(from) && typeof doubleTime === 'boolean');
    seen.add(id);
    check(
      Array.isArray(units) &&
        units.length &&
        units.length <= 12 &&
        units.every(token) &&
        new Set(units).size === units.length,
    );
    check(Array.isArray(path) && path.length <= 24 && path.every(token));
    steps += path.length;
    check(steps <= 24);
    return { id, units, path, from, doubleTime };
  });
}

// Cut the simulated all-pass line immediately before each First Fire decision.
// Only passes can advance to another frame. Fire invalidates the entire suffix.
export function planMovement({ engine, state }: Game, mover: string, raw: unknown) {
  const groups = parseGroups(raw);
  check(state.phase === 'MPh' && state.attacker === mover && !secretsInPlay(state));
  const frames: Frame[] = [];
  let actions: Action[] = [];
  function act(type: string, fields: Record<string, unknown> = {}) {
    const d = engine.currentDecision(state);
    check(
      d &&
        (type === 'defPass'
          ? d.kind === 'firstFire' && d.owner !== mover
          : d.kind === 'phase' && d.owner === mover),
    );
    const action = { type, side: d.owner, decisionId: d.id, ...fields };
    const next = engine.submit(state, action);
    check(!next.state.result && !next.events.some((e) => e.type === 'dice.rolled'));
    state = next.state;
    actions.push(action);
  }
  for (const [group, g] of groups.entries()) {
    for (const id of g.units) {
      const loc = state.pieces[id]?.loc;
      check(loc?.kind === 'hex' && loc.hex === g.from);
    }
    const active = moveState(engine.env(state));
    if (active)
      check(
        group === 0 &&
          active.doubleTime === g.doubleTime &&
          JSON.stringify(active.units) === JSON.stringify(g.units),
      );
    else {
      check(g.path.length);
      act('move.start', { units: g.units, doubleTime: g.doubleTime });
    }
    for (let i = 0; i <= g.path.length; i++) {
      const to = g.path[i];
      if (to) {
        check(!state.hexMarkers[to]?.['residualFp']);
        act('move.step', { to });
      } else if (moveState(engine.env(state))) act('move.end');
      else break;
      if (engine.currentDecision(state)?.kind === 'firstFire') {
        const choices = engine.legalActions(state, engine.currentDecision(state)!.owner);
        check(choices.every((a) => a.type === 'defPass' || a.type === 'defFire'));
        frames.push({
          actions: actions.slice(),
          group,
          offset: to ? i + 1 : i,
          hex: to ?? g.path.at(-1) ?? g.from,
          ended: !to,
        });
        act('defPass');
        actions = [];
      }
    }
  }
  const last = engine.currentDecision(state);
  check(last?.owner === mover && last.kind === 'phase' && !moveState(engine.env(state)));
  // Leave room for the final defensive sequence in the bounded transaction.
  check(frames.reduce((n, f) => n + f.actions.length + 1, actions.length) <= MAX_ACTIONS - 12);
  const schedule: Schedule = { frames, tail: actions, volley: [] };
  return { groups, schedule };
}

export function provisional(j: Journal, side: string) {
  const x = j.exchange;
  if (!x?.opened) return [];
  if (side === x.mover) return x.responses.slice(0, x.revealed).flatMap((r) => r.actions);
  check(side === x.defender && x.schedule);
  const frame = x.prompt ? x.schedule.frames[x.responses.length] : undefined;
  return [
    ...x.responses.flatMap((r) => r.actions),
    ...(frame?.actions ?? []),
    ...x.schedule.volley,
  ];
}

export function fireOptions({ engine, state }: Game, side: string) {
  const d = engine.currentDecision(state);
  check(d?.owner === side && (d.kind === 'firstFire' || d.kind === 'rofResidual'));
  return engine
    .legalActions(state, side)
    .filter((a) => a.type === 'defFire' || a.type === 'defPass' || a.type === 'defRofDecline');
}

export function respond(game: Game, j: Journal, side: string, index: number): Transition {
  const x = j.exchange;
  check(x?.opened && x.prompt && x.schedule && side === x.defender && Number.isSafeInteger(index));
  const { frames, volley, tail } = x.schedule;
  const frame = frames[x.responses.length]!;
  const { engine } = game;
  const state = provisional(j, side).reduce((s, a) => engine.submit(s, a).state, game.state);
  const action = fireOptions({ engine, state }, side)[index];
  check(action);
  const after = engine.submit(state, action).state;
  const d = engine.currentDecision(after);
  check(d && !after.result);
  if ((d.kind === 'firstFire' || d.kind === 'rofResidual') && d.owner === side) {
    check(action.type !== 'defPass');
    return { kind: 'shot', action };
  }
  const fired = volley.length > 0 || action.type === 'defFire';
  const next = fired ? undefined : frames[x.responses.length + 1];
  const actions = [...frame.actions, ...volley, action];
  if (!next && !fired) actions.push(...tail);
  const remaining = x.groups.slice(frame.group + 1);
  const active = moveState(engine.env(after));
  const g = x.groups[frame.group]!;
  if (!frame.ended && active?.units.length)
    remaining.unshift({
      ...g,
      units: active.units,
      from: frame.hex,
      path: g.path.slice(frame.offset),
    });
  const text = frame.hex + ' · ' + (fired ? 'Fire' : 'Pass');
  return {
    kind: 'answer',
    nextPrompt: next?.hex ?? null,
    response: {
      actions,
      moverText: text,
      defenderText: text,
      remaining: next || fired ? remaining : [],
    },
  };
}
