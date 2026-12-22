import type { GameState, LoggedEvent } from '@asl/engine';

export interface OnlineStep {
  side: string;
  events: LoggedEvent[];
  at?: number;
  automatic: boolean;
}

// The server replays and verifies the exact action before accepting an undo.
export function rallyEndAt(
  state: GameState,
  side: string,
  last?: OnlineStep,
  previous?: OnlineStep,
) {
  if (
    !last ||
    last.at === undefined ||
    state.result ||
    last.events.some((e) => e.type === 'dice.rolled' || ('queuedRally' in e && e.queuedRally))
  )
    return;
  const manual = last.automatic ? previous : last;
  if (!manual || manual.automatic || manual.side !== side || manual.at !== last.at) return;
  if (
    last.automatic &&
    (last.side === side ||
      side !== state.attacker ||
      manual.events.some((e) => e.type === 'dice.rolled'))
  )
    return;
  if (state.phase === 'RPh' && state.attacker === side && state.decisions.at(-1)?.owner !== side)
    return last.at;
  if (
    state.phase === 'PFPh' &&
    last.events.some(
      (e) => e.type === 'turn.phaseEnded' && (e.payload as { phase: string }).phase === 'RPh',
    )
  )
    return last.at;
}
