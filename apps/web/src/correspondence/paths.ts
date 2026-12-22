import { movementHex } from '@asl/content';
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
      if (piece?.side !== board.attacker || movementHex(piece.loc) !== route.from) continue;
      pieces[id] = {
        ...piece,
        loc: piece.loc.kind === 'hex' ? { ...piece.loc, hex } : { kind: 'hex', hex },
      };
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

// Count expenditures instead of searching for the current hex. A route may
// double back through the same hex or end with a second fire window there.
export function reviewOverlay(route: Path & { completed: number }) {
  return {
    arrows: pathArrows([route]).map((a, i) => ({
      ...a,
      dashed: i >= route.completed,
      color: i < route.completed ? 0x9caab3 : 0xff8844,
    })),
  };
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

// Twelve slots, the server limit. Assign by identity, independent of queue order.
const colors = [
  0xff8844, 0x52caff, 0xffdc43, 0xbb88ff, 0x50ee99, 0xff759a, 0x48e1de, 0xe89b55, 0xb9ed55,
  0xf399f4, 0x899cff, 0xff5353,
];

export function queueOverlay(
  routes: (Path & { id: string; links?: ReturnType<typeof pathArrows> })[],
  through = routes.length - 1,
  focus?: string,
) {
  const ids = routes.map((g) => g.id).sort();
  const palette = routes.map((g) => colors[ids.indexOf(g.id)]!);
  const starts = new Map<string, number[]>();
  const arrows = routes.flatMap((g, i) => {
    if (focus ? g.id !== focus : i > through) return [];
    starts.set(g.from, [...(starts.get(g.from) ?? []), i + 1]);
    return (g.links ?? pathArrows([g])).map((a) => ({ ...a, color: palette[i]! }));
  });
  const badges = Array.from(starts, ([hex, numbers]) => ({
    hex,
    centerIfEmpty: true,
    text: numbers.join(' · '),
  }));
  return { arrows, badges, palette };
}
