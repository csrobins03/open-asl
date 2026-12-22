import { movementHex, specialOptions, movementOrder, endsSequence } from './specialMovement';
import type { Engine, GameState } from '@asl/engine';
import { moveState } from '@asl/rules';

interface Path {
  from: string;
  units: string[];
  path: string[];
  doubleTime: boolean;
  assault?: boolean;
}

// Only simulate the mover's own snapshot. Never ask the server about hypothetical paths.
export function previewPaths(engine: Engine, state: GameState, groups: Path[]) {
  return projectMovement(engine, state, groups).labels;
}

// Leave the edited group in motion so the normal move wheel can plot its next step.
export function projectMovement(
  engine: Engine,
  state: GameState,
  groups: Path[],
  editing?: number,
) {
  const mover = state.attacker;
  const labels: string[] = [];
  let uncertain = false;
  function act(type: string, fields = {}) {
    const d = engine.currentDecision(state);
    if (
      !d ||
      (type === 'defPass' ? d.kind !== 'firstFire' : d.kind !== 'phase' || d.owner !== mover)
    )
      throw Error();
    const a = { type, side: d.owner, decisionId: d.id, ...fields };
    const reason = engine.validate(state, a);
    if (reason) return String(reason);
    const next = engine.submit(state, a);
    if (next.events.some((e) => e.type === 'dice.rolled')) throw Error();
    state = next.state;
    return null;
  }
  function pass() {
    if (engine.currentDecision(state)?.kind === 'firstFire' && act('defPass')) throw Error();
  }
  for (const [index, g] of groups.entries()) {
    if (editing !== undefined && index > editing) break;
    if (uncertain) {
      labels.push('Check after earlier moves');
      continue;
    }
    let summary = '';
    let target = g.from;
    try {
      const active = moveState(engine.env(state));
      if (active && active.units.join() !== g.units.join()) throw Error();
      let error = active
        ? null
        : act('move.start', {
            units: g.units,
            doubleTime: g.doubleTime,
            ...(g.assault ? { assault: true } : {}),
          });
      for (const to of g.path) {
        if (error) break;
        target = to;
        if (state.hexMarkers[to]?.['residualFp']) throw Error();
        error = act('move.step', { to });
        if (error) break;
        const step = moveState(engine.env(state));
        if (!step) throw Error();
        const totals = new Set(g.units.map((id) => step.spent[id]));
        summary = [...totals].join(' / ') + ' MF spent';
        pass();
      }
      if (index !== editing && !error && moveState(engine.env(state))) {
        error = act('move.end');
        if (!error) pass();
      }
      if (error) {
        summary = target.slice(1) + ' · ' + error;
        uncertain = true;
      }
    } catch {
      summary = target.slice(1) + ' · Estimate unavailable';
      uncertain = true;
    }
    labels.push(summary);
  }
  return { labels, state: uncertain ? undefined : state };
}

export function previewSpecial(engine: Engine, state: GameState, commands: string[]) {
  const labels: string[] = [];
  const steps: { from: string; to: string }[] = [];
  const resumed: { offset: number; units: string[]; from: string }[] = [];
  try {
    for (const key of commands) {
      const option = movementOrder(engine, state, key);
      if (!option) throw Error();
      const action = option.action;
      const before = moveState(engine.env(state));
      const unit = action.unit ?? before?.units[0];
      const loc = typeof unit === 'string' ? state.pieces[unit]?.loc : undefined;
      const from = movementHex(loc);
      if (typeof action.to === 'string' && from) steps.push({ from, to: action.to });
      labels.push(specialLabel(option.fields, state));
      if (endsSequence(action.type)) {
        if (labels.length !== commands.length) throw Error();
        return { labels, steps, resumed, options: [], state, terminal: true };
      }
      const next = engine.submit(state, option.action);
      if (next.events.some((e) => e.type === 'dice.rolled')) throw Error();
      state = next.state;
      for (let i = 0; i < 24; i++) {
        const d = engine.currentDecision(state);
        if (d?.kind !== 'firstFire') break;
        state = engine.submit(state, { type: 'defPass', decisionId: d.id, side: d.owner }).state;
      }
      // The engine can resume a waiting part of a stack without move.start.
      // Its first order belongs at the split hex, with MF already spent.
      const after = moveState(engine.env(state));
      const fromHex = after?.hex ?? after?.off;
      if (before && after && fromHex && !after.units.some((id) => before.units.includes(id)))
        resumed.push({ offset: labels.length, units: after.units, from: fromHex });
    }
    return { labels, steps, resumed, options: specialOptions(engine, state), state };
  } catch {
    labels.push('Review required. Remove the last order or use individual movement.');
    return { labels, steps, resumed, options: [], state, invalid: true };
  }
}

export function specialLabel(fields: Record<string, unknown>, state?: GameState) {
  const { type, ...args } = fields;
  const names: Record<string, string> = {
    'vmove.ce': args.ce ? 'Crew Exposed' : 'Button Up',
    'vmove.turn': 'Change VCA',
    'vmove.turret': 'Change TCA',
    'vmove.delay': 'Delay',
    'vmove.bff': 'Bounding First Fire',
    'vmove.bffMg': 'Bounding First Fire (MG)',
    'move.split': 'Wait here',
    'move.stopUnits': 'Stop here',
    'move.smoke': 'Smoke',
    'move.recover': 'Recover',
    'move.drop': 'Drop',
    'move.end': 'End move',
    'move.start': 'Move',
    'move.step': 'Enter',
  };
  const label =
    names[String(type)] ?? String(type).replace('vmove.', 'Vehicle ').replace('banzai.', 'Banzai ');
  const format = (v: unknown): string =>
    Array.isArray(v)
      ? v.map(format).join(', ')
      : v && typeof v === 'object'
        ? Object.values(v).map(format).join(' ')
        : typeof v === 'string' && state?.pieces[v]
          ? state.pieces[v].defId.split('.').at(-1)!
          : String(v).replace(/^[a-z]([A-Z]{1,2}\d+)$/, '$1');
  return [
    label,
    ...Object.entries(args)
      .filter(([key, v]) => key !== 'ce' && v !== false)
      .map(([k, v]) =>
        k === 'doubleTime'
          ? 'CX'
          : k === 'mp'
            ? format(v) + ' MP'
            : k === 'assault'
              ? 'Assault'
              : format(v),
      ),
  ].join(' · ');
}
