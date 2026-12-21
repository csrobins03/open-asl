import type { GameState, GameEvent } from '@asl/engine';

// Instructions belong to the mover. They never alter an engine decision.
export interface Handoff {
  reveal: boolean;
  break: boolean;
  pin: boolean;
  elimination: boolean;
  fire: boolean;
  residual: boolean;
  minimumFP: number;
}
export const defaultHandoff: Handoff = {
  reveal: true,
  break: true,
  pin: false,
  elimination: true,
  fire: false,
  residual: true,
  minimumFP: 1,
};
export const immediateHandoff: Handoff = { ...defaultHandoff, fire: true, pin: true };
export function parseHandoff(value: unknown): Handoff {
  const raw = value as Handoff;
  const settings = { ...defaultHandoff };
  for (const key of ['reveal', 'pin', 'break', 'elimination', 'fire', 'residual'] as const) {
    if (typeof raw?.[key] !== 'boolean') throw Error('Invalid handoff setting');
    settings[key] = raw[key];
  }
  if (!Number.isSafeInteger(raw.minimumFP) || raw.minimumFP < 1 || raw.minimumFP > 36)
    throw Error('Invalid residual threshold');
  settings.minimumFP = raw.minimumFP;
  return settings;
}
// The submitted position stays fixed through every defender decision in this queue.
export function pauseBefore(state: GameState, to: string, settings: Handoff, submitted: GameState) {
  const fp = state.hexMarkers[to]?.['residualFp'];
  const known = submitted.hexMarkers[to]?.['residualFp'];
  return (
    settings.residual &&
    typeof fp === 'number' &&
    fp >= settings.minimumFP &&
    fp > (typeof known === 'number' ? known : 0)
  );
}
export function movementOutcome(
  state: GameState,
  units: string[],
  events: GameEvent[],
  fired: boolean,
  settings: Handoff,
) {
  const reasons: string[] = [];
  if (settings.fire && fired) reasons.push('Fire');
  if (
    settings.reveal &&
    events.some(
      (e) =>
        e.type === 'sk2.hip.revealed' ||
        e.type === 'sk2.hip.unitRevealed' ||
        e.type === 'sk4.concealment.lost' ||
        e.type.endsWith('.revealed'),
    )
  )
    reasons.push('Hidden information revealed');
  const mobile = units.filter((id) => {
    const p = state.pieces[id];
    if (!p || p.loc.kind === 'eliminated') {
      if (settings.elimination) reasons.push('Eliminated');
      return false;
    }
    if (p.tags['broken'] || p.tags['pinned']) {
      if (settings.break && p.tags['broken']) reasons.push('Broken');
      if (settings.pin && p.tags['pinned']) reasons.push('Pinned');
      return false;
    }
    return true;
  });
  return { mobile, reason: [...new Set(reasons)].join(' · ') };
}
