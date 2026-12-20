import {
  checkRevision,
  type DraftRevision,
  localDraft,
  type DraftStore as Store,
} from './localDraft';
import type { Decision, Engine, Piece, QueryEnv } from '@asl/engine';
import { validChoices, withSetupForts, type SetupChoices } from './setupChoices';
import { placementIllegal, swAssignmentIllegal, setDcRecords } from '@asl/rules';

export const setupKey = (uid: string, match: string, side: string) =>
  'asl.setup.v1.' + JSON.stringify([uid, match, side]);

type Assignments = Record<string, string>;
export interface SetupDraft {
  pending: Assignments;
  swAssign: Assignments;
  hidden: string[];
  choices?: SetupChoices;
}

const assignments = (value: unknown): value is Assignments =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value).every((v) => typeof v === 'string' && v.length > 0);

// This is the player's local working copy. Never send it to the shared preview.
export function openSetup(
  key: string,
  env: QueryEnv,
  decision: Decision,
  todo: Piece[],
  weapons: Piece[],
  store?: Store,
  engine?: Engine,
  stamp?: DraftRevision,
) {
  const { seq, scenarioId } = env.state;
  const decisionId = decision.id;
  const record = localDraft(key, store);
  let draft: SetupDraft | null = null;
  const unplaced = Object.fromEntries(weapons.map((w) => [w.id, '-']));
  let newer = false;
  let stale = false;

  try {
    if (record.raw) {
      const saved = JSON.parse(record.raw);
      const issue = stamp ? checkRevision(saved, stamp) : undefined;
      stale = !!issue;
      newer = stamp ? issue === 'conflict' : saved.seq > seq;
      const { pending, swAssign, hidden, choices } = saved;
      // Same-decision actions (e.g. placing a Set DC) can advance the event
      // sequence while the player is still arranging the rest of the force.
      if (saved.seq < seq && assignments(swAssign)) {
        for (const x of setDcRecords(env)) if (x.side === decision.owner) delete swAssign[x.dc];
      }
      const valid =
        choices === undefined ||
        (choices &&
          typeof choices === 'object' &&
          !Array.isArray(choices) &&
          validChoices(env, decision, todo, weapons, choices));
      const checkEnv =
        valid && choices?.forts?.length && engine
          ? engine.env(
              withSetupForts(env.state, decision.owner, choices.forts, choices.belts ?? []),
            )
          : env;
      if (
        !stale &&
        valid &&
        Number.isSafeInteger(saved.seq) &&
        saved.seq <= seq &&
        saved.scenarioId === scenarioId &&
        saved.decisionId === decisionId &&
        assignments(pending) &&
        assignments(swAssign) &&
        Array.isArray(hidden) &&
        hidden.every((id) => typeof id === 'string' && Object.hasOwn(pending, id)) &&
        Object.entries(swAssign).every(
          ([id, holder]) => weapons.some((w) => w.id === id) && Object.hasOwn(pending, holder),
        ) &&
        !swAssignmentIllegal(env, decision.owner, todo, swAssign) &&
        !placementIllegal(checkEnv, decision.owner, todo, pending, true, {
          ...unplaced,
          ...swAssign,
        })
      ) {
        draft = { pending, swAssign, hidden, ...(choices ? { choices } : {}) };
      }
    }
  } catch {
    // Ignore malformed browser data. Never change the recorded game.
  }
  const current = () => !newer && record.current();
  function save(next: SetupDraft) {
    if (newer) return 'conflict' as const;
    const empty =
      !Object.keys(next.pending).length &&
      !Object.values(next.choices ?? {}).some((value) => Object.keys(value).length);
    return record.write(
      !record.raw && empty ? null : { seq, scenarioId, decisionId, ...stamp, ...next },
    );
  }
  return { key, decisionId, draft, save, current, stale, stamp };
}

// Only retire a draft behind the recorded position. Unmounting, playback and
// optimistic legacy submissions are not evidence that the server accepted it.
export function retireSetup(
  key: string,
  seq: number,
  store?: Store,
  decisions: readonly Decision[] = [],
) {
  try {
    store ??= localStorage;
    const raw = store.getItem(key);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.seq < seq && !decisions.some((d) => d.id === saved.decisionId)) store.removeItem(key);
  } catch {
    // Recovery is optional when the browser blocks storage.
  }
}
