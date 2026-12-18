import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_17: ScenarioDef = {
  id: 'jay-example-17',
  product: 'jay-examples',
  number: 'JAY17',
  title: 'Jay Example 17',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This is Movement Example #4 from section 5.4 on pg 85 of the PDF. Set up a German 2-2-8 crew and 50L AT Gun at vK6, with the Gun facing hexspine vL5-vL6, and an American M4A2(L) at vO7, buttoned up and facing vN6-vO6, already in Motion. The tank changes its VCA to vN6-vN7 for 1 MP, enters vN7 for 4 MP (paying 3 extra), moves to vM8 for 2 MP, changes its VCA to vK8-vL7 for 1 MP, enters vK8 for 5 MP, and stops for its final MP. It ends stopped but remains a Moving Target until the end of the American Player Turn. The American tank uses the fixed-setup Motion option to begin the MPh at vO7 already in Motion and with the PDF’s VCA. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 85 of PDF'],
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
      setup: { kind: 'hexes', hexes: ['vO7'], vca: 4, motion: true },
    },
  ],
  victory: [],
  ssr: [],
};
