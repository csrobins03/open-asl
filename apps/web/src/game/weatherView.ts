import type { ScenarioDef, Weather, WindFrom } from '@asl/rules';
import { t, type MessageKey } from '../i18n';

/** Card-compass directions as clockwise degrees from the card's north. */
const DIR_ANGLE: Record<WindFrom, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };

/**
 * Where the card's north points on screen, as a clockwise angle in screen degrees (0 = up) for
 * the current view. The card's directions are turned to the board's through the scenario compass
 * (card north may be board east), and the board's to the screen's by the view rotation. The
 * compass rose turns by this number; it is 0 at the default view.
 */
export function northScreenAngle(scenario: ScenarioDef, rotation: number): number {
  const cardToBoard = { N: 0, E: 90, S: 180, W: 270 }[scenario.compass?.N ?? 'N'];
  return (((cardToBoard + rotation) % 360) + 360) % 360;
}

/**
 * Where the wind blows to, as a clockwise angle in screen degrees (0 = up) for the current
 * view: the card direction it blows towards, turned with the card's north.
 */
export function windScreenAngle(scenario: ScenarioDef, weather: Weather, rotation: number): number {
  const to = DIR_ANGLE[weather.wind.from] + 180;
  return (to + northScreenAngle(scenario, rotation)) % 360;
}

/**
 * Where a hexside of the hex grid points on screen, as a clockwise angle in screen degrees (0 = up) for the current
 * view: hexside 0 is the south-east side of a hex (corners clockwise from the east, `hexCorners.ts`), each next one 60°
 * further round. The full ASL wind blows toward a hexside (ASLRB B25.64, B.8).
 */
export function hexsideScreenAngle(hexside: number, rotation: number): number {
  return (((60 * hexside + 120 + rotation) % 360) + 360) % 360;
}

/** The visual effect the map draws for a sky: falling particles, a wash, or nothing. */
export type WeatherFxKind = 'snow' | 'rain' | 'fog' | 'mist' | null;

export function weatherFxKind(weather: Weather): WeatherFxKind {
  switch (weather.sky) {
    case 'fallingSnow':
      return 'snow';
    case 'rain':
      return 'rain';
    case 'fog':
      return 'fog';
    case 'mist':
      return 'mist';
    default:
      return null;
  }
}

/** The eight compass points, clockwise from north. */
const POINT = ['game.compass.n', 'game.compass.ne', 'game.compass.e', 'game.compass.se', 'game.compass.s', 'game.compass.sw', 'game.compass.w', 'game.compass.nw'] as const satisfies readonly MessageKey[];

/**
 * The compass point a hexspine (0 to 5) points to, in the card's directions: those of the compass rose. On the board's
 * own grid spine `k` points 30 + 60k degrees clockwise from the board's north; the scenario compass turns that to the
 * card's north (card north may be board east), and the nearest of the eight points names it.
 */
export function spineCompass(scenario: Pick<ScenarioDef, 'compass'>, spine: number): string {
  const cardToBoard = { N: 0, E: 90, S: 180, W: 270 }[scenario.compass?.N ?? 'N'];
  const card = (((30 + 60 * spine - cardToBoard) % 360) + 360) % 360;
  return t(POINT[Math.round(card / 45) % 8]!);
}
