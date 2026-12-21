import type { Action, Engine, GameState } from '@asl/engine';
import { moveState } from '@asl/rules';

const types = [
  'vmove.begin',
  'vmove.start',
  'vmove.stop',
  'vmove.turn',
  'vmove.turret',
  'vmove.end',
  'vmove.delay',
  'move.step',
  'banzai.declare',
  'banzai.step',
  'banzai.end',
  'banzai.window',
];

// Match a private instruction to a freshly generated legal action. Neither the simulated
// decision id nor a client-supplied side belongs in an executable recording.
export function specialOptions(engine: Engine, state: GameState) {
  const active = moveState(engine.env(state));
  return engine
    .legalActions(state, state.attacker, types)
    .filter((a) => a.type !== 'move.step' || active?.vehicle)
    .map((action) => {
      const { side, decisionId, ...fields } = action;
      const key = JSON.stringify(fields, Object.keys(fields).sort());
      return { key, fields, action };
    });
}

export function validCommands(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 24 &&
    value.every((k) => typeof k === 'string' && k.length > 0 && k.length <= 1024)
  );
}

export function specialHex(action: Action, state: GameState, fallback: string) {
  const loc = state.pieces[String(action.unit ?? action.vehicle ?? action.leader)]?.loc;
  return String(action.to ?? action.hex ?? (loc?.kind === 'hex' ? loc.hex : fallback));
}
