import { HttpsError } from 'firebase-functions/v2/https';
import { Timestamp } from 'firebase-admin/firestore';
import type { Decision, Engine, GameState } from '@asl/engine';
import type { PresentationTiming, ScenarioDef } from '@asl/rules';
import { DEFAULT_PACE, PACES, WINDOW_CLOSE_GRACE_MS, WINDOW_LATENCY_MS, allowanceMs, availablePace, type Deadline, type MatchDoc, type Pace } from '@asl/platform';
import { newSk1Game } from '@asl/content';

export function requirePace(pace: unknown, competition?: string, ruleset?: string): Pace {
  if (pace === undefined || pace === null) return DEFAULT_PACE;
  const p = PACES.find((x) => x.id === pace);
  if (!p) throw new HttpsError('invalid-argument', 'Unknown pace.');
  if (!availablePace(p.id)) throw new HttpsError('unimplemented', `${p.name} games are not available yet: ${p.soon}.`);
  if (p.id === 'daily' && (competition !== 'friendly' || ruleset !== 'starter-kit'))
    throw new HttpsError('failed-precondition', 'Correspondence requires a friendly Starter Kit invitation.');
  return p.id;
}

/**
 * The clock for a decision, counted from now, or from a scheduled session's start while that is still to come. A window's
 * fixed wait begins at `shownAt` when later (once the screens have shown it, `presentationClock`), with the screens'
 * delivery allowance (`WINDOW_LATENCY_MS`) after it: the same for every window, so it tells neither side anything.
 */
export function deadlineFor(match: Pick<MatchDoc, 'pace' | 'clockFrom'>, decision: Decision, seq: number, at = Date.now(), shownAt = at): Deadline {
  const from = Math.max(decision.deadlineClass === 'window' ? Math.max(at, shownAt) + WINDOW_LATENCY_MS : at, match.clockFrom ? (match.clockFrom as Timestamp).toMillis() : 0);
  return { at: Timestamp.fromMillis(from + allowanceMs(match.pace, decision.deadlineClass)), class: decision.deadlineClass, side: decision.owner, seq };
}

/** The clock on a position: null once the game is over. `shownAt`: see `deadlineFor`. */
export function deadlineAfter(match: Pick<MatchDoc, 'pace' | 'clockFrom'>, engine: Engine, state: GameState, seq: number, shownAt?: number, at = Date.now()): Deadline | null {
  const d = state.result ? null : engine.currentDecision(state);
  return d ? deadlineFor(match, d, seq, at, shownAt ?? at) : null;
}

/**
 * The presentation clock of an online match (ASLRB A12.1 footnote 18, A14.2-A14.4): when every screen playing at Full has
 * shown the actions committed so far. Each screen plays an action's beats as it arrives, queued behind those still
 * playing; so does this clock, from the action's public events (`presentationMs`): the action starts at the later of the
 * commit and the end of the actions before it. `shownAt`: when the action's last event (a window it opens) is shown.
 * Never goes back: the previous end is read in the transaction that commits the action.
 */
export function presentationClock(playbackEnd: number | null | undefined, at: number, t: PresentationTiming): { playbackEnd: number; shownAt: number } {
  const start = Math.max(playbackEnd ?? 0, at);
  return { playbackEnd: start + t.queueMs, shownAt: start + t.revealMs };
}

/** Whether a window's deadline has passed with the close's grace to spare. */
export const windowClosable = (d: Deadline | null | undefined, at = Date.now()) => deadlinePassed(d, at - WINDOW_CLOSE_GRACE_MS);

/** Whether an answer to the window `d` received at `receivedAt` came in time: on or before its deadline. */
export const answeredInTime = (d: Deadline, receivedAt: number) => receivedAt <= (d.at as Timestamp).toMillis();

/** The clock that starts when both seats are filled: the game's first decision, from the opening position. */
export function firstDeadline(match: Pick<MatchDoc, 'pace' | 'seed' | 'clockFrom'>, scenario: ScenarioDef): Deadline | null {
  // The opening decision is the same whatever the dice: a views-model match (no seed on the document) needs none.
  const g = newSk1Game(scenario, match.seed ?? 'opening');
  return deadlineAfter(match, g.engine, g.state, 0);
}

export const deadlinePassed = (d: Deadline | null | undefined, at = Date.now()) => !!d && (d.at as Timestamp).toMillis() <= at;
