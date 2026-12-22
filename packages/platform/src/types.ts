import type { SeasonCallables } from './season';
import type { DeadlineClass, Pace } from './clock';

/**
 * Firestore document shapes and callable contracts. Timestamps are typed loosely
 * (`unknown`) because the client and admin SDKs use different Timestamp classes.
 */
export type Timestamp = unknown;

export type MedalId =
  | 'us-medal-of-honor' | 'uk-victoria-cross' | 'de-knights-cross-diamonds' | 'su-hero-of-the-soviet-union' | 'jp-golden-kite'
  | 'us-distinguished-service-cross' | 'us-navy-cross' | 'uk-distinguished-service-order' | 'de-knights-cross-swords'
  | 'de-knights-cross' | 'su-order-of-lenin' | 'it-gold-medal-military-valour' | 'fr-legion-of-honour'
  | 'nl-military-william-order' | 'jp-order-of-the-rising-sun' | 'us-silver-star' | 'us-legion-of-merit' | 'uk-defence-medal'
  | 'us-bronze-star' | 'de-iron-cross-2nd-class' | 'su-medal-for-courage' | 'su-order-of-glory' | 'fr-croix-de-guerre'
  | 'uk-military-medal' | 'us-presidential-unit-citation' | 'us-purple-heart' | 'us-american-defense' | 'de-west-wall'
  | 'su-valiant-labour' | 'jp-china-incident' | 'uk-mention-in-despatches' | 'us-soldiers-medal'
  | 'us-eame-campaign' | 'us-asiatic-pacific-campaign' | 'us-victory-medal' | 'uk-1939-1945-star' | 'uk-france-and-germany-star'
  | 'uk-italy-star' | 'uk-burma-star' | 'su-order-of-the-patriotic-war' | 'gr-war-cross' | 'uk-war-medal'
  | 'su-defence-of-stalingrad' | 'be-croix-de-guerre' | 'nl-bronze-lion' | 'fr-ordre-de-la-liberation' | 'us-navy-unit-commendation'
  | 'us-good-conduct' | 'su-battle-merit' | 'us-american-campaign'
  | 'beta-service' | 'beta-campaign'
  | import('./season').SeasonMedalId;

/**
 * A decoration on a player's record. Records from before the awards were redesigned may still hold
 * retired ids; readers skip any id not in MEDALS.
 */
export interface AwardedMedal {
  id: MedalId;
  /** When it was first earned. */
  awardedAt: Timestamp;
  /** Times earned (a star for each beyond the first), or the class reached; absent means 1. */
  level?: number;
  /** When the level last went up. */
  levelAt?: Timestamp;
}

/** What a finished match did for a player's decorations: those earned or raised, and those moved closer. */
export interface MatchAwards {
  earned: { id: MedalId; level: number }[];
  /** The headline count after the match, toward the next level. */
  advanced: { id: MedalId; value: number; goal: number }[];
}

/** A player's counted results in one scenario from one side. */
export interface ServiceTally {
  /** Wins, losses and draws that count for the decorations. */
  w?: number;
  l?: number;
  d?: number;
}

/**
 * What the decorations are measured from, kept since they were introduced: results in ranked matches against
 * players, and wins over the computer opponent. Keyed `${scenarioId} ${side}` (serviceKey).
 */
export interface ServiceRecord {
  human: Record<string, ServiceTally>;
  /** Wins over the computer opponent. */
  bot: Record<string, number>;
  /** Wins while the opponent played with its scenario's balance option. */
  balanceWins: { human: number; bot: number };
  /** Scenarios won by sudden death (an immediate win under the victory conditions). */
  suddenDeath: { human: string[]; bot: string[] };
  /** The current run of wins against players, each in a different scenario (scenario ids), and the runs completed. */
  winRun: string[];
  winRuns: number;
  /** Counted matches since the player last conceded early or timed out, and the blocks of them completed. */
  conductRun: number;
  conductBlocks: number;
}

/** users/{uid}: the public service record. Rank is derived from xp, never stored. */
export interface UserDoc {
  email: string;
  /** sha256 of the lowercased email: Gravatar lookups without exposing the address on the client. */
  gravatarHash: string;
  displayName: string;
  photoURL: string | null;
  xp: number;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  onlineGames: number;
  hotseatGames: number;
  abandoned: number;
  /** Current vs-human win streak. */
  streak: number;
  medals: AwardedMedal[];
  /** The decorations' record; absent until the player's first counted result. */
  service?: ServiceRecord;
  scenariosCompleted: string[];
  /**
   * Scenarios finished in online matches that count toward the beta ribbons (see countsForBeta);
   * one entry per scenario. Absent on records from before the ribbons existed.
   */
  betaScenarios?: string[];
  /** Season campaigns: what each season's decorations are measured from, by season id. */
  seasons?: Record<string, import('./season').SeasonAwardFacts>;
  /** The wreath the player chose to wear around their picture (absent: their best; see `wornWreath`). */
  wreath?: import('./season').WreathChoice;
  /** The vs-human match this player is in, or null. At most one at a time. */
  activeMatchId: string | null;
  /** The player is not taking challenges: no one may send them one (they still show online and chat). */
  notAvailable?: boolean;
  createdAt: Timestamp;
  lastSeenAt: Timestamp;
  updatedAt: Timestamp;
}

/** allowlist/{emailLower}: invited addresses. Not readable by clients. */
export interface AllowlistDoc {
  invitedBy: string;
  invitedAt: Timestamp;
  note?: string;
  claimedBy: string | null;
  claimedAt: Timestamp | null;
}

/** What a front-page signup asked for: news and updates, a beta seat, or both. */
export type SignupInterest = 'news' | 'beta';
export const SIGNUP_INTERESTS: readonly SignupInterest[] = ['news', 'beta'];

/** signups/{sha256(emailLower)}: landing-page interest. Not readable by clients. */
export interface SignupDoc {
  email: string;
  interests: SignupInterest[];
  count: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** The visitor's IP at the latest submit, for a mailing list's spam check. */
  ip?: string;
}

export type MatchMode = 'hotseat' | 'online' | 'computer';
export type MatchStatus = 'open' | 'active' | 'complete' | 'cancelled' | 'abandoned';

/**
 * An online match abandoned while under way: `by` conceded or claimed the win on a lapsed clock before the official
 * threshold (half the scenario's player turns, `reachedOfficialProgress`), or left a match whose recording no longer
 * replays under the current rules (`ruleset`).
 */
export interface MatchEnded {
  by: string;
  reason: 'concession' | 'timeout' | 'ruleset';
}

export interface Seat {
  uid: string;
  displayName: string;
}

export interface MatchSummary {
  turn: number;
  phase: string;
  attacker: string;
  seq: number;
  /** Side the engine is waiting on, or null when the game is over. Older records omit it. */
  toMove?: string | null;
}

/** A player action as the engine takes it; the shape is owned by @asl/engine, mirrored here so the platform package stays dependency-free. */
export interface PlayerAction {
  type: string;
  side: string;
  decisionId: string;
  [key: string]: unknown;
}

/** The clock on the pending decision of an online match. */
export interface Deadline {
  at: Timestamp;
  class: DeadlineClass;
  /** Side whose decision it is. */
  side: string;
  /** Action count the deadline was set at; a claim is only valid against the same position. */
  seq: number;
  /** A window played at once under its owner's standing order (it hides nothing): no screen announces or counts it down. */
  atOnce?: true;
}

export interface MatchResult {
  winner: string | null;
  reason: string;
  winnerUid: string | null;
  loserUid: string | null;
  eloDelta?: number;
}

/** matches/{matchId} */
export interface MatchDoc {
  /** Lobby classification. Older beta records without these fields are ranked/public Starter Kit. */
  rulesetId?: import('./lobby').RulesetId;
  competition?: import('./lobby').Competition;
  visibility?: import('./lobby').MatchVisibility;
  /** False for an early concession/abandonment that does not count as having happened. */
  official?: boolean;
  /** How an online match that was under way ended without a result, and who ended it, so the other player is told. */
  ended?: MatchEnded;
  /** Unjoined Lobby table that closes automatically when its host leaves the Lobby. */
  quick?: boolean;
  /** What the match did for each player's decorations, by uid, for the result screen. */
  awards?: Record<string, MatchAwards>;
  mode: MatchMode;
  status: MatchStatus;
  scenarioId: string;
  scenarioTitle: string;
  /** Sides whose balance option is on (input to applyBalance). */
  balance: string[];
  /**
   * The dice seed. Hotseat and computer games keep it here (their owner's browser plays them). An online match
   * under the `views` model keeps it in `private/game` while it is live, so no client can foresee the dice, and
   * writes it back here when the match ends, for replays and the report.
   */
  seed?: string;
  /**
   * Online matches created since the per-viewer views: clients read their `views/{viewer}` snapshot instead of
   * replaying `actions`, which stay unreadable until the match ends. Older online matches (no `model`) are
   * replayed by the client from the open recording.
   */
  model?: 'views';
  /**
   * Set by the server on a views-model online match where a "?" or a hidden unit can be in play: commentators follow
   * the served `views/room` (held back while one is in play, A12.1 footnote 18), and read neither the recording nor the
   * seed while the match is live (the seed foretells every die).
   */
  roomServed?: true;
  rulesetVersionHash: string;
  recording?: import('./recording').MatchRecordingHeader;
  createdBy: string;
  /** Every player with a seat, for array-contains queries. Hotseat: just the owner. */
  playerIds: string[];
  /** Side id -> who sits there. An open online match has one null seat, or two when the sides are drawn at random. */
  seats: Record<string, Seat | null>;
  /** Open online match with sides left to chance: the poster, seated once an opponent arrives and the draw is made. */
  host?: Seat;
  /** Sides were (or will be) drawn at random rather than picked by the creator. */
  randomSides?: boolean;
  summary: MatchSummary;
  actionCount: number;
  result: MatchResult | null;
  inviteId?: string;
  /** Online matches: the time control (older records omit it and count as correspondence). */
  pace?: Pace;
  /** Online matches: the clock on the pending decision; null when the match is over or no seat is filled. */
  deadline?: Deadline | null;
  /**
   * Online matches: the presentation clock, when every screen playing at Full has shown the actions committed so far (ms
   * since the epoch). A window's fixed wait begins once it has been shown.
   */
  playbackEnd?: number;
  /**
   * A scheduled session's start time. Its table opens a quarter of an hour early, but no clock runs before the
   * start: every deadline counts from this time while it is still to come.
   */
  clockFrom?: Timestamp;
  /** Online matches: the last request to take back an action, while it is pending or once answered. Cleared by the next action. */
  undo?: UndoRequest | null;
  /** Computer matches: the side the computer plays and which bot. */
  computer?: { side: string; bot: string };
  /** A season battle: the scenario is rebuilt with the refit's ops (@asl/content `applyCampaign`). */
  campaign?: import('./season').MatchCampaignDoc;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  completedAt: Timestamp | null;
}

/**
 * A seated player's request to take back their own last action in an online match; the
 * opponent allows or refuses it. A refusal stands while the match is still at that action: the
 * same action cannot be asked about again until another is played or an earlier undo goes back to it.
 */
export interface UndoRequest {
  /** Tells one request's answer from the next's. */
  id: string;
  side: string;
  /** The action to take back: the match's action count when it was asked. */
  seq: number;
  status: 'pending' | 'allowed' | 'refused';
  at: Timestamp;
}

export const queuedRallyReason = 'End Rally after queued orders';

/** matches/{matchId}/actions/{seq}: a recorded player action, JSON-encoded. */
export interface MatchActionDoc {
  automaticReason?: string;
  /** Executable rules artifact that accepted this action. */
  runtimeId?: string;
  /** Migration applied before this action, only at a runtime boundary. */
  migrationId?: string;
  seq: number;
  json: string;
  at: Timestamp;
  /** Computer matches, on the computer's moves: which bot build played it and how long it thought (ms). */
  bot?: { version: string; ms: number };
}

/**
 * matches/{matchId}/views/{viewer}: the position as that viewer may see it (`redactState`), JSON-encoded, after
 * action `seq` (0 = the opening position). `viewer` is a side id, or 'public' for anyone watching a public match.
 */
export type MovementNotice = 'sent' | 'opened' | 'unopened' | 'defend' | 'review' | 'waiting' | 'requested' | 'consent' | 'refused';
export interface ViewDoc {
  /** Seat-only prompt for a daily movement exchange. Cleared by the next snapshot. */
  movement?: MovementNotice | null;
  seq: number;
  /**
   * The viewer's own event sequence at this snapshot (`state.seq` of the view). Views written before the per-viewer
   * numbering hold the real event count here; both only grow, and a client reads neither for anything but order.
   */
  eventSeq: number;
  side: string | null;
  /** The redacted GameState. */
  json: string;
  at: Timestamp;
}

/** matches/{matchId}/views/{viewer}/steps/{seq}: the events of action `seq` as the viewer may see them, JSON-encoded. */
export interface ViewStepDoc {
  rallyNotes?: string[];
  automaticReason?: string;
  seq: number;
  /** The side that played the action. */
  side: string;
  /** The viewer's event sequence before this step (absent on steps written before the per-viewer numbering). */
  eventSeqBefore?: number;
  /** The redacted LoggedEvent[]. */
  json: string;
  at: Timestamp;
}

/** Spectators' viewer key in `views`. */
export const PUBLIC_VIEWER = 'public';

/**
 * The commentators' viewer key in `views` (matches with `roomServed`): the full position, every side's secrets shown,
 * served by the server and held back while a "?" or a hidden unit is in play (A12.1 footnote 18). Never a side id.
 */
export const ROOM_VIEWER = 'room';

/**
 * matches/{matchId}/views/room: how far the room's full view is released. Its steps (`FullViewStepDoc`) are written as
 * the game is played, but only those up to `seq` may be read. No position here: the room folds the steps.
 */
export interface FullViewDoc {
  /** The room may read steps 0..seq. */
  seq: number;
  /** What holds the view behind the game ("?" or concealed units, or hidden units), or null: live. */
  held: 'concealment' | 'hidden' | null;
  /** Rises each time an undo takes back a released step: the room then reads its steps again. */
  rewinds: number;
  at: Timestamp;
}

/** matches/{matchId}/views/room/steps/{seq}: the full events of action `seq` (no dice generator state), JSON-encoded. */
export interface FullViewStepDoc {
  seq: number;
  side: string;
  /** The LoggedEvent[] of the action, whole. */
  json: string;
  /** The release mark before this action, which an undo of it restores. */
  before: { seq: number; held: 'concealment' | 'hidden' | null };
  at: Timestamp;
}

/**
 * matches/{matchId}/drafts/{side}: the seated player's work in progress on a decision, written by
 * their browser as they go and shown to the opponent as it changes. Not part of the recording;
 * the decision's action is what counts. Setup: counters placed so far.
 */
export interface DraftDoc {
  side: string;
  /** The decision the draft belongs to; a draft for any other decision is stale and ignored. */
  decisionId: string;
  /** Piece id -> hex it is placed in. */
  placements: Record<string, string>;
  updatedAt: Timestamp;
}

/**
 * matches/{matchId}/focus/{side}: the hex a seated player has selected on their board, or null when nothing is, so the
 * opponent's board rings it in that side's colour while they act. Every hex, a hidden unit's included (withholding some
 * would point them out); nothing during setup. Not part of the recording.
 */
export interface FocusDoc {
  side: string;
  hex: string | null;
  at: Timestamp;
}

/**
 * matches/{matchId}/pings/{side}: the hex a seated player last pinged (Ctrl+click), overwritten by
 * each ping. The opponent's board pulses there in that side's colour. Not part of the recording.
 */
export interface PingDoc {
  side: string;
  hex: string;
  /** Rises with every ping (the sender's clock), so a repeat of the same hex is still seen. */
  n: number;
  /** The exact point pinged, in map pixels (the same on every screen whatever its zoom or turn); absent means the hex centre. */
  x?: number;
  y?: number;
  at: Timestamp;
}

export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

/** invites/{fromUid_toUid} */
export interface InviteDoc {
  fromUid: string;
  toUid: string;
  fromName: string;
  toName: string;
  scenarioId: string;
  scenarioTitle: string;
  balance: string[];
  /** Side the sender will play, or RANDOM_SIDE for a draw when the invite is accepted. */
  fromSide: string;
  pace?: Pace;
  /** Older invites without these fields are ranked/public. */
  competition?: import('./lobby').Competition;
  visibility?: import('./lobby').MatchVisibility;
  status: InviteStatus;
  matchId: string | null;
  createdAt: Timestamp;
  respondedAt: Timestamp | null;
}

// ---------------------------------------------------------------- callables

/** The side choice that leaves the sides to a draw. */
export const RANDOM_SIDE = 'random';

/** Callables beyond these, a deployment's own (its season campaigns). */
export interface Callables extends SeasonCallables {
  ping: { req: void; res: { ok: true; uid: string | null; ruleset: string; versionHash: string } };
  claimProfile: { req: void; res: { created: boolean } };
  submitSignup: { req: { email: string; interests: SignupInterest[] }; res: { ok: true } };
  requestPasswordReset: { req: { email: string }; res: { ok: true } };
  requestEmailVerification: { req: void; res: { ok: true } };
  createMatch: {
    /**
     * `side` is a side id, or RANDOM_SIDE to have the sides drawn when the opponent arrives. `rulesetId`, where sent, is the
     * lobby the request comes from; the server refuses a scenario of another ruleset.
     */
    req: { mode: MatchMode; scenarioId: string; balance: string[]; openSeat?: boolean; side?: string; pace?: Pace; competition?: import('./lobby').Competition; visibility?: import('./lobby').MatchVisibility; rulesetId?: import('./lobby').RulesetId };
    res: { matchId: string };
  };
  joinOpenMatch: { req: { matchId: string }; res: { matchId: string } };
  sendInvite: { req: { toUid: string; scenarioId: string; balance: string[]; side: string; pace?: Pace; competition?: import('./lobby').Competition; visibility?: import('./lobby').MatchVisibility; rulesetId?: import('./lobby').RulesetId }; res: { inviteId: string } };
  respondToInvite: { req: { inviteId: string; response: 'accept' | 'decline' | 'cancel' }; res: { matchId: string | null } };
  /** `reason: 'ruleset'` ends a match whose recording no longer replays under the current rules: void, no result, no penalty. The server refuses it for a match that still replays. */
  leaveMatch: { req: { matchId: string; reason?: 'ruleset' }; res: { status: MatchStatus } };
  completeHotseatMatch: { req: { matchId: string }; res: { result: MatchResult; seasonScore?: import('./season').SeasonBattleScore } };
  /** Play one action in an online match. `seq` is the number this action will have (actions seen + 1); a stale value is rejected with code 'stale'. */
  submitAction: {
    req: { matchId: string; seq: number; action: PlayerAction };
    /** `step` (views model): the caller's own view after the action, so their board updates without waiting for the listener. */
    res: { seq: number; result: MatchResult | null; step?: { seq: number; stateJson: string; eventsJson: string } };
  };
  /** The waiting opponent acts on a lapsed clock: claims the win, or passes a lapsed first-fire call for the other side. Lapsed clocks are never acted on otherwise. */
  claimTimeout: { req: { matchId: string; outcome?: 'pass' | 'forfeit' }; res: { outcome: 'passed' | 'forfeit' } };
  /** Full ASL: the owner's early answer to an open window, held until it closes (ASLRB A12.1 footnote 18). */
  answerWindow: { req: { matchId: string; seq: number; choice: { yes?: boolean; n?: number; units?: string[]; locs?: string[] } }; res: { held: true } };
  /** Full ASL: either seat, once a window's fixed time is up; the server plays its one recorded answer. */
  closeWindow: { req: { matchId: string }; res: { seq: number } };
  /** Ask the opponent to take back your last action, which must be the last one recorded (`seq`). */
  requestUndo: { req: { matchId: string; seq: number; rallyEndAt?: number }; res: { id: string } };
  /** Withdraw your pending undo request and play on. */
  cancelUndo: { req: { matchId: string }; res: void };
  /** The opponent's answer to a pending undo request; allowing it removes the action from the recording. */
  answerUndo: { req: { matchId: string; id: string; allow: boolean }; res: { undone: boolean } };
  ensurePublicProfile: { req: void; res: { profile: import('./lobby').PublicProfileDoc } };
  updatePublicProfile: {
    req: { nickname: string; description?: string; location?: string; language?: string };
    res: { profile: import('./lobby').PublicProfileDoc };
  };
  /** Set or clear "not available": while set, no one may send this player a challenge. */
  setAvailability: { req: { notAvailable: boolean }; res: { notAvailable: boolean } };
  createGameListing: {
    req: { scenarioId: string; competition: import('./lobby').Competition; visibility: import('./lobby').MatchVisibility; durationMinutes: number; timezone: string; availability: Array<{ start: string; end: string }>; side: string; balance: string[]; rulesetId?: import('./lobby').RulesetId };
    res: { listingId: string };
  };
  scheduleGameListing: { req: { listingId: string; start: string }; res: { listingId: string } };
  withdrawGameListing: { req: { listingId: string }; res: { status: import('./lobby').ListingStatus } };
  startScheduledGame: { req: { listingId: string }; res: { matchId: string } };
  sendChatMessage: { req: { channelId: string; text: string }; res: { messageId: string } };
  reportChatMessage: { req: { channelId: string; messageId: string; reason: string }; res: { reportId: string } };
  saveAnnouncement: {
    req: { id?: string; title: string; summary: string; body: string; imageURL?: string | null; videoURL?: string | null; status: import('./lobby').AnnouncementDoc['status']; pinned: boolean; publishAt: string };
    res: { id: string };
  };
}
export type CallableName = keyof Callables;
