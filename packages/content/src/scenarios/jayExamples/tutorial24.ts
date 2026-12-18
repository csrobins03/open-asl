import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_24: ScenarioDef = {
  id: 'jay-example-24',
  product: 'jay-examples',
  number: 'JAY24',
  title: 'Jay Example 24: Terrain Example #1',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'Terrain Example #1 in section 5.4, beginning on pg 110 of the PDF. Set up a Russian T-34 M41 at tJ9, in Motion, facing tK9-tK10, and a German Pz IVH at tO10, BU and facing tN9-tN10. The Russian MPh example compares four ways to approach the Woods at tK9 or the Woods-Road at tK10: spend half the tank’s MP to enter the Woods and take a +3 Bog DRM; spend all its MP to enter more carefully with no Bog DRM; use the road to enter the Woods-Road without a Bog Check; or enter the Woods-Road off-road, taking a Bog Check but gaining its +1 TEM. The discussion also explains when that TEM applies to Defensive First Fire. The T-34 uses the fixed-setup Motion option to begin at tJ9 with the PDF’s VCA. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 110 of PDF'],
  boards: [{ board: 't', position: '0,0' }],
  turns: 1,
  halfFinalTurn: true,
  month: 6,
  firstSide: 'ru',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true },
    { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
  ],
  forces: [
    {
      side: 'ru',
      units: [{ def: 'ru.T34M41', count: 1 }],
      setup: { kind: 'hexes', hexes: ['tJ9'], vca: 0, motion: true },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.pzivh', count: 1 }],
      setup: { kind: 'hexes', hexes: ['tO10'], vca: 3 },
    },
  ],
  victory: [],
  ssr: [],
};
