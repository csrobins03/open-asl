import type { GameState } from '@asl/engine';

type Path = { from: string; path: string[] };

// Show planned destinations without resolving fire or moving the real counters.
export function plannedBoard(
  board: GameState,
  routes: (Path & { units: string[] })[],
  through = routes.length - 1,
) {
  const pieces = { ...board.pieces };
  for (const route of routes.slice(0, through + 1)) {
    const hex = route.path.at(-1);
    if (!hex) continue;
    for (const id of route.units) {
      const piece = board.pieces[id];
      if (
        piece?.side !== board.attacker ||
        piece.loc.kind !== 'hex' ||
        piece.loc.hex !== route.from
      )
        continue;
      pieces[id] = { ...piece, loc: { ...piece.loc, hex } };
    }
  }
  return { ...board, pieces };
}

// Match the board's hex labels without changing the IDs used for replay.
export const logLabel = (line: string) => line.replace(/\b[a-z]([A-Z]{1,2}\d+)\b/g, '$1');

export const pathLabel = ({ from, path }: Path) =>
  [from, ...path].map((hex) => hex.slice(1)).join(' → ');

export function pathArrows(routes: Path[]) {
  return routes.flatMap(({ from, path }) =>
    path.map((to, i) => ({ from: path[i - 1] ?? from, to, dashed: true })),
  );
}

// Separate disconnected moves so a new unit never appears to start at the previous destination.
export function stepLabel(steps: { from: string; to: string }[]) {
  const paths: Path[] = [];
  for (const { from, to } of steps) {
    const last = paths.at(-1);
    if (last && last.path.at(-1) === from) last.path.push(to);
    else paths.push({ from, path: [to] });
  }
  return paths.map(pathLabel).join(' · ');
}
