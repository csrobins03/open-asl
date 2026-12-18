import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_21: ScenarioDef = {
  id: 'jay-example-21',
  product: 'jay-examples',
  number: 'JAY21',
  title: 'Jay Example 21: Tank vs Tank',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'Combat Example #3, “Tank vs Tank,” in section 5.4.2, beginning on pg 95 of the PDF. Set up a German Pz IVH at vK4, facing vJ4-vK5, Crew Exposed, with its turret facing vK5-vL4. Set up an American M4A2(L) at vDD7, facing vCC7-vDD6, Crew Exposed. At the start of the American MPh the tanks have no LOS because the woods at vCC7 block it. The American tank spends Delay points, starts, and enters vDD6, changing its turret as it moves to bring the German tank into LOS. The example contrasts the stationary German tank’s VTT shot with the American’s weak Bounding First Fire shot, then demonstrates Smoke, acquisition, and how the German can use its TCA to balance a better shot against protecting its hull facing. The tanks exchange fire again in later phases and turns. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 95 of PDF'],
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
      units: [{ def: 'ge.pzivh', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vK4'], vca: 3, ce: true },
    },
    {
      side: 'am',
      units: [{ def: 'am.M4A2L', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vDD7'], vca: 5, ce: true },
    },
  ],
  victory: [],
  ssr: [],
};
