import {
  checkRevision,
  type DraftRevision,
  localDraft,
  type DraftStore as Store,
} from './localDraft';
import type { Decision, Engine, Piece, QueryEnv } from '@asl/engine';
import { validChoices, withSetupForts, type SetupChoices } from './setupChoices';
import { placementIllegal, swAssignmentIllegal, setDcRecords } from '@asl/rules';
import { readSetup, setupSide } from './setupStorage';
export { setupKey } from './setupStorage';

type Assignments = Record<string, string>;
export interface SetupDraft {
  pending: Assignments;
  swAssign: Assignments;
  hidden: string[];
  choices?: SetupChoices;
}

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

  const saved = readSetup(key, record.raw);
  const currentDecision = env.state.decisions.at(-1);
  const eligible =
    setupSide(key) === decision.owner &&
    currentDecision?.id === decisionId &&
    currentDecision.kind === decision.kind &&
    currentDecision.owner === decision.owner;
  try {
    if (eligible && saved && saved.scenarioId === scenarioId) {
      const issue = stamp ? checkRevision(saved, stamp) : undefined;
      stale = !!issue;
      newer = issue === 'conflict' || (!issue && saved.seq > seq);
      const { pending, swAssign, hidden, choices }: SetupDraft = saved;
      // Same-decision actions (e.g. placing a Set DC) can advance the event
      // sequence while the player is still arranging the rest of the force.
      if (saved.seq < seq) {
        for (const x of setDcRecords(env)) if (x.side === decision.owner) delete swAssign[x.dc];
      }
      const valid = choices === undefined || validChoices(env, decision, todo, weapons, choices);
      const checkEnv =
        valid && choices?.forts?.length && engine
          ? engine.env(
              withSetupForts(env.state, decision.owner, choices.forts, choices.belts ?? []),
            )
          : env;
      if (
        !stale &&
        valid &&
        !newer &&
        saved.decisionId === decisionId &&
        (saved.kind === undefined || saved.kind === decision.kind) &&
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
  const current = () => eligible && !newer && record.current();
  let hasDraft = !!draft;
  let modifiedAt: number | undefined = saved?.modifiedAt;
  function save(next: SetupDraft) {
    if (!eligible || newer) return 'conflict' as const;
    const empty =
      !Object.keys(next.pending).length &&
      !Object.values(next.choices ?? {}).some((value) => Object.keys(value).length);
    if (!hasDraft && empty) return record.write(null);
    const payload = {
      scope: key,
      seq,
      scenarioId,
      decisionId,
      kind: decision.kind,
      ...stamp,
      ...next,
    };
    // React restores state before paint. Reopening or rendering an unchanged
    // position must neither extend its lifetime nor invalidate another tab.
    const unchanged = record.raw === JSON.stringify({ ...payload, modifiedAt });
    const time = unchanged ? modifiedAt : Math.max(Date.now(), modifiedAt ?? 0);
    const result = record.write({ ...payload, modifiedAt: time });
    if (result === 'saved') {
      hasDraft = true;
      modifiedAt = time;
    }
    return result;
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
    if (!setupSide(key)) return;
    const record = localDraft(key, store);
    const raw = record.raw;
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.seq < seq && !decisions.some((d) => d.id === saved.decisionId)) record.write(null);
  } catch {
    // Recovery is optional when the browser blocks storage.
  }
}
