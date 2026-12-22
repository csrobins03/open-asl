import { specialOptions } from './specialMovement';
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
  try {
    for (const key of commands) {
      const option = specialOptions(engine, state).find((o) => o.key === key);
      if (!option) throw Error();
      const action = option.action;
      const unit = action.unit ?? moveState(engine.env(state))?.units[0];
      const loc = typeof unit === 'string' ? state.pieces[unit]?.loc : undefined;
      if (typeof action.to === 'string' && loc?.kind === 'hex')
        steps.push({ from: loc.hex, to: action.to });
      labels.push(specialLabel(option.fields));
      const next = engine.submit(state, option.action);
      if (next.events.some((e) => e.type === 'dice.rolled')) throw Error();
      state = next.state;
      for (let i = 0; i < 24; i++) {
        const d = engine.currentDecision(state);
        if (d?.kind !== 'firstFire') break;
        state = engine.submit(state, { type: 'defPass', decisionId: d.id, side: d.owner }).state;
      }
    }
    return { labels, steps, options: specialOptions(engine, state), state };
  } catch {
    labels.push('Review required. Remove the last order or use individual movement.');
    return { labels, steps, options: [], state };
  }
}

export function specialLabel(fields: Record<string, unknown>) {
  const { type, ...args } = fields;
  return [
    String(type).replace('vmove.', 'Vehicle ').replace('banzai.', 'Banzai '),
    ...Object.entries(args).map(([k, v]) => k + ' ' + String(v)),
  ].join(' · ');
}
