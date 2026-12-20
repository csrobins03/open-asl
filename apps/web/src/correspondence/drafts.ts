import { localDraft, checkRevision, type DraftRevision, type DraftStore } from '../game/localDraft';

export interface DraftScope extends DraftRevision {
  uid: string;
  matchId: string;
  side: string;
  kind: 'movement' | 'defense' | 'orders' | 'exercise';
  decisionId: string;
}

// One slot per seat and kind. Never restore or publish data until the
// authoritative position is known. Merely reading history leaves it alone.
export function openDraft<T>(
  scope: DraftScope,
  restore: (value: unknown) => T,
  store?: DraftStore,
) {
  const { uid, matchId, side, kind, decisionId, runtime, count, revision } = scope;
  const key = 'asl.correspondence.v1.' + JSON.stringify([uid, matchId, side, kind]);
  const slot = localDraft(key, store);
  let value: T | undefined;
  let issue: 'stale' | 'invalid' | 'conflict' | undefined;
  if (slot.raw !== null) {
    try {
      const saved = JSON.parse(slot.raw);
      issue =
        checkRevision(saved, scope) ?? (saved.decisionId === decisionId ? undefined : 'stale');
      if (!issue) value = restore(saved.data);
    } catch {
      issue = 'invalid';
    }
  }
  return {
    key,
    value,
    issue,
    current: () => issue !== 'conflict' && slot.current(),
    save: (data: T) =>
      issue === 'conflict'
        ? ('conflict' as const)
        : slot.write({ decisionId, runtime, count, revision, data }),
    clear: () => (issue === 'conflict' ? ('conflict' as const) : slot.write(null)),
  };
}
