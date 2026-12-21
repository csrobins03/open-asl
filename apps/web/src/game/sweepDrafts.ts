import type { MatchDoc } from '@asl/platform';
import { localDraft, type DraftStore } from './localDraft';
import { finishCorrespondence, sweepCorrespondence } from '../correspondence/drafts';
import { setupKey, sweepSetup } from './setupStorage';

// One scan per page load. Each policy handles only its own keys.
export function sweepDrafts(store?: Storage) {
  try {
    store ??= localStorage;
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (!key) continue;
      sweepSetup(key, store);
      sweepCorrespondence(key, store);
    }
  } catch {
    // A blocked Storage getter or enumeration must never block startup.
  }
}

export function finishDrafts(
  uid: string,
  id: string,
  match: Pick<MatchDoc, 'seats' | 'status'>,
  store?: DraftStore,
) {
  if (!['abandoned', 'cancelled', 'complete'].includes(match.status)) return;
  for (const [side, seat] of Object.entries(match.seats)) {
    if (seat?.uid !== uid) continue;
    localDraft(setupKey(uid, id, side), store).write(null);
    finishCorrespondence(uid, id, side, store);
  }
}
