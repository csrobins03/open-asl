/**
 * Time controls for online matches. Every decision gets a deadline from the match's pace and
 * the decision's class. A lapsed deadline does nothing by itself: it only lets the waiting
 * opponent claim the win, or, for an "interrupt" (the defender's first-fire window), pass it on
 * the defender's behalf. Friendly games may ignore the clock entirely.
 */
export type Pace = 'live' | 'daily';
export type DeadlineClass = 'turn' | 'interrupt' | 'window';
/**
 * A fixed window: how long an owner's choice about a "?" or hidden unit stays open, the same whether the owner is asked
 * or a standing order answers, so the wait tells the opponent nothing (ASLRB A12.1 footnote 18). Charged to no clock.
 */
export const WINDOW_SECONDS = 5;

/**
 * A window's allowance for the screens' delivery (ms): its fixed wait is put back by this much past the moment every
 * screen at Full has shown it (the server's presentation clock), the same for every window and every side, so it tells
 * no one anything. A screen receives an action some time after the server commits it (the listener's delivery, reading
 * the position, drawing the board): on a normal connection under 1.5 s, so the owner of a window sees its choice for at
 * least `WINDOW_SECONDS` before the deadline. The countdown shown runs to the deadline itself.
 */
export const WINDOW_LATENCY_MS = 1500;

/**
 * Time to spare after a window's deadline before it may be closed: an answer the server received by the deadline is
 * stored before the window is played, so a close never overtakes it.
 */
export const WINDOW_CLOSE_GRACE_MS = 1500;

export interface PaceDef {
  id: Pace;
  name: string;
  blurb: string;
  /** Seconds allowed per decision class. */
  limits: Record<DeadlineClass, number>;
  /** Set while the pace cannot be chosen yet: why, shown in the lobby. */
  soon?: string;
}

const MIN = 60;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const PACES: PaceDef[] = [
  { id: 'live', name: 'Live', blurb: '10 minutes per move, 2 for a first-fire call', limits: { turn: 10 * MIN, interrupt: 2 * MIN, window: WINDOW_SECONDS } },
  {
    id: 'daily',
    name: 'Correspondence',
    blurb: '3 days per move, 1 for a first-fire call',
    limits: { turn: 3 * DAY, interrupt: 1 * DAY, window: WINDOW_SECONDS },
  },
];

export const DEFAULT_PACE: Pace = 'live';

/** The paces a new match may be given. */
export const availablePace = (pace: Pace) => !paceDef(pace).soon;

export const paceDef = (pace: Pace | undefined): PaceDef => PACES.find((p) => p.id === pace) ?? PACES.find((p) => p.id === DEFAULT_PACE)!;

/** Milliseconds allowed for a decision of the given class at this pace. */
export const allowanceMs = (pace: Pace | undefined, cls: DeadlineClass) => paceDef(pace).limits[cls] * 1000;

/** "9:41", "2 d 3 h", "17 h", or "0:00" once passed. */
export function formatLeft(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s >= 2 * DAY) return `${Math.floor(s / DAY)} d ${Math.floor((s % DAY) / HOUR)} h`;
  if (s >= 2 * HOUR) return `${Math.floor(s / HOUR)} h ${Math.floor((s % HOUR) / MIN)} min`;
  return `${Math.floor(s / MIN)}:${String(s % MIN).padStart(2, '0')}`;
}
