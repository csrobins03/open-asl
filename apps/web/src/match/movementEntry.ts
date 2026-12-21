import type { Decision, GameState } from '@asl/engine';
import type { MatchDoc, MovementNotice } from '@asl/platform';

const labels: Record<MovementNotice, string> = {
  sent: 'Movement sent · View or withdraw',
  opened: 'Defender reviewing · View queue',
  unopened: 'Review incoming movement',
  defend: 'Continue defensive review',
  waiting: 'Waiting for mover · View responses',
  review: 'Review movement responses',
  requested: 'Withdrawal requested · View queue',
  consent: 'Respond to withdrawal request',
  refused: 'Withdrawal declined · View queue',
};

export function movementEntry(
  match: MatchDoc,
  seat: string | null,
  state: GameState,
  decision?: Decision,
  notice?: MovementNotice | null,
) {
  if (
    !seat ||
    match.mode !== 'online' ||
    match.status !== 'active' ||
    match.model !== 'views' ||
    match.pace !== 'daily' ||
    match.competition !== 'friendly' ||
    !match.recording ||
    match.seed ||
    state.result ||
    state.phase !== 'MPh' ||
    !['asl-sk1', 'asl-sk2', 'asl-sk3', 'asl-sk4'].includes(state.rulesetId)
  )
    return;
  if (notice) return { pending: true, label: labels[notice] };
  if (state.attacker === seat && decision?.kind === 'phase' && decision.owner === seat)
    return { pending: false, label: 'Plan movement queue' };
}
