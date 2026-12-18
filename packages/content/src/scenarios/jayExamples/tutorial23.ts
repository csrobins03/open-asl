import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_23: ScenarioDef = {
  id: 'jay-example-23',
  product: 'jay-examples',
  number: 'JAY23',
  title: 'Jay Example 23: How to Kill a Tiger, Revisited',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'Combat Example #5, “How to Kill a Tiger, Revisited,” in section 5.4.3, beginning on pg 109 of the PDF. Set up an American 2-2-7 crew with an 81* MTR at tW8, with the mortar facing tX7-tX8, and a German Pz VIE at tCC5, BU and facing tBB5-tCC6. The example fires HE at the Tiger using the ATT at range 6. Because this is an ATT hit, resolve it on the IFT rather than with a To Kill DR; the Tiger receives a +1 DRM because all of its AF are at least 8. Normal hits can only immobilize or shock it on very low DRs, while a Critical Hit has a greater chance of destroying or disabling it. The example asks whether the ATT shot’s chance of affecting the tank is preferable to seeking a direct AP hit. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 109 of PDF'],
  boards: [{ board: 't', position: '0,0' }],
  turns: 1,
  halfFinalTurn: true,
  month: 6,
  firstSide: 'am',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true },
    { side: 'am', name: 'American', nationality: 'am', elr: 3 },
  ],
  forces: [
    {
      side: 'am',
      units: [{ def: 'am.228c', count: 1, withSw: ['am.MTR81s'] }],
      setup: { kind: 'hexes', hexes: ['tW8', 'tW8'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.pzvie', count: 1 }],
      setup: { kind: 'hexes', hexes: ['tCC5'], vca: 3 },
    },
  ],
  victory: [],
  ssr: [],
};
