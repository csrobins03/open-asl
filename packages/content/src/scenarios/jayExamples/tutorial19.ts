import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_19: ScenarioDef = {
  id: 'jay-example-19',
  product: 'jay-examples',
  number: 'JAY19',
  title: 'Jay Example 19',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'Combat Example #1, “AFV Combat: Stationary,” in section 5.4.1, beginning on pg 87 of the PDF. Set up a German 2-2-8 crew with a 50L AT Gun at vK6, facing vL5-vL6, and a German 4-6-7 at vP7. The American M4A2(L) is at vR5, facing vQ5-vQ6, Crew Exposed, with its turret facing the same way. The PDF begins with a prior -1 Acquired Target counter on the tank; the scenario setup cannot seed that marker, so it starts without it. The example compares HE, AP, and APCR against a vehicle using VTT To Hit followed by the To Kill process, including hull versus turret armor, Shock, and collateral attacks against the exposed crew. The German squad can also fire on the exposed crew, while the tank demonstrates its MA and MG fire options. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 87 of PDF'],
  boards: [{ board: 'v', position: '0,0' }],
  turns: 3,
  halfFinalTurn: false,
  month: 6,
  firstSide: 'ge',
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
      side: 'ge',
      units: [{ def: 'ge.467', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vP7'] },
    },
    {
      side: 'am',
      units: [{ def: 'am.M4A2L', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vR5'], vca: 4, ce: true },
    },
  ],
  victory: [],
  ssr: [],
};
