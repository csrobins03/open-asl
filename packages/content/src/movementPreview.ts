import { specialOptions } from './specialMovement';
import type { Engine, GameState } from '@asl/engine';
import { moveState } from '@asl/rules';

interface Path {
  from: string;
  units: string[];
  path: string[];
  doubleTime: boolean;
}

// Only simulate the mover's own snapshot. Never ask the server about hypothetical paths.
export function previewPaths(engine: Engine, state: GameState, groups: Path[]) {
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
  for (const g of groups) {
    if (uncertain) {
      labels.push('Check after earlier moves');
      continue;
    }
    const costs: string[] = [];
    let target = g.from;
    try {
      const active = moveState(engine.env(state));
      if (active && active.units.join() !== g.units.join()) throw Error();
      let error = active ? null : act('move.start', { units: g.units, doubleTime: g.doubleTime });
      for (const to of g.path) {
        if (error) break;
        target = to;
        if (state.hexMarkers[to]?.['residualFp']) throw Error();
        error = act('move.step', { to });
        if (error) break;
        const step = moveState(engine.env(state));
        if (!step) throw Error();
        costs.push(
          to +
            ' ' +
            g.units.map((id) => step.spent[id] + '/' + step.allowance[id]).join(', ') +
            ' MF',
        );
        pass();
      }
      if (!error && moveState(engine.env(state))) {
        error = act('move.end');
        if (!error) pass();
      }
      if (error) {
        costs.push(target + ' · ' + error);
        uncertain = true;
      }
    } catch {
      costs.push(target + ' · Requires individual review');
      uncertain = true;
    }
    labels.push(costs.join(' → '));
  }
  return labels;
}

export function previewSpecial(engine: Engine, state: GameState, commands: string[]) {
  const labels: string[] = [];
  try {
    for (const key of commands) {
      const option = specialOptions(engine, state).find((o) => o.key === key);
      if (!option) throw Error();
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
    return { labels, options: specialOptions(engine, state), state };
  } catch {
    labels.push('Review required. Remove the last order or use individual movement.');
    return { labels, options: [], state };
  }
}

export function specialLabel(fields: Record<string, unknown>) {
  const { type, ...args } = fields;
  return [
    String(type).replace('vmove.', 'Vehicle ').replace('banzai.', 'Banzai '),
    ...Object.entries(args).map(([k, v]) => k + ' ' + String(v)),
  ].join(' · ');
}
