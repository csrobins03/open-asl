import type { Handoff } from '@asl/content';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import type { MatchDoc, MovementNotice } from '@asl/platform';
import type { Action } from '@asl/engine';

// Server-only pilot storage. No callable accepts these transitions from a client.
// The referee supplies validated actions and per-seat projections, never raw game states.
export interface Group {
  id: string;
  units: string[];
  from: string;
  path: string[];
  commands?: string[];
  doubleTime: boolean;
  assault?: boolean;
}
export type Order = 'declineRecovery' | 'declineRepair' | 'declineTransfer' | 'keepDM';
export interface Frame {
  actions: Action[];
  group: number;
  offset: number;
  hex: string;
  ended: boolean;
}
export interface Schedule {
  start?: { count: number; eventSeq: number };
  handoff?: Handoff;
  current?: Frame;
  frames: Frame[];
  tail: Action[];
  volley: Action[];
  handBack?: boolean;
}
export interface Response {
  remaining?: Group[];
  actions: Action[];
  moverText: string;
  defenderText: string;
}
interface Exchange {
  undo?: 'pending' | 'refused';
  schedule?: Schedule;
  mover: string;
  defender: string;
  groups: Group[];
  prompt: string | null;
  responses: Response[];
  opened: boolean;
  revealed: number;
  /** Responses already in the authoritative action stream. */
  published?: number;
  /** Actions recorded within the still-open defensive window. */
  recordedInFrame?: number;
}
export interface Position {
  runtime: string;
  count: number;
  revision: number;
  decisionId: string;
  actor: string;
}
export interface Journal extends Position {
  version: number;
  seats: Record<string, string>;
  orders: Record<string, Order[]>;
  exchange: Exchange | null;
  returned: { owner: string; groups: Group[]; handoff?: Handoff } | null;
  // Visible revisions advance only for the seats affected by a transition.
  // Otherwise polling would leak the number of unrevealed defensive responses.
  revisions: Record<string, number>;
  receipt: { uid: string; id: string; version: number } | null;
}
export type Transition =
  | { kind: 'submit'; groups: Group[]; prompt: string; schedule?: Schedule }
  | { kind: 'shot'; action: Action; prompt?: string; handBack?: boolean }
  | { kind: 'open' }
  | { kind: 'withdraw' }
  | { kind: 'requestWithdrawal'; confirmed: true }
  | { kind: 'approveWithdrawal' | 'refuseWithdrawal' | 'cancelWithdrawal' }
  | {
      kind: 'answer';
      response: Response;
      nextPrompt: string | null;
      nextFrame?: Frame;
      unopposed?: Response[];
    }
  | { kind: 'reveal' }
  | { kind: 'orders'; orders: Order[] }
  | { kind: 'commit'; count: number; decisionId: string; actor: string };

function seats(match: MatchDoc) {
  const players = Object.entries(match.seats);
  if (
    match.mode !== 'online' ||
    match.model !== 'views' ||
    match.status !== 'active' ||
    match.competition !== 'friendly' ||
    players.length !== 2 ||
    players.some(([, seat]) => !seat?.uid) ||
    players[0]![1]!.uid === players[1]![1]!.uid
  )
    throw Error('Ineligible correspondence table');
  return Object.fromEntries(players.map(([side, player]) => [side, player!.uid]));
}

// Start from the server-resolved runtime and confirmed recording.
export function initialJournal(
  match: MatchDoc,
  position: Omit<Position, 'revision'>,
  ruleset: string,
): Journal {
  const players = seats(match);
  if (
    !['asl-sk1', 'asl-sk2', 'asl-sk3', 'asl-sk4'].includes(ruleset) ||
    !Object.hasOwn(players, position.actor) ||
    !position.runtime ||
    position.count !== match.actionCount
  )
    throw Error('Invalid pilot position');
  return {
    ...position,
    seats: players,
    revision: 0,
    version: 0,
    orders: {},
    exchange: null,
    returned: null,
    revisions: Object.fromEntries(Object.keys(players).map((s) => [s, 0])),
    receipt: null,
  };
}
function seat(j: Journal, uid: string) {
  const side = Object.keys(j.seats).find((s) => j.seats[s] === uid);
  if (!side) throw Error('Not seated');
  return side;
}

// At the recorded position the mover can always revise the remaining
// draft. A later pass or unopposed step cannot take that choice away.
function canResume(x: Exchange) {
  const current = x.responses[x.revealed - 1];
  if (x.published && x.revealed === x.published && current?.remaining?.length) return true;
  // Unpublished exercise responses still require a defensive action.
  return current?.actions.some((a) => a.side === x.defender && a.type !== 'defPass') ?? false;
}

// Keep the plan, unexposed response count, raw actions and other seat's orders
// out of all returned payloads. A plain read never starts review.
export function project(j: Journal, uid: string) {
  const side = seat(j, uid),
    x = j.exchange;
  const base = {
    side,
    runtime: j.runtime,
    revision: j.revisions[side]!,
    decisionId: j.decisionId,
    turn: j.actor === side && x?.undo !== 'pending',
    ...(x?.undo ? { withdrawal: x.undo } : {}),
    orders: j.orders[side] ?? [],
  };
  if (!x)
    return {
      ...base,
      stage: 'idle' as const,
      ...(j.returned?.owner === side
        ? {
            groups: j.returned.groups,
            ...(j.returned.handoff ? { handoff: j.returned.handoff } : {}),
          }
        : {}),
    };
  if (side === x.mover) {
    // Use the route that produced this response, even when it exhausted the path.
    const active = (x.responses[x.revealed - 2]?.remaining ?? x.groups)[0];
    const route = x.groups.find((g) => g.id === active?.id);
    const step = x.responses[x.revealed - 1]?.actions.some((a) => a.type === 'move.step');
    const completed = route && active ? route.path.length - active.path.length + Number(!!step) : 0;
    return {
      ...base,
      stage: x.prompt === null ? 'review' : 'waiting',
      ...(route && !route.commands ? { reviewRoute: { ...route, completed } } : {}),
      groups: x.responses[x.revealed - 1]?.remaining ?? x.groups,
      ...(x.schedule?.handoff ? { handoff: x.schedule.handoff } : {}),
      reviewStarted: x.opened,
      ...(x.prompt === null
        ? {
            canReveal: x.revealed < x.responses.length,
            canResume: x.revealed >= (x.published ?? 0) && canResume(x),
            replaying: x.revealed < (x.published ?? 0),
          }
        : {}),
      responses: x.responses.slice(0, x.revealed).map((r) => r.moverText),
    };
  }
  return {
    ...base,
    stage: !x.opened ? 'unopened' : x.prompt === null ? 'waiting' : 'defend',
    prompt: x.opened ? x.prompt : null,
    responses: x.responses.map((r) => r.defenderText),
  };
}

// Never signal a private step, attack or reveal count through a listener.
export function movementNotice(j: Journal, side: string): MovementNotice | null {
  const x = j.exchange;
  if (!x) return null;
  const mover = side === x.mover;
  if (!mover && side !== x.defender) return null;
  if (x.undo === 'pending') return mover ? 'requested' : 'consent';
  if (mover) {
    if (!x.prompt) return 'review';
    if (x.undo === 'refused') return 'refused';
    return x.opened ? 'opened' : 'sent';
  }
  return !x.opened ? 'unopened' : x.prompt ? 'defend' : 'waiting';
}

export function advanceJournal(j: Journal, side: string, change: Transition): Journal {
  if (change.kind === 'withdraw') {
    if (!j.exchange || j.exchange.mover !== side || j.exchange.opened)
      throw Error('Immediate withdrawal unavailable');
    return restoreQueue(j, j.exchange);
  }
  if (change.kind === 'requestWithdrawal' || j.exchange?.undo === 'pending')
    return withdrawalDecision(j, side, change);
  if (j.actor !== side) throw Error('Wrong actor');
  const x = j.exchange;
  const privateEdit =
    change.kind === 'reveal' ||
    change.kind === 'shot' ||
    change.kind === 'orders' ||
    (change.kind === 'answer' && change.nextPrompt !== null);
  const revisions = { ...j.revisions };
  if (change.kind !== 'open')
    for (const player of Object.keys(revisions))
      if (!privateEdit || player === side) revisions[player] = revisions[player]! + 1;
  const next = { ...j, revisions, version: j.version + 1, revision: j.revision + 1 };
  switch (change.kind) {
    case 'orders':
      if (x) break;
      return { ...next, orders: { ...j.orders, [side]: [...new Set(change.orders)] } };
    case 'submit': {
      if (x || !change.groups.length || !change.prompt) break;
      const defender = Object.keys(j.seats).find((s) => s !== side)!;
      return {
        ...next,
        actor: defender,
        returned: null,
        exchange: {
          schedule: change.schedule,
          mover: side,
          defender,
          groups: change.groups,
          prompt: change.prompt,
          opened: false,
          revealed: 0,
          responses: [],
        },
      };
    }
    case 'open':
      if (!x || x.opened || side !== x.defender) break;
      // Opening review races withdrawal, but doesn't invalidate decision drafts.
      return { ...next, revision: j.revision, exchange: { ...x, opened: true } };
    case 'shot':
      if (!x?.opened || !x.prompt || side !== x.defender || !x.schedule) break;
      return {
        ...next,
        exchange: {
          ...x,
          prompt: change.prompt ?? x.prompt,
          schedule: {
            ...x.schedule,
            ...(change.handBack ? { handBack: true } : {}),
            volley: [...x.schedule.volley, change.action],
          },
        },
      };
    case 'answer':
      if (!x?.opened || !x.prompt || side !== x.defender || change.nextPrompt === '') break;
      return {
        ...next,
        actor: change.nextPrompt === null ? x.mover : side,
        exchange: {
          ...x,
          schedule: x.schedule
            ? { ...x.schedule, current: change.nextFrame, volley: [] }
            : undefined,
          prompt: change.nextPrompt,
          responses: [...x.responses, change.response, ...(change.unopposed ?? [])],
        },
      };
    case 'reveal':
      if (!x || side !== x.mover || x.prompt !== null || x.revealed >= x.responses.length) break;
      return { ...next, exchange: { ...x, revealed: x.revealed + 1 } };
    case 'commit': {
      if (
        (x &&
          (!x.revealed ||
            x.revealed < (x.published ?? 0) ||
            side !== x.mover ||
            x.prompt !== null ||
            (x.revealed < x.responses.length && !canResume(x)))) ||
        !Number.isSafeInteger(change.count) ||
        !change.decisionId ||
        change.count < j.count ||
        (change.count === j.count &&
          (!x?.published ||
            x.published !== x.revealed ||
            change.decisionId !== j.decisionId ||
            change.actor !== j.actor)) ||
        !Object.hasOwn(j.seats, change.actor)
      )
        break;
      // Only the last reviewed response can supply the draft. Later speculative
      // responses disappear along with the exchange, even after reconnecting.
      const remaining = x?.responses[x.revealed - 1]?.remaining;
      return {
        ...next,
        actor: change.actor,
        decisionId: change.decisionId,
        count: change.count,
        returned: remaining?.length
          ? { owner: side, groups: remaining, handoff: x?.schedule?.handoff }
          : null,
        exchange: null,
        orders: {},
      };
    }
  }
  throw Error('Invalid exchange transition');
}

export function checkedJournal(match: MatchDoc, j: Journal, uid: string, runtime: string) {
  const players = seats(match);
  if (
    j.runtime !== runtime ||
    j.count !== match.actionCount ||
    Object.keys(j.seats).length !== 2 ||
    Object.keys(players).some((s) => players[s] !== j.seats[s])
  )
    throw Error('Position changed');
  return seat(j, uid);
}

export const journalRef = (db: Firestore, matchId: string) =>
  db.collection('matches').doc(matchId).collection('correspondence').doc('active');
// Each response points into the original queue. Repeating every later vehicle's
// entire command list at every expenditure would grow the document quadratically.
type Cursor = { group: number; offset: number; units: string[]; from: string };
export function journalJson(j: Journal) {
  const x = j.exchange;
  if (!x) return JSON.stringify(j);
  const responses = x.responses.map((r) => {
    const first = r.remaining?.[0];
    if (!first?.commands) return r;
    const group = x.groups.findIndex((g) => g.id === first.id);
    const offset = x.groups[group]!.commands!.length - first.commands.length;
    const cursor: Cursor = { group, offset, units: first.units, from: first.from };
    return { ...r, remaining: undefined, cursor };
  });
  return JSON.stringify({ ...j, exchange: { ...x, responses } });
}

export function parseJournal(json: string): Journal {
  const j = JSON.parse(json) as Journal;
  const x = j.exchange;
  if (x)
    for (const response of x.responses as (Response & { cursor?: Cursor })[]) {
      if (!response.cursor) continue; // Existing journals store the full remainder.
      const { group, offset, units, from } = response.cursor;
      const original = x.groups[group]!;
      response.remaining = [
        { ...original, units, from, commands: original.commands!.slice(offset) },
        ...x.groups.slice(group + 1),
      ];
      delete response.cursor;
    }
  return j;
}

export function writeJournal(tx: Transaction, db: Firestore, matchId: string, j: Journal) {
  const json = journalJson(j);
  if (Buffer.byteLength(json) > 800_000) throw Error('Exchange too large');
  tx.set(journalRef(db, matchId), { json });
}

interface Reader {
  uid: string;
  matchId: string;
  runtime: string;
}
async function load(db: Firestore, tx: Transaction, { uid, matchId, runtime }: Reader) {
  if (!matchId || matchId.includes('/')) throw Error('Invalid match');
  const ref = journalRef(db, matchId);
  const [parent, record] = await tx.getAll(ref.parent.parent!, ref);
  if (!parent?.exists || !record?.exists) throw Error('No active correspondence exchange');
  const j = parseJournal(record.get('json') as string);
  const side = checkedJournal(parent.data() as MatchDoc, j, uid, runtime);

  return { j, side };
}
export function readJournal(db: Firestore, reader: Reader) {
  return db.runTransaction(async (tx) => project((await load(db, tx, reader)).j, reader.uid));
}
interface Request {
  uid: string;
  matchId: string;
  runtime: string;
  revision: number;
  id: string;
}
// The callback runs inside the retryable transaction. It must be deterministic.
// A commit must write the accepted recording and views in this same transaction.
export async function updateJournal(
  db: Firestore,
  request: Request,
  decide: (j: Readonly<Journal>, side: string, tx: Transaction) => Transition | Promise<Transition>,
) {
  const { uid, matchId, revision, id } = request;
  if (!id || id.length > 128 || !matchId || matchId.includes('/')) throw Error('Invalid request');
  return db.runTransaction(async (tx) => {
    const { j, side } = await load(db, tx, request);
    if (j.receipt?.uid === uid && j.receipt.id === id && j.receipt.version === j.version)
      return project(j, uid);
    if (revision !== j.revisions[side]) throw Error('Stale draft');
    const change = await decide(j, side, tx);
    const next = advanceJournal(j, side, change);
    next.receipt = { uid, id, version: next.version };
    writeJournal(tx, db, matchId, next);
    return project(next, uid);
  });
}
// An open prompt is the limit. Even a private pass or an unfinished volley
// closes consent. Do not expose the opponent's progress in the waiting view.
function withdrawalDecision(j: Journal, side: string, change: Transition): Journal {
  const x = j.exchange;
  if (!x?.opened || !x.prompt || x.responses.length || x.schedule?.volley.length)
    throw Error('Withdrawal unavailable');
  const pending = x.undo === 'pending';
  if (pending && side === x.defender && change.kind === 'approveWithdrawal')
    return restoreQueue(j, x);
  const request =
    change.kind === 'requestWithdrawal' && change.confirmed === true && side === x.mover && !x.undo;
  const cancel = pending && side === x.mover && change.kind === 'cancelWithdrawal';
  const refuse = pending && side === x.defender && change.kind === 'refuseWithdrawal';
  if (!request && !cancel && !refuse) throw Error('Withdrawal unavailable');
  const revisions = Object.fromEntries(Object.entries(j.revisions).map(([id, n]) => [id, n + 1]));
  return {
    ...j,
    version: j.version + 1,
    revision: j.revision + 1,
    revisions,
    exchange: { ...x, undo: request ? 'pending' : refuse ? 'refused' : undefined },
  };
}

function restoreQueue(j: Journal, x: Exchange): Journal {
  const side = x.mover;
  const revisions = Object.fromEntries(Object.entries(j.revisions).map(([id, n]) => [id, n + 1]));
  return {
    ...j,
    revisions,
    actor: side,
    revision: j.revision + 1,
    version: j.version + 1,
    returned: { owner: side, groups: x.groups, handoff: x.schedule?.handoff },
    exchange: null,
  };
}
