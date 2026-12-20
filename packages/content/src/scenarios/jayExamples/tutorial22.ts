import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_22: ScenarioDef = {
  id: 'jay-example-22',
  product: 'jay-examples',
  number: 'JAY22',
  title: 'Jay Example 22: How to Kill a Tiger',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'Combat Example #4, “How to Kill a Tiger,” in section 5.4.2, beginning on pg 100 of the PDF. The setup is five Russian T-34 M41s against a German Tiger and an immobilized Pz IVH on board u. T-34s A and B begin stopped at uQ2 and uO3; C, D, and E begin in Motion at uN8, uM8, and uL7. The Tiger is at uT6 and the immobilized Pz IVH at uV2. The Russian plan is to maneuver into the Tiger’s side and rear arcs at point-blank range, using moving shots, VCA turns, and Intensive Fire to overwhelm it. The German player must decide when to fire, which target facing to expose, and whether to use the Tiger’s MGs to redirect its front armor. This is a long, advanced example; the history summarizes its setup and tactical lesson rather than reproducing every DR. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 100 of PDF', 'The letter designations from the PDF differ may differ from the scenario. They depend on what order the units were added to the game'],
  boards: [{ board: 'u', position: '0,0' }],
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
      units: [{ def: 'ru.T34M41', count: 3 }],
      setup: { kind: 'enter', turn: 1, edge: 'N', hexes: ['uL7', 'uM8', 'uN8'], appear: true },
    },
    {
      side: 'ru',
      units: [{ def: 'ru.T34M41', count: 1 }],
      setup: { kind: 'hexes', hexes: ['uO3'], vca: 2 },
    },
    {
      side: 'ru',
      units: [{ def: 'ru.T34M41', count: 1 }],
      setup: { kind: 'hexes', hexes: ['uQ2'], vca: 2 },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.pzvie', count: 1 }],
      setup: { kind: 'hexes', hexes: ['uT6'], vca: 4 },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.pzivh', count: 1 }],
      setup: { kind: 'hexes', hexes: ['uV2'], vca: 5 },
    },
  ],
  victory: [],
  ssr: [
    {
      module: 'set-up-immobilized',
      params: { side: 'ge', hexes: ['uV2'] },
      text: 'The German Pz IVH at uV2 begins immobilized.',
    },
  ],
};
