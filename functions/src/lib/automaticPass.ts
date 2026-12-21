import type { Action, Engine, GameState, Transition } from '@asl/engine';
import { queueExercise, rulesetFor } from '@asl/content';
import { defOf, isWeaponDef, secretsInPlay } from '@asl/rules';

// Audited together with the Starter Kit menus. A runtime upgrade requires another audit.
export const reviewedRuntime = '8c38f341df8e4bcea0f1f2aac11ec1e65e6123c475110d04fb7838e073b32eba';
export const emptyRallyReason = 'No legal Rally action';
const versions = new Map(
  ['sk1', 'sk2', 'sk3', 'sk4'].map((kit) => [
    'asl-' + kit,
    rulesetFor(queueExercise(kit).scenario).versionHash,
  ]),
);

// Starter Kit §3.1. legalActions omits player-composed actions, including transfers.
export function emptyRally(engine: Engine, state: GameState): Action | undefined {
  const d = engine.currentDecision(state);
  if (
    state.result ||
    state.phase !== 'RPh' ||
    d?.kind !== 'phase' ||
    versions.get(engine.ruleset.id) !== engine.ruleset.versionHash ||
    secretsInPlay(state)
  )
    return;
  const choices = engine.legalActions(state, d.owner);
  const end = choices[0];
  if (choices.length !== 1 || end?.type !== 'endPhase' || engine.validate(state, end)) return;
  const possible = (type: string, fields: Record<string, string>) =>
    !engine.validate(state, { type, side: d.owner, decisionId: d.id, ...fields });
  const all = Object.values(state.pieces);
  const weapons = all.filter((p) => isWeaponDef(defOf(engine, p)));
  for (const p of all) {
    if (p.side !== d.owner || p.loc.kind !== 'hex' || isWeaponDef(defOf(engine, p))) continue;
    if (possible('rally.dmKeep', { unit: p.id }) || possible('rally.dmRemove', { unit: p.id }))
      return;
    for (const w of weapons) {
      if (w.loc.kind === 'hex' && possible('rally.recover', { unit: p.id, sw: w.id })) return;
      if (
        w.loc.kind === 'held' &&
        (w.loc.by === p.id
          ? possible('rally.repair', { unit: p.id, sw: w.id })
          : possible('rally.transfer', { to: p.id, sw: w.id }))
      )
        return;
    }
  }
  return end;
}

export function automaticPasses(engine: Engine, state: GameState, runtime?: string) {
  const steps: { action: Action; transition: Transition }[] = [];
  if (runtime !== reviewedRuntime) return steps;
  // At most one finish per seat. Never guess at a mandatory decision.
  for (let i = 0; i < 2; i++) {
    try {
      const action = emptyRally(engine, state);
      if (
        !action ||
        steps.some(
          (s) => s.action.side === action.side || s.action.decisionId === action.decisionId,
        )
      )
        break;
      const transition = engine.submit(state, action);
      if (transition.state.result || transition.events.some((e) => e.type === 'dice.rolled')) break;
      steps.push({ action, transition });
      state = transition.state;
    } catch {
      break;
    }
  }
  return steps;
}
