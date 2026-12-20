import type { Decision, GameState, Piece, QueryEnv } from '@asl/engine';
import {
  FORTIFY_DECISION,
  fortifiableBuildings,
  fortifiableLocations,
  fortCounters,
  fortPlaceIllegal,
  setDcPlaceIllegal,
  setDcRecords,
  type FortPlacement,
  type MineBelt,
  type SetDcPlacement,
  type Statics,
} from '@asl/rules';
import type { CzDraft } from './cz58Entries';
import { provisionalDetonator } from './setDcSetup';

// Only persistent choices. The currently selected tool, wheel and confirmation
// dialog are transient. Sets are stored as arrays and rebuilt by the composer.
export interface SetupChoices extends Partial<CzDraft> {
  ca?: Record<string, number>;
  tca?: Record<string, number>;
  openGuns?: string[];
  ce?: string[];
  dugIn?: string[];
  concealed?: string[];
  beneath?: string[];
  commissars?: string[];
  forts?: FortPlacement[];
  belts?: MineBelt[];
  charges?: SetDcPlacement[];
  fortPicks?: string[];
}

// Use the same provisional counters for the board and for validation on reload.
// In particular, a draft pillbox creates a Location that isn't in the recording yet.
export function withSetupForts(
  base: GameState,
  side: string,
  forts: FortPlacement[],
  belts: MineBelt[],
) {
  if (!forts.length) return base;
  const prev = (base.ext['asl.fortifications'] as { counters: unknown[] } | undefined) ?? {
    counters: [],
  };
  const counters = [
    ...prev.counters,
    ...forts.map((c, i) => ({ ...c, id: side + '.draft' + (i + 1), side })),
  ];
  const placed = {
    ...prev,
    counters,
    ...(belts.length ? { belts: belts.map((b) => ({ ...b, side })) } : {}),
  };
  return { ...base, ext: { ...base.ext, 'asl.fortifications': placed } };
}

const arc = (n: number) => Number.isInteger(n) && n >= 0 && n < 6;
const list = (ids: string[] | undefined, valid: (id: string) => boolean) =>
  ids === undefined ||
  (Array.isArray(ids) && ids.every((id) => typeof id === 'string' && valid(id)));
function record<T>(map: Record<string, T> | undefined, valid: (id: string, v: T) => boolean) {
  return (
    map === undefined ||
    (!!map &&
      typeof map === 'object' &&
      !Array.isArray(map) &&
      Object.entries(map).every(([id, v]) => valid(id, v)))
  );
}

export function validChoices(
  env: QueryEnv,
  d: Decision,
  units: Piece[],
  weapons: Piece[],
  c: SetupChoices,
) {
  const side = d.owner;
  const unit = (id: string) => units.some((p) => p.id === id);
  const weapon = (id: string) => weapons.some((p) => p.id === id);
  const { map: board, scenario } = env.statics as Statics;
  const allowance = scenario.forces.reduce(
    (n, f) => n + (f.side === side ? (f.concealment ?? 0) : 0),
    0,
  );
  const hex = (id: string) => !!(board.hex(id) || board.offboardHex(id));
  if (c.fortPicks?.length) {
    if (d.kind !== FORTIFY_DECISION) return false;
    const eligible =
      d.data?.['unit'] === 'location'
        ? fortifiableLocations(env, side)
        : fortifiableBuildings(env, side);
    if (!list(c.fortPicks, (id) => eligible.includes(id))) return false;
  } else if (c.fortPicks !== undefined && !Array.isArray(c.fortPicks)) return false;
  if (
    !list(c.openGuns, weapon) ||
    ![c.ce, c.dugIn, c.concealed, c.beneath, c.commissars].every((xs) => list(xs, unit)) ||
    !record(c.ca, (id, n) => (unit(id) || weapon(id)) && arc(n)) ||
    !record(c.tca, (id, n) => unit(id) && arc(n)) ||
    !list(c.big, hex) ||
    !record(c.bigCa, (id, n) => hex(id) && arc(n)) ||
    !record(c.dummies, (id, n) => hex(id) && Number.isInteger(n) && n >= 0 && n <= allowance) ||
    !record(
      c.dummies58,
      (id, x) =>
        hex(id) &&
        Number.isInteger(x.n) &&
        x.n > 0 &&
        x.n <= allowance &&
        arc(x.ca) &&
        ['gun', 'vehicle'].includes(x.claim),
    )
  )
    return false;
  const { forts = [], belts = [], charges = [] } = c;
  if (!Array.isArray(forts) || !Array.isArray(belts) || !Array.isArray(charges)) return false;
  if (forts.length || belts.length) {
    if (fortCounters(env).some((x) => x.side === side)) {
      // An intermediate fort.place was accepted before the unit placements.
      delete c.forts;
      delete c.belts;
    } else if (
      forts.some(
        (x) =>
          typeof x.hidden !== 'boolean' ||
          !['foxhole', 'trench', 'ditch', 'wire', 'roadblock', 'pillbox', 'mines'].includes(x.kind),
      ) ||
      fortPlaceIllegal(env, side, forts, belts)
    )
      return false;
  }
  if (charges.length) {
    if (setDcRecords(env).some((x) => x.side === side && !x.setIn)) delete c.charges;
    else {
      const standIn = provisionalDetonator(env, side, []) ?? '';
      if (
        charges.some(
          (x) =>
            typeof x.detonator !== 'string' ||
            (x.hidden !== undefined && typeof x.hidden !== 'boolean'),
        ) ||
        setDcPlaceIllegal(
          env,
          side,
          charges.map((x) => ({ ...x, detonator: x.detonator || standIn })),
        )
      )
        return false;
    }
  }
  return true;
}
