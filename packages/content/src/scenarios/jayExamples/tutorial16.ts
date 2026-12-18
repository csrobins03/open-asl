import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_16: ScenarioDef = {
  id: 'jay-example-16',
  product: 'jay-examples',
  number: 'JAY16',
  title: 'Jay Example 16',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This is Movement Example #3 from section 5.4 on pg 84 of the PDF. Set up a German 2-2-8 crew and 50L AT Gun at vK6, with the Gun facing hexspine vL5-vL6, and an American M4A2(L) at vO7, buttoned up and facing vN6-vO6. At the beginning of the American MPh the tank is stopped, not in Motion, and not a Moving Target. The illustrated move spends 1 MP to start, 1 MP to change the VCA to vN6-vN7, 1 MP to enter vN7, 1 MP to enter vM8, and 1 MP to stop; the remaining 9 MP are spent as Delay points in vM8. Entering vN7 moves the tank out of the AT Gun’s LOS and makes it a Moving Target. The example helps distinguish a vehicle that is currently moving during its MPh, a vehicle in Motion between turns, a stopped or non-stopped vehicle, and a vehicle’s Moving Target status. A tank that enters a new hex remains a Moving Target until the end of that Player Turn, even after it stops. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 84 of PDF'],
  boards: [{ board: 'v', position: '0,0' }],
  turns: 3,
  halfFinalTurn: false,
  month: 6,
  firstSide: 'am',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true },
    { side: 'am', name: 'American', nationality: 'am', elr: 3 },
  ],
  forces: [
    {
      side: 'ge',
      units: [{ def: 'ge.228c', count: 1, withSw: ['ge.AT50L'] }],
      setup: { kind: 'hexes', hexes: ['vK6', 'vK6'] },
    },
    {
      side: 'am',
      units: [{ def: 'am.M4A2L', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vO7'], vca: 5 },
    },
  ],
  victory: [],
  ssr: [],
};
