import { boardOrder } from '@asl/content';
import type { Session } from '../game/session';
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
  if (notice) return { pending: true, autoOpen: state.attacker === seat, label: labels[notice] };
  if (state.attacker === seat && decision?.kind === 'phase' && decision.owner === seat)
    return { pending: false, autoOpen: true, label: 'Build movement queue' };
}

export type MovementView = 'queue' | 'board' | 'individual';

// Daily movement uses queue withdrawal. A manual Rally finish has its own undo.
export function matchControls(
  match: Pick<MatchDoc, 'pace'>,
  entry: ReturnType<typeof movementEntry>,
  view: MovementView | undefined,
  act: Session['act'],
  undo: Pick<Session, 'canUndo' | 'askUndo'>,
  openQueue: (action: Parameters<Session['act']>[0]) => void,
): Pick<Session, 'canUndo' | 'askUndo' | 'act' | 'undoLabel'> {
  if (match.pace !== 'daily') return { act, canUndo: undo.canUndo, askUndo: undo.askUndo };
  if (!entry && undo.canUndo)
    return { act, canUndo: true, askUndo: undo.askUndo, undoLabel: 'Reopen Rally' };
  if (entry?.pending) return { act: () => 'Finish the movement exchange first.', canUndo: false };
  if (!entry || view === 'individual') return { act, canUndo: false };
  return {
    canUndo: false,
    act(action) {
      if (action.type === 'endPhase') return act(action);
      if (!boardOrder(action)) return 'Use individual movement on the match board for this action.';
      openQueue(action);
      return null;
    },
  };
}
