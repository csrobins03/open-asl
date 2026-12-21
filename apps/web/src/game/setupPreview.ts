import type { HexId, Piece, PieceId } from '@asl/engine';

/** Update only the redacted board copy. The scenario's initial carriers are placeholders until setup is confirmed. */
export function previewTheirWeapons(
  pieces: Record<PieceId, Piece>,
  weapons: Piece[],
  units: Record<PieceId, HexId>,
  placements: Record<PieceId, HexId>,
) {
  for (const { id } of weapons) {
    const weapon = pieces[id];
    if (!weapon) continue;
    const hex = placements[id];
    const carriers = hex
      ? Object.keys(units).filter((unit) => units[unit] === hex && pieces[unit])
      : [];
    // Drafts share only hexes. In a stack, show the weapon at the location without guessing who holds it.
    const loc: Piece['loc'] = !carriers.length
      ? { kind: 'offboard', edge: 'setup' }
      : carriers.length === 1
        ? { kind: 'held', by: carriers[0]! }
        : pieces[carriers[0]!]!.loc;
    pieces[id] = { ...weapon, loc };
  }
}

// Preview only public hexes. A HIP gun hides its crew and any other weapons
// the crew carries. Never spread the local draft into the public projection.
export function setupPreview(
  pending: Record<string, string>,
  swAssign: Record<string, string>,
  hipGuns: ReadonlySet<string>,
  privateUnits: Iterable<string>,
) {
  const secret = new Set(privateUnits);
  for (const gun of hipGuns) {
    const crew = swAssign[gun];
    if (crew) secret.add(crew);
  }
  const visible = Object.fromEntries(Object.entries(pending).filter(([id]) => !secret.has(id)));
  for (const [sw, carrier] of Object.entries(swAssign)) {
    if (!hipGuns.has(sw) && Object.hasOwn(visible, carrier)) visible[sw] = visible[carrier]!;
  }
  return visible;
}
