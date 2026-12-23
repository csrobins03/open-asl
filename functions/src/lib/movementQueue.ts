import type { Action, Engine, GameState, LoggedEvent } from '@asl/engine';
import { isWreck, moveState, secretsInPlay } from '@asl/rules';
import {
  movementHex,
  movementOrder,
  endsSequence,
  specialHex,
  validCommands,
  MOVEMENT_QUEUE_BYTES,
  immediateHandoff,
  parseHandoff,
  pauseBefore,
  movementOutcome,
  type Handoff,
} from '@asl/content';
import type { Response, Frame, Group, Journal, Schedule, Transition } from './correspondence';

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
  check(Buffer.byteLength(JSON.stringify(raw)) <= MOVEMENT_QUEUE_BYTES);
  return raw.map(({ id, units, path, from, doubleTime, assault, commands }: Group) => {
    check(token(id) && !seen.has(id) && token(from) && typeof doubleTime === 'boolean');
    check(assault === undefined || (typeof assault === 'boolean' && !commands));
    seen.add(id);
    check(
      Array.isArray(units) &&
        units.length &&
        units.length <= 12 &&
        units.every(token) &&
        new Set(units).size === units.length,
    );
    check(Array.isArray(path) && path.every(token));
    if (commands !== undefined) {
      check(!path.length && !doubleTime && validCommands(commands));
      return { id, units, path, from, doubleTime, commands };
    }
    return { id, units, path, from, doubleTime, ...(assault ? { assault } : {}) };
  });
}

// A special sequence is one private group. Re-evaluate the next segment only after
// the defender answers, so a changed position cannot execute stale vehicle orders.
function segment({ engine, state }: Game, g: Group, handoff: Handoff, submitted: GameState) {
  const actions: Action[] = [];
  let hex = g.from;
  for (const key of g.commands!) {
    const option = movementOrder(engine, state, key);
    check(option && state.phase === 'MPh');
    const { action } = option;
    const moving = moveState(engine.env(state));
    if (action.type.startsWith('vmove.') || (action.type === 'move.step' && moving?.vehicle)) {
      const vehicle = action.vehicle ?? moving?.units[0];
      check(g.units.length === 1 && g.units[0] === vehicle);
    }
    // A step carries no stack ID. After editing a returned queue, never let a
    // detached suffix spend movement for whichever stack happens to be active.
    if (action.type.startsWith('move.') && !moving?.vehicle) {
      if (action.type === 'move.start') check(!actions.length);
      if (!actions.length) {
        const units = action.type === 'move.start' ? action.units : moving?.units;
        check(Array.isArray(units) && units.length === g.units.length);
        check(
          g.units.every((id, i) => {
            const loc = state.pieces[id]?.loc;
            return units[i] === id && movementHex(loc) === g.from;
          }),
        );
      }
    }
    if (endsSequence(action.type)) check(actions.length + 1 === g.commands!.length);
    hex = specialHex(action, state, hex);
    if (action.to) check(!pauseBefore(state, hex, handoff, submitted));
    const next = engine.submit(state, action);
    state = next.state;
    actions.push(action);
    const d = engine.currentDecision(state);
    check(d && !state.result);
    if (d.kind === 'firstFire') {
      check(engine.legalActions(state, d.owner).every(isDefense));
      const location = moveState(engine.env(state))?.hex;
      check(location);
      const frame: Frame = {
        group: 0,
        actions,
        hex: location,
        offset: actions.length,
        ended: actions.length === g.commands!.length,
      };
      return { frame, actions };
    }
    if (endsSequence(action.type)) return { actions, state };
    check(!next.events.some((e) => e.type === 'dice.rolled'));
    check(!movementOutcome(state, g.units, next.events, false, handoff).reason);
  }
  return { actions, state };
}

// Cut the simulated all-pass line immediately before each First Fire decision.
// After each answer, continuation rebuilds the suffix against the actual position.
export function planMovement(
  { engine, state }: Game,
  mover: string,
  raw: unknown,
  instructions: unknown = immediateHandoff,
) {
  const handoff = parseHandoff(instructions);
  const submitted = state;
  const groups = parseGroups(raw);
  check(
    state.phase === 'MPh' &&
      state.attacker === mover &&
      ['asl-sk1', 'asl-sk2', 'asl-sk3', 'asl-sk4'].includes(engine.ruleset.id),
  );
  const frames: Frame[] = [];
  if (groups.some((g) => g.commands)) {
    check(groups.every((g) => g.commands));
    const tail: Action[] = [];
    for (const [group, g] of groups.entries()) {
      const result = segment({ engine, state }, g, handoff, submitted);
      tail.push(...result.actions);
      if (result.frame) {
        frames.push({ ...result.frame, group, actions: tail.splice(0) });
        break;
      }
      state = result.state!;
      if (endsSequence(result.actions.at(-1)!.type)) {
        check(group === groups.length - 1);
        break;
      }
    }
    const schedule: Schedule = { handoff, frames, tail, volley: [] };
    return { groups, schedule };
  }
  // Never validate the unseen suffix against hidden units or future dice.
  const incremental =
    groups.reduce((n, g) => n + 2 * g.path.length + 3, 0) > MAX_ACTIONS - 12 ||
    !!secretsInPlay(state) ||
    groups.some((g) => g.path.some((h) => state.hexMarkers[h]?.['residualFp']));
  const events: LoggedEvent[] = [];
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
    check(!next.state.result);
    events.push(...next.events);
    state = next.state;
    actions.push(action);
  }
  for (const [group, g] of groups.entries()) {
    for (const id of g.units) {
      const loc = state.pieces[id]?.loc;
      check(movementHex(loc) === g.from);
    }
    const active = moveState(engine.env(state));
    if (active)
      check(
        group === 0 &&
          active.doubleTime === g.doubleTime &&
          !!active.assault === !!g.assault &&
          JSON.stringify(active.units) === JSON.stringify(g.units),
      );
    else {
      check(g.path.length);
      act('move.start', {
        units: g.units,
        doubleTime: g.doubleTime,
        ...(g.assault ? { assault: true } : {}),
      });
    }
    for (let i = 0; i <= g.path.length; i++) {
      const to = g.path[i];
      if (to) {
        check(!pauseBefore(state, to, handoff, submitted));
        act('move.step', { to });
      } else if (moveState(engine.env(state))) act('move.end');
      else break;
      if (engine.currentDecision(state)?.kind === 'firstFire') {
        const choices = engine.legalActions(state, engine.currentDecision(state)!.owner);
        check(choices.every(isDefense));
        frames.push({
          actions: actions.slice(),
          group,
          offset: to ? i + 1 : i,
          hex: to ?? g.path.at(-1) ?? g.from,
          ended: !to,
        });
        if (incremental || events.some((e) => e.type === 'dice.rolled'))
          return { groups, schedule: { handoff, frames, volley: [], tail: [] } as Schedule };
        act('defPass');
        actions = [];
        events.length = 0;
      } else {
        // Random or revealing movement without a defense window requires single play.
        check(
          !events.some((e) => e.type === 'dice.rolled') &&
            !movementOutcome(state, g.units, events, false, handoff).reason,
        );
      }
    }
  }
  const last = engine.currentDecision(state);
  check(last?.owner === mover && last.kind === 'phase' && !moveState(engine.env(state)));
  // Only the unopposed tail can be written directly on submission.
  check(actions.length <= MAX_ACTIONS);
  const schedule: Schedule = { handoff, frames, tail: actions, volley: [] };
  return { groups, schedule };
}

export function provisional(j: Journal, side: string) {
  const x = j.exchange;
  if (!x?.opened) return [];
  if (side === x.mover)
    return x.responses.slice(x.published ?? 0, x.revealed).flatMap((r) => r.actions);
  check(side === x.defender && x.schedule);
  const frame = x.prompt
    ? (x.schedule.current ?? x.schedule.frames[x.responses.length])
    : undefined;
  return [
    ...x.responses.slice(x.published ?? 0).flatMap((r) => r.actions),
    ...(frame?.actions ?? []),
    ...x.schedule.volley,
  ].slice(x.recordedInFrame ?? 0);
}

const isDefense = (a: Action) =>
  [
    'defPass',
    'defFire',
    'defRofDecline',
    'defFire.ordnance',
    'defFire.pf',
    'reactionFire',
    'defSmoke',
    'defMotion',
    'defMotion.turn',
    'defMotion.turret',
    'defMotion.done',
    'conceal.drop',
  ].includes(a.type);
export function fireOptions({ engine, state }: Game, side: string) {
  const d = engine.currentDecision(state);
  check(
    d?.owner === side &&
      (d.kind === 'firstFire' || d.kind === 'rofResidual' || d.kind === 'motionFacing'),
  );
  return engine.legalActions(state, side).filter(isDefense);
}

// The engine owns stack membership, including replacements and stopped counters.
function remainder(engine: Engine, state: GameState, groups: Group[], frame: Frame) {
  const remaining = groups.slice(frame.group + 1);
  const active = moveState(engine.env(state));
  const g = groups[frame.group]!;
  if (g.commands) {
    // Never carry a destroyed vehicle's unqualified turn, stop or step onto
    // another vehicle. A split stack continues with the engine's survivors.
    const mobile = active?.units.some((id) => {
      const p = state.pieces[id];
      return p && p.loc.kind !== 'eliminated' && !isWreck(p) && !p.tags.broken && !p.tags.pinned;
    });
    const impulse = frame.actions.some((a) => a.type.startsWith('banzai.'));
    if (!frame.ended && (mobile || impulse)) {
      remaining.unshift({
        ...g,
        units: active?.units.length ? active.units : g.units,
        from: active?.hex ?? active?.off ?? frame.hex,
        commands: g.commands.slice(frame.offset),
      });
    }
    return remaining;
  }
  if (!frame.ended && active?.units.length)
    remaining.unshift({
      ...g,
      units: active.units,
      from: frame.hex,
      path: g.path.slice(frame.offset),
    });
  return remaining;
}

function movementLabel(hex: string, actions: Action[], group: Group) {
  return actions.some(
    (a) =>
      a.type === 'move.start' &&
      a['doubleTime'] &&
      Array.isArray(a['units']) &&
      a['units'].some((id) => group.units.includes(id)),
  )
    ? hex + ' · CX at ' + group.from
    : hex;
}

// Walk only to the next actual interrupt. Never replay an assumed pass after a shot.
// Keep each unopposed expenditure separately reviewable by the mover.
function continuation(
  engine: Engine,
  state: GameState,
  submitted: GameState,
  groups: Group[],
  first: Response,
  settings: Handoff,
) {
  const unopposed: Response[] = [];
  let last = first;
  function stop(reason: string) {
    last.moverText += ' · ' + reason;
    return { unopposed, nextPrompt: null };
  }
  while (last.remaining?.length) {
    const g = last.remaining[0]!;
    if (g.commands) {
      try {
        const group = groups.findIndex((r) => r.id === g.id);
        const { frame, actions, state: after } = segment({ engine, state }, g, settings, submitted);
        if (frame) {
          frame.group = group;
          frame.offset += groups[group]!.commands!.length - g.commands.length;
          return { unopposed, nextFrame: frame, nextPrompt: frame.hex };
        }
        const text = endsSequence(actions.at(-1)!.type)
          ? 'Order resolved · Review result'
          : 'Completed movement orders';
        state = after!;
        last = { actions, remaining: last.remaining.slice(1), moverText: text, defenderText: text };
        unopposed.push(last);
        if (endsSequence(actions.at(-1)!.type)) return { unopposed, nextPrompt: null };
        continue;
      } catch {
        return stop('Review remaining movement orders');
      }
    }
    const group = groups.findIndex((r) => r.id === g.id);
    const to = g.path[0];
    if (
      !g.units.every((id) => {
        const loc = state.pieces[id]?.loc;
        return movementHex(loc) === g.from;
      })
    )
      return stop('Revise movement');
    if (to && pauseBefore(state, to, settings, submitted))
      return stop('Paused before residual fire at ' + to.slice(1) + ' · return threshold met');

    const actions: Action[] = [];
    const events: LoggedEvent[] = [];
    const act = (type: string, fields: Record<string, unknown> = {}) => {
      const d = engine.currentDecision(state);
      if (d?.owner !== state.attacker || d.kind !== 'phase') return false;
      const a = { type, side: d.owner, decisionId: d.id, ...fields };
      if (engine.validate(state, a)) return false;
      const t = engine.submit(state, a);
      actions.push(a);
      events.push(...t.events);
      state = t.state;

      return true;
    };
    if (
      !moveState(engine.env(state)) &&
      !act('move.start', {
        units: g.units,
        doubleTime: g.doubleTime,
        ...(g.assault ? { assault: true } : {}),
      })
    )
      return stop('Revise movement');
    if (!(to ? act('move.step', { to }) : act('move.end'))) return stop('Revise movement');
    const frame: Frame = {
      actions,
      group,
      offset: groups[group]!.path.length - g.path.length + (to ? 1 : 0),
      hex: to ?? g.from,
      ended: !to,
    };
    const d = engine.currentDecision(state);
    if (d?.kind === 'firstFire' && d.owner !== state.attacker) {
      if (!engine.legalActions(state, d.owner).every(isDefense))
        return stop('Individual decision required');
      return { unopposed, nextPrompt: frame.hex, nextFrame: frame };
    }
    if (!d || state.result) return stop('Individual decision required');
    const { reason } = movementOutcome(state, g.units, events, false, settings);
    const text =
      movementLabel(frame.hex, actions, g) + (to ? ' · No First Fire opportunity' : ' · Move over');
    last = {
      actions,
      remaining: remainder(engine, state, groups, frame),
      defenderText: text,
      moverText: text,
    };
    unopposed.push(last);
    if (reason) return stop(reason);
    if (d.owner !== state.attacker || d.kind !== 'phase')
      return stop('Individual decision required');
  }
  return { unopposed, nextPrompt: null };
}

export function canHandBack(volley: Action[]) {
  return volley.some((a) => a.type !== 'defPass');
}

export function respond(
  game: Game,
  j: Journal,
  side: string,
  choice: number | Partial<Action>,
  handBack = false,
  submitted = game.state,
): Transition {
  const x = j.exchange;
  check(x?.opened && x.prompt && x.schedule && side === x.defender);
  const { frames, volley, handoff = immediateHandoff } = x.schedule;
  const frame = x.schedule.current ?? frames[x.responses.length]!;
  const { engine } = game;
  const prefix = x.responses.slice(x.published ?? 0).flatMap((r) => r.actions);
  let state = prefix.reduce((s, a) => engine.submit(s, a).state, game.state);
  const events: LoggedEvent[] = [];
  const group = x.groups[frame.group]!;
  const actions = [...frame.actions, ...volley];
  function apply(a: Action) {
    const t = engine.submit(state, a);
    events.push(...t.events);
    state = t.state;
  }
  frame.actions.forEach(apply);
  const units = moveState(engine.env(state))?.units ?? group.units;
  const defenseStart = events.length;
  volley.forEach(apply);
  let action: Action | undefined;
  if (typeof choice === 'number') {
    check(Number.isSafeInteger(choice));
    action = fireOptions({ engine, state }, side)[choice];
  } else {
    // The board can compose a fire group outside the exercise's enumerated examples.
    // Like Live, bind the declaration to the authoritative decision before submit.
    const decision = engine.currentDecision(state);
    check(
      decision?.owner === side &&
        ['firstFire', 'rofResidual', 'motionFacing'].includes(decision.kind),
    );
    check(
      choice &&
        typeof choice.type === 'string' &&
        !('__recording' in choice) &&
        JSON.stringify(choice).length <= 8192,
    );
    action = { ...choice, type: choice.type, side, decisionId: decision.id };
    check(isDefense(action));
  }
  check(action && (!handBack || (action.type === 'defPass' && canHandBack(volley))));
  apply(action);
  actions.push(action);
  const d = engine.currentDecision(state);
  check(d && !state.result);
  if (
    (d.kind === 'firstFire' || d.kind === 'rofResidual' || d.kind === 'motionFacing') &&
    d.owner === side
  ) {
    // A Banzai impulse can advance straight to another hex's First Fire window.
    if (action.type === 'defPass') {
      const prompt = moveState(engine.env(state))?.hex;
      check(d.kind === 'firstFire' && prompt && x.groups[frame.group]?.commands);
      return { kind: 'shot', action, prompt, handBack };
    }
    return { kind: 'shot', action };
  }
  const fired = [...volley, action].some(
    (a) => a.type.startsWith('defFire') || a.type === 'reactionFire',
  );
  const destroyed = units.some((id) => state.pieces[id] && isWreck(state.pieces[id]!));
  const reason =
    destroyed && handoff.elimination
      ? 'Vehicle destroyed'
      : movementOutcome(state, units, events, fired, handoff).reason;
  // A stopped subgroup can hand control to a waiting one during fire.
  // Its unspent orders (including End Move) must not follow the new movers.
  const resumed = events.slice(defenseStart).some((e) => e.type === 'sk1.move.waiting');
  const remaining = resumed
    ? x.groups.slice(frame.group + 1)
    : remainder(engine, state, x.groups, frame);
  const description = [...volley, action]
    .map((a) => {
      if (a.type === 'conceal.drop') return 'Dropped concealment';
      if (a.type === 'defMotion') return 'Motion attempt';
      if (a.type === 'defSmoke') return 'Smoke attempt';
      if (a.type === 'reactionFire' || a.type.startsWith('defFire')) return 'Fire';
      return '';
    })
    .filter(Boolean);
  const text =
    movementLabel(frame.hex, frame.actions, x.groups[frame.group]!) +
    (frame.actions.some((a) => endsSequence(a.type)) ? ' · Review result' : '') +
    (frame.actions.some((a) => a.type === 'move.end') ? ' · Move over' : '') +
    ' · ' +
    (description.join(' · ') || 'Pass');
  const response: Response = { actions, remaining, moverText: text, defenderText: text };
  handBack ||= !!x.schedule.handBack;
  if (reason || handBack || d.kind !== 'phase' || d.owner !== x.mover) {
    response.moverText +=
      ' · ' + (reason || (handBack ? 'Returned by defender' : 'Individual decision required'));
    return { kind: 'answer', response, nextPrompt: null };
  }
  return {
    kind: 'answer',
    response,
    ...continuation(engine, state, submitted, x.groups, response, handoff),
  };
}
