// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Assets, Texture } from 'pixi.js';
import { DEMO_VEHICLES_SCENARIO, newGame } from '@asl/content';
import * as printedArt from '../src/board/printedTankArt';
import type { Statics } from '@asl/rules';
import { makeEngine } from '../../../packages/rules/test/fixtures';
import type { BoardFx } from '../src/fx/useGameFx';

/**
 * Regression guard for the board canvas. BoardView builds its Pixi application once and keeps
 * it for the life of the match; when a prop it was set up with is replaced by a fresh value of
 * the same content (as every React render of a parent can do), the canvas must NOT be torn down
 * and rebuilt. A rebuild blanks the screen, drops the running animations and loses any effect
 * (tracer, burst, result) that arrived with that state change.
 */

const pixi = vi.hoisted(() => ({ inits: 0, destroys: 0, tickers: [] as (() => void)[], graphics: [] as { calls: string[]; visible: boolean }[], apps: [] as { ticker: { started: boolean } }[], live: [] as Record<string, unknown>[] }));

vi.mock('pixi.js', () => {
  // A stand-in Pixi: every display object is a recorder whose methods are chainable no-ops.
  const node = (): any => {
    const o: Record<string, any> = {
      calls: [] as string[],
      children: [] as unknown[],
      x: 0,
      y: 0,
      alpha: 1,
      visible: true,
      width: 0,
      height: 0,
      then: undefined, // never thenable, so `await` resolves with it as-is
      position: { x: 0, y: 0, set(x: number, y = x) { this.x = x; this.y = y; } },
      scale: { x: 1, y: 1, set() {} },
      anchor: { set() {} },
      pivot: { set() {} },
      style: {},
      context: { instructions: [] as unknown[] },
      destroyed: false,
    };
    pixi.live.push(o);
    const p: any = new Proxy(o, {
      // As in Pixi, a destroyed Sprite has lost its geometry: giving it a texture throws.
      set: (t, k, v) => {
        if (k === 'texture' && t['destroyed']) throw new TypeError("Cannot read properties of null (reading 'x')");
        t[k as string] = v;
        return true;
      },
      get: (t, k) => {
        if (k in t) return t[k as string];
        if (typeof k === 'symbol') return undefined;
        return (...args: unknown[]) => {
          t['calls'].push(k as string);
          if (k === 'addChild') t['children'].push(...args);
          return p;
        };
      },
    });
    return p;
  };
  class Application {
    canvas = Object.assign(document.createElement('canvas'), { setPointerCapture() {} });
    stage = node();
    screen = { width: 800, height: 600 };
    // The board listens for the renderer's resize to keep the map in view.
    renderer = { on() {} };
    ticker = {
      deltaMS: 16,
      maxFPS: 0,
      started: true,
      add: (fn: () => void) => pixi.tickers.push(fn),
      start() {
        this.started = true;
      },
      stop() {
        this.started = false;
      },
    };
    constructor() {
      pixi.apps.push(this);
    }
    async init() {
      pixi.inits++;
    }
    destroy() {
      pixi.destroys++;
      // `destroy(true, { children: true })` takes every display object of this stage with it.
      for (const o of pixi.live) o['destroyed'] = true;
      pixi.live.length = 0;
    }
  }
  const plain = class {
    constructor() {
      return node();
    }
  };
  const Graphics = class {
    constructor() {
      const g = node();
      pixi.graphics.push(g);
      return g;
    }
  };
  return { UPDATE_PRIORITY: { UTILITY: -50 }, Application, Assets: { load: vi.fn(async () => node()), unload: async () => {} }, Container: plain, Graphics, Sprite: plain, NineSliceSprite: plain, Text: plain, Texture: plain, Rectangle: plain };
});

const { BoardView, showLaneLayers, showUnitLayers } = await import('../src/board/BoardView');
const { boardImage, counterImage } = await import('../src/game/assets');
const { resetArtLoads } = await import('../src/board/boardArt');

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { engine, state } = makeEngine({
  pieces: [
    { id: 'a1', def: 'am.747', side: 'am', hex: 'yN5' },
    { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yP5' },
  ],
});
const statics = engine.statics as Statics;
const placements = [{ board: 'y', x: 0, y: 0 }];
const noop = () => {};

/** Lets the async Pixi setup and texture loads run to completion. */
async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  pixi.inits = pixi.destroys = 0;
  pixi.tickers.length = pixi.graphics.length = pixi.apps.length = pixi.live.length = 0;
  vi.restoreAllMocks();
  resetArtLoads();
});

async function mount(props: Partial<Parameters<typeof BoardView>[0]> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const render = (p: Partial<Parameters<typeof BoardView>[0]>) =>
    act(() => root!.render(<BoardView state={state} statics={statics} placements={placements} overlay={{}} onHexClick={noop} {...props} {...p} />));
  await render({});
  await settle();
  return render;
}

describe('BoardView keeps its canvas across renders', () => {
  it('builds the Pixi application once and keeps it when the game state changes', async () => {
    const render = await mount({ offboard: statics.map.offboard('N'), objectives: [] });
    expect(pixi.inits).toBe(1);

    // Every action yields a new state; parents also tend to hand down fresh arrays of the same hexes.
    const next = { ...state, pieces: { ...state.pieces } };
    await render({ state: next, offboard: statics.map.offboard('N'), objectives: [] });
    await settle();
    expect(pixi.inits).toBe(1);
    expect(pixi.destroys).toBe(0);
  });

  it('rebuilds only when the map itself changes (a rotation)', async () => {
    const render = await mount({ rotation: 0 });
    expect(pixi.inits).toBe(1);
    await render({ rotation: 90 });
    await settle();
    expect(pixi.destroys).toBe(1);
    expect(pixi.inits).toBe(2);
  });

  it('plays a tracer that arrives with a state change', async () => {
    const render = await mount({ offboard: statics.map.offboard('N') });
    const before = pixi.graphics.length;
    const fx: BoardFx[] = [{ id: 1, kind: 'tracer', from: ['yN5'], to: 'yP5', color: 0xffc85a }];
    await render({ state: { ...state, pieces: { ...state.pieces } }, offboard: statics.map.offboard('N'), fx });
    await settle();
    // One animation frame: the tracer draws its line and muzzle flash.
    for (const tick of pixi.tickers) tick();
    const drawn = pixi.graphics.slice(before).filter((g) => g.calls.includes('lineTo') && g.calls.includes('circle'));
    expect(pixi.inits).toBe(1);
    expect(drawn.length).toBeGreaterThan(0);
  });

  it('stops rendering when nothing moves, and starts again when the picture changes', async () => {
    const render = await mount({ offboard: statics.map.offboard('N') });
    const app = pixi.apps.at(-1)!;
    const tickAll = () => {
      for (const tick of pixi.tickers) tick();
    };
    // Just after a change the loop runs; a moment later, with nothing animating, it stops.
    tickAll();
    expect(app.ticker.started).toBe(true);
    const t0 = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(t0 + 5000);
    tickAll();
    expect(app.ticker.started).toBe(false);
    // A new position wakes it.
    await render({ state: { ...state, pieces: { ...state.pieces } }, offboard: statics.map.offboard('N') });
    await settle();
    expect(app.ticker.started).toBe(true);
    // An effect keeps it running until the effect is done, however long the board was idle before.
    vi.spyOn(performance, 'now').mockReturnValue(t0 + 10_000);
    tickAll();
    expect(app.ticker.started).toBe(false);
    const fx: BoardFx[] = [{ id: 2, kind: 'tracer', from: ['yN5'], to: 'yP5', color: 0xffc85a }];
    await render({ state: { ...state, pieces: { ...state.pieces } }, offboard: statics.map.offboard('N'), fx });
    await settle();
    vi.spyOn(performance, 'now').mockReturnValue(t0 + 10_400);
    tickAll();
    expect(app.ticker.started).toBe(true);
    vi.spyOn(performance, 'now').mockReturnValue(t0 + 30_000);
    tickAll();
    tickAll();
    expect(app.ticker.started).toBe(false);
  });
});

it('shows the classic TCA when the rotating marker fails to load (SK4 3.2.4)', async () => {
  const game = newGame(DEMO_VEHICLES_SCENARIO, 'missing-turret', { los: 'grid' });
  const front = new Texture();
  vi.spyOn(printedArt, 'printedTankLayers').mockReturnValue({ x: 30, y: 30, hull: front, roofWidth: 12, stock: 0xffffff });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const load = vi.spyOn(Assets, 'load').mockImplementation(async url => {
    if (String(url).endsWith('tca-bu.svg')) throw new Error('Missing marker');
    return front;
  });
  const tank = { id: 'tank', defId: 'am.M4A3', side: 'am', loc: { kind: 'hex' as const, hex: 'yM2' }, tags: { vca: 1, ca: 2 } };
  await mount({ statics: game.engine.statics as Statics, state: { ...game.state, pieces: { tank } } });
  expect(load).toHaveBeenCalledWith(expect.stringContaining('tca-bu.svg'));
  expect(pixi.graphics.some(g => g.calls.join(',').includes('moveTo,lineTo,stroke,moveTo,lineTo,stroke,circle,fill,stroke'))).toBe(true);
});

it('draws a turreted vehicle again after the map is rotated (SK4 3.2.4)', async () => {
  const game = newGame(DEMO_VEHICLES_SCENARIO, 'rotate-turret', { los: 'grid' });
  const front = new Texture();
  vi.spyOn(printedArt, 'printedTankLayers').mockReturnValue({ x: 30, y: 30, hull: front, roofWidth: 12, stock: 0xffffff });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(Assets, 'load').mockImplementation(async () => new Texture());
  // Turret turned off the hull's front: the rotating marker shows and the counter takes its turned face.
  const tank = { id: 'tank', defId: 'am.M4A3', side: 'am', loc: { kind: 'hex' as const, hex: 'yM2' }, tags: { vca: 1, ca: 2, tca: 3 } };
  const props = { statics: game.engine.statics as Statics, state: { ...game.state, pieces: { tank } } };
  const render = await mount({ ...props, rotation: 0 });
  // The first setup recorded the turret (the board's controls re-aim it on every redraw).
  expect(warn).not.toHaveBeenCalledWith('[board] setup failed', expect.anything());
  for (const rotation of [90, 180]) {
    await render({ ...props, rotation });
    await settle();
  }
  expect(pixi.inits).toBe(3);
  // Each rebuild ran to the end: no counter of the destroyed stage was touched.
  expect(warn).not.toHaveBeenCalledWith('[board] setup failed', expect.anything());
});

describe('hiding the counters to see the terrain', () => {
  it('hides what is drawn for the units but keeps the Control chits, which say who holds each building', () => {
    const L = { highlights: { visible: true }, control: { visible: true }, ca: { visible: true }, pieces: { visible: true }, fx: { visible: true }, top: { visible: true }, threads: { visible: true }, controls: { visible: true } };
    showUnitLayers(L, false);
    expect(L).toMatchObject({ pieces: { visible: false }, ca: { visible: false }, highlights: { visible: false }, top: { visible: false }, fx: { visible: false }, controls: { visible: false }, control: { visible: true } });
    // A LOS thread stays: the terrain it crosses is what the units are hidden to see.
    expect(L.threads.visible).toBe(true);
    showUnitLayers(L, true);
    expect(Object.values(L).every((l) => l.visible)).toBe(true);
  });

  it('a Fire Lane is a marker (ASLRB A9.22): its ribbon stays when the units are hidden and goes when the markers are', () => {
    const L = { highlights: { visible: true }, ca: { visible: true }, pieces: { visible: true }, fx: { visible: true }, top: { visible: true }, controls: { visible: true }, lanes: { visible: true }, laneTop: { visible: true } };
    showUnitLayers(L, false);
    expect(L).toMatchObject({ pieces: { visible: false }, lanes: { visible: true }, laneTop: { visible: true } });
    showLaneLayers(L, false);
    expect(L).toMatchObject({ lanes: { visible: false }, laneTop: { visible: false } });
    showLaneLayers(L, true);
    expect(L).toMatchObject({ lanes: { visible: true }, laneTop: { visible: true } });
  });
});

describe('board art that never arrives', () => {
  const isBoard = (u: unknown) => String(u).split('?')[0] === boardImage('y');

  it('draws the map and its counters without the art, and a new mount asks for the art under a fresh URL', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const asked: string[] = [];
      // The board image request stalls forever (as a dropped request does in Pixi's loader cache); counters load.
      const load = vi.spyOn(Assets, 'load').mockImplementation(((u: string) => {
        asked.push(String(u));
        return isBoard(u) ? new Promise(() => {}) : Promise.resolve(new Texture());
      }) as never);
      const host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root!.render(<BoardView state={state} statics={statics} placements={placements} overlay={{}} onHexClick={noop} />));
      await act(async () => await vi.advanceTimersByTimeAsync(10_000));
      // The counters were drawn: their art was asked for after the board art stalled.
      expect(asked).toContain(counterImage('am.747', false)!);
      // Every attempt stalls: the pane says so and offers a reload.
      await act(async () => await vi.advanceTimersByTimeAsync(30_000));
      expect(host.querySelector('.board-art-missing')?.textContent).toContain('Map art did not load');
      const firstMount = asked.filter(isBoard);
      expect(new Set(firstMount).size).toBe(firstMount.length);

      // Leaving and coming back: the art is asked for again, under a URL no stalled request holds.
      act(() => root!.unmount());
      load.mockImplementation(((u: string) => {
        asked.push(String(u));
        return Promise.resolve(new Texture());
      }) as never);
      root = createRoot(host);
      const before = asked.length;
      await act(async () => root!.render(<BoardView state={state} statics={statics} placements={placements} overlay={{}} onHexClick={noop} />));
      await act(async () => await vi.advanceTimersByTimeAsync(1000));
      const again = asked.slice(before).filter(isBoard);
      expect(again.length).toBe(1);
      expect(firstMount).not.toContain(again[0]);
      expect(host.querySelector('.board-art-missing')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});


describe('independent objective and Control visibility', () => {
  it('toggles live layers without replacing the canvas or affecting any other graphics', async () => {
    const render = await mount();
    const initial = new Map(pixi.graphics.map((g) => [g, g.visible]));
    await render({ hideObjectives: true }); await settle();
    const objectives = pixi.graphics.filter((g) => initial.has(g) && initial.get(g) !== g.visible);
    expect(objectives).toHaveLength(1);
    expect(objectives[0]!.visible).toBe(false);
    await render({ hideObjectives: true, hideControlMarkers: true }); await settle();
    const hidden = pixi.graphics.filter((g) => initial.has(g) && initial.get(g) !== g.visible);
    expect(hidden).toHaveLength(2);
    const control = hidden.find((g) => g !== objectives[0])!;
    await render({ hideObjectives: false, hideControlMarkers: true }); await settle();
    expect(objectives[0]!.visible).toBe(true);
    expect(control.visible).toBe(false);
    await render({ hideObjectives: false, hideControlMarkers: false }); await settle();
    expect(pixi.graphics.every((g) => !initial.has(g) || initial.get(g) === g.visible)).toBe(true);
    expect(pixi.inits).toBe(1);
    expect(pixi.destroys).toBe(0);
  });

  it('applies hidden choices when asynchronous board initialization finishes', async () => {
    const render = await mount({ hideObjectives: true, hideControlMarkers: true });
    const initial = new Map(pixi.graphics.map((g) => [g, g.visible]));
    await render({ hideObjectives: false, hideControlMarkers: false }); await settle();
    const changed = pixi.graphics.filter((g) => initial.has(g) && initial.get(g) !== g.visible);
    expect(changed).toHaveLength(2);
    expect(changed.every((g) => g.visible)).toBe(true);
    expect(pixi.inits).toBe(1);
  });
});

describe('a handle on the map is not the hex beneath it', () => {
  it('pointing at a handle hovers no hex (no stack card opens under it); clicking it runs the handle alone', async () => {
    const { playableBounds } = await import('../src/board/crop');
    const { hexPixel, GEO } = await import('@asl/rules');
    const hovered: (string | null)[] = [];
    const clicked: string[] = [];
    const onClick = vi.fn();
    const control = { id: 'h', hex: 'yN5', angle: 0, dist: 0.75, glyph: '✓', tag: 'JOIN CHECK', tone: 'hull' as const, onClick };
    await mount({ overlay: { controls: [control] }, onHexHover: (h) => hovered.push(h), onHexClick: (h) => clicked.push(h) });
    const canvas = pixi.apps.at(-1)!.canvas as unknown as HTMLCanvasElement;
    // The handle stands three quarters of a hex height above the hex centre, in view space (the map at scale 1, no pan).
    const b = playableBounds(placements);
    const c = hexPixel(statics.map.hex('yN5')!.cube);
    const at = { clientX: c.x - (b.x0 - 72), clientY: c.y - (b.y0 - 72) - 0.75 * GEO.px.hexHeight };
    const fire = (type: string, p: { clientX: number; clientY: number }) => act(() => void canvas.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, ...p }), { pointerId: 1, pointerType: 'mouse' })));
    // The hex centre itself is hovered as usual.
    fire('pointermove', { clientX: at.clientX, clientY: c.y - (b.y0 - 72) });
    expect(hovered.at(-1)).toBe('yN5');
    fire('pointermove', at);
    expect(canvas.style.cursor).toBe('pointer');
    expect(hovered.at(-1)).toBeNull();
    fire('pointerdown', at);
    fire('pointerup', at);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([]);
  });
});

describe('opening the unit wheel on a raised stack', () => {
  it('uses the visible counter over the hex edge, but keeps pings and bare map clicks on the map', async () => {
    const { playableBounds } = await import('../src/board/crop');
    const { hexPixel } = await import('@asl/rules');
    const pile = makeEngine({
      pieces: [
        ...['a1', 'a2', 'a3', 'a4'].map((id) => ({ id, def: 'am.747', side: 'am', hex: 'yN5' })),
        { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yO5' },
      ],
    });
    const wheel = vi.fn();
    const ping = vi.fn();
    const render = await mount({ state: pile.state, statics: pile.engine.statics as Statics, onHexContextMenu: wheel, onHexClick: ping });
    const canvas = pixi.apps.at(-1)!.canvas as unknown as HTMLCanvasElement;
    const b = playableBounds(placements);
    const c = hexPixel(statics.map.hex('yN5')!.cube);
    const at = { clientX: c.x - b.x0 + 72 + 30, clientY: c.y - b.y0 + 72 - 26 };
    const click = (opts: MouseEventInit = {}) => act(() => {
      canvas.dispatchEvent(new MouseEvent('contextmenu', { button: 2, ...at, ...opts }));
    });
    click({ ctrlKey: true, button: 0 });
    const neighbor = ping.mock.calls[0]![0];
    expect(neighbor).toBe('yO5');
    click();
    expect(wheel).toHaveBeenLastCalledWith('yN5', { x: at.clientX, y: at.clientY });
    // The top of N5 also covers the left edge of O5's own counter.
    click({ clientX: at.clientX + 4 });
    expect(wheel).toHaveBeenLastCalledWith('yN5', expect.anything());
    click({ clientX: at.clientX + 10 });
    expect(wheel).toHaveBeenLastCalledWith(neighbor, expect.anything());
    await render({ hidePieces: true });
    click();
    expect(wheel).toHaveBeenLastCalledWith(neighbor, expect.anything());
    await render({ state, hidePieces: false });
    click();
    expect(wheel).toHaveBeenLastCalledWith(neighbor, expect.anything());
    await render({ state: pile.state });
    act(() => {
      canvas.dispatchEvent(Object.assign(new MouseEvent('pointerdown', at), { pointerId: 2, pointerType: 'touch' }));
    });
    click();
    expect(wheel).toHaveBeenLastCalledWith('yN5', expect.anything());
  });
});
