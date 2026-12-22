import type { Action, Engine, GameState, Transition } from '@asl/engine';
import { defOf, isWeaponDef } from '@asl/rules';
import { rallyFields, rallyHex, type SavedRally } from '@asl/content';
import { automaticPasses, reviewedRuntime } from './automaticPass';

export function executeRally(
  engine: Engine,
  state: GameState,
  side: string,
  plan: SavedRally,
  note?: (offset: number, text: string) => void,
) {
  const steps: { action: Action; transition: Transition }[] = [];
  if (
    plan.target !== String(state.turn) ||
    plan.runtime !== reviewedRuntime ||
    state.attacker === side
  )
    return steps;
  for (const [index, { type, ids, hex }] of plan.orders.entries()) {
    const report = (reason: string) =>
      note?.(steps.length, 'Rally order ' + (index + 1) + ' at ' + hex + ' · ' + reason);
    const pause = () => {
      report('Paused for manual review');
      return steps;
    };
    const d = engine.currentDecision(state);
    if (state.result || state.phase !== 'RPh' || d?.kind !== 'phase' || d.owner !== side)
      return pause();
    const pieces = ids.map((id) => state.pieces[id]);
    // An absent record is ambiguous. Only explicit losses can safely be skipped.
    const lost = pieces.find((p) => p && (p.loc.kind === 'eliminated' || p.tags['wreck']));
    if (lost && lost.side === side) {
      const def = defOf(engine, lost);
      const reason = isWeaponDef(def)
        ? 'Weapon destroyed'
        : def.kind === 'leader'
          ? 'Leader eliminated'
          : 'Unit eliminated';
      report('Skipped · ' + reason + ' (' + lost.defId + ')');
      continue;
    }
    if (
      !ids.every((id, i) => {
        if (type === 'vehicle.repair' && i === 1 && id === 'ma') return true;
        const p = pieces[i];
        return (
          p &&
          rallyHex(state, id) === hex &&
          (p.side === side || (type === 'rally.recover' && i === 1 && p.loc.kind === 'hex'))
        );
      })
    )
      return pause();
    const first = pieces[0]!;
    if (type === 'rally.transfer' && first.loc.kind === 'held' && first.loc.by === ids[1]) {
      report('Skipped · Weapon already held by recipient');
      continue;
    }
    if (type === 'rally.rally' || type === 'rally.selfRally') {
      const unit = type === 'rally.rally' ? pieces[1]! : first;
      if (!unit.tags['broken']) {
        report('Skipped · ' + unit.defId + ' is no longer broken');
        continue;
      }
    }
    if (type === 'rally.repair' || type === 'vehicle.repair') {
      const weapon = type === 'vehicle.repair' && ids[1] === 'ma' ? first : pieces[1]!;
      if (weapon.tags['maDisabled'] || weapon.tags['mgDisabled']) {
        report('Skipped · Weapon disabled');
        continue;
      }
      if (!weapon.tags['malf']) {
        report('Skipped · ' + weapon.defId + ' needs no repair');
        continue;
      }
    }
    const fields =
      type === 'rally.recombine'
        ? { units: ids.slice(0, 2), leader: ids[2] }
        : Object.fromEntries(rallyFields[type].map((field, i) => [field, ids[i]]));
    const action = { type, side, decisionId: d.id, ...fields };
    try {
      if (engine.validate(state, action)) return pause();
      const transition = engine.submit(state, action);
      if (transition.state.result) return pause();
      steps.push({ action, transition });
      state = transition.state;
    } catch {
      return pause();
    }
  }
  const decision = engine.currentDecision(state);
  if (
    !plan.finish ||
    (!plan.orders.length && plan.finish !== 'done') ||
    state.result ||
    state.phase !== 'RPh' ||
    decision?.kind !== 'phase' ||
    decision.owner !== side
  )
    return steps;
  if (plan.finish === true) {
    steps.push(...automaticPasses(engine, state, plan.runtime));
    return steps;
  }
  // The player chose Done in advance. Respect the same blockers as manual Done.
  const action = { type: 'endPhase', side, decisionId: decision.id };
  try {
    if (engine.validate(state, action)) return steps;
    const transition = engine.submit(state, action);
    if (!transition.state.result) steps.push({ action, transition });
  } catch {
    note?.(steps.length, 'Could not finish Rally. Continue manually.');
  }
  return steps;
}
