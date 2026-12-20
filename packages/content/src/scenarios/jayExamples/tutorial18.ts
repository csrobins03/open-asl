import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_18: ScenarioDef = {
  id: 'jay-example-18',
  product: 'jay-examples',
  number: 'JAY18',
  title: 'Jay Example 18',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This is Movement Example #5 from section 5.4 on pg 86 of the PDF. Set up a German 2-2-8 crew and 50L AT Gun at vK6, with the Gun facing hexspine vL5-vL6, and an American M4A2(L) at vO7, buttoned up and facing vN6-vO6. At the start of the American MPh the tank is stopped and is not a Moving Target. It spends 12 MP as Delay points, then spends 1 MP to start and 1 MP to change its VCA to vN6-vN7. With no MP remaining, the tank ends its MPh in Motion and becomes a Moving Target. It was not a Moving Target during its MPh, so the German AT Gun could take up to 14 Defensive First Fire shots without the Moving Target DRM. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 86 of PDF'],
  boards: [{ board: 'v', position: '0,0' }],
  turns: 2,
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
