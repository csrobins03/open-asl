import type { Piece, QueryEnv } from '@asl/engine';
import { UNINSPECTED, UNKNOWN_DEF_ID, byId, stackOrder, vehicle as vehicleDef } from '@asl/rules';

/**
 * The personnel and vehicles of a hex, bottom to top, side by side. A side's Infantry lie beneath its vehicle: only
 * Passengers and Riders go on top of the vehicle counter (ASLRB A5.3), so Infantry drawn above it would read as riding
 * (Starter Kit play has none). A wreck is no vehicle in play and stays at the bottom, under the Infantry in its hex. The
 * selected vehicle of an offboard pile is the top one. Then the "?" stand-in: a concealment counter sits on top of the
 * concealed units only (SK4 8.3), so the side's Known units in the hex go above it and stay in view; the Infantry in
 * stacking order (a leader on top of the MMC he is stacked on, SK1 3.8). In its owner's view the concealed (and HIP)
 * units wear their own "?", so they go under the side's unconcealed units the same way: a Known unit that joins a
 * concealed stack sits on top of its "?", not among the concealed units where it would look concealed.
 */
export function personnelStack(env: QueryEnv, people: Piece[], selected?: ReadonlySet<string>): Piece[] {
  return [...new Set(people.map((p) => p.side))].sort().flatMap((side) => {
    const mine = people.filter((p) => p.side === side);
    // A stack this seat may not inspect (full ASL A12.16): its stand-in is the counters beneath everything shown.
    const uninspected = mine.filter((p) => p.defId === UNKNOWN_DEF_ID && p.tags[UNINSPECTED] === true);
    const standIns = mine.filter((p) => p.defId === UNKNOWN_DEF_ID && p.tags[UNINSPECTED] !== true);
    const known = mine.filter((p) => p.defId !== UNKNOWN_DEF_ID);
    const under = (p: Piece) => p.tags['concealed'] === true || p.tags['hip'] === true;
    const isVehicle = (p: Piece) => !!vehicleDef(env as never, p);
    const wrecks = known.filter((p) => isVehicle(p) && p.tags['wreck']).sort(byId);
    const vehicles = known.filter((p) => isVehicle(p) && !p.tags['wreck']).sort((a, b) => Number(!!selected?.has(a.id)) - Number(!!selected?.has(b.id)) || byId(a, b));
    const infantry = stackOrder(env as never, known.filter((p) => !isVehicle(p)));
    return [
      ...uninspected,
      ...wrecks,
      ...infantry.filter(under),
      ...vehicles.filter(under),
      ...standIns,
      ...infantry.filter((p) => !under(p)),
      ...vehicles.filter((p) => !under(p)),
    ];
  });
}
