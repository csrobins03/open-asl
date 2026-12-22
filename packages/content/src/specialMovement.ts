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

// Leave room in the exchange journal for the recorded actions and results.
export const MOVEMENT_QUEUE_BYTES = 64 * 1024;

export function validCommands(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((k) => typeof k === 'string' && k.length > 0 && k.length <= 1024)
  );
}

// Entry hexes have coordinates before a unit crosses the board edge.
// Unplaced reinforcements and held equipment have no movement origin.
export function movementHex(loc?: GameState['pieces'][string]['loc']) {
  return loc?.kind === 'hex' || loc?.kind === 'offboard' ? loc.hex : undefined;
}

export function specialHex(action: Action, state: GameState, fallback: string) {
  const loc = state.pieces[String(action.unit ?? action.vehicle ?? action.leader)]?.loc;
  return String(action.to ?? action.hex ?? movementHex(loc) ?? fallback);
}

// Board declarations include choices the engine validates but does not enumerate,
// such as an arbitrary subgroup, a loose weapon or a specific Delay expenditure.
const boardFields: Record<string, string[]> = {
  'move.start': ['units', 'doubleTime', 'dtUnits', 'assault'],
  'move.step': ['to', 'units', 'declared', 'woods'],
  'move.split': ['units'],
  'move.stopUnits': ['units'],
  'move.end': [],
  'move.drop': ['sw'],
  'move.recover': ['unit', 'sw'],
  'move.smoke': ['unit', 'target', 'throws', 'loc'],
  'vmove.start': ['vehicle'],
  'vmove.begin': ['vehicle'],
  'vmove.stop': [],
  'vmove.turn': ['vca'],
  'vmove.turret': ['tca'],
  'vmove.delay': ['mp'],
  'vmove.ce': ['vehicle', 'ce'],
  'vmove.smoke': ['target'],
  'vmove.end': [],
  'vmove.bff': ['shot'],
  'vmove.bffMg': ['decl'],
};

export function boardOrder(fields: Record<string, unknown>) {
  const type = fields.type;
  if (typeof type !== 'string' || !Object.hasOwn(boardFields, type)) return false;
  return Object.keys(fields).every((k) => k === 'type' || boardFields[type]!.includes(k));
}

export function endsSequence(type: string) {
  return ['move.smoke', 'move.recover', 'vmove.smoke', 'vmove.bff', 'vmove.bffMg'].includes(type);
}

export function movementOrder(engine: Engine, state: GameState, key: string) {
  const d = engine.currentDecision(state);
  if (state.phase !== 'MPh' || d?.owner !== state.attacker || d.kind !== 'phase') return;
  const fields = JSON.parse(key);
  if (!fields || !boardOrder(fields))
    return specialOptions(engine, state).find((o) => o.key === key);
  const action: Action = { ...fields, side: d.owner, decisionId: d.id };
  if (!engine.validate(state, action)) return { action, fields, key };
}
