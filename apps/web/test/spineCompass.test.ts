import { describe, expect, it } from 'vitest';
import { cubeNeighbors } from '@asl/engine';
import { hexPixel, spineDirections } from '@asl/rules';
import { northScreenAngle, spineCompass } from '../src/game/weatherView';

/*
 * A vehicle's facing and a Covered Arc are named in the card's directions, the ones the compass rose shows: on a card
 * whose north arrow points to the board's east (boards upright, north to the right), a hull facing the board's
 * north-west faces the card's south-west.
 */

const NORTH_RIGHT = { N: 'E', E: 'S', S: 'W', W: 'N' } as const;
const TURNED = { N: 'S', E: 'W', S: 'N', W: 'E' } as const;

/** Where spine `k` points on the board's own grid, clockwise degrees from the board's north. */
const boardAngle = (k: number) => {
  const c = { q: 0, r: 0, s: 0 };
  const [i, j] = spineDirections(k);
  const n = cubeNeighbors(c);
  const [o, a, b] = [hexPixel(c), hexPixel(n[i]!), hexPixel(n[j]!)];
  return ((Math.atan2((a.x + b.x) / 2 - o.x, -((a.y + b.y) / 2 - o.y)) * 180) / Math.PI + 360) % 360;
};

describe('a hexspine named in the card compass', () => {
  it('the board grid puts spine k at 30 + 60k degrees, as the names assume', () => {
    for (let k = 0; k < 6; k++) expect(Math.round(boardAngle(k))).toBe(30 + 60 * k);
  });

  it('a card with north up names the spines NE, E, SE, SW, W, NW', () => {
    expect([0, 1, 2, 3, 4, 5].map((k) => spineCompass({}, k))).toEqual(['NE', 'E', 'SE', 'SW', 'W', 'NW']);
  });

  it('north to the right: the hull the board calls NW faces the card south-west, as the compass rose shows it', () => {
    expect([0, 1, 2, 3, 4, 5].map((k) => spineCompass({ compass: NORTH_RIGHT }, k))).toEqual(['NW', 'N', 'NE', 'SE', 'S', 'SW']);
    // On screen at the default view: the rose's north is up, and spine 5 points 240 degrees round from it.
    const rotation = 270; // GameScreen turns the board so the card's north is up (`northUp` for a card north to the board's east)
    expect(northScreenAngle({ compass: NORTH_RIGHT } as never, rotation)).toBe(0);
    expect(Math.round((boardAngle(5) + rotation) % 360)).toBe(240);
  });

  it('a board turned 180 degrees reverses every name', () => {
    expect([0, 1, 2, 3, 4, 5].map((k) => spineCompass({ compass: TURNED }, k))).toEqual(['SW', 'W', 'NW', 'NE', 'E', 'SE']);
  });
});
