import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, PieceId } from '@asl/engine';
import { MOL_DFF, MOL_USED, moveState, statics } from '@asl/rules';
import { mulberry, playRandom, scenarioById, weightedPicker } from '../../src';
import { turnBoundaryCheck, isSpray, isMgOption, isSearchOption } from '../randomPlayChecks';
import { slow } from '../../../../testing/slow';
import { withoutSnipers } from '../snipers';

/**
 * Weighted random play of Flamethrowers and Molotov Cocktails (ASLRB A22.3, A22.32, A22.34, A22.611, A22.6111, A22.612,
 * A22.613): T18 from the start and from each of its fixtures, weighted toward every MOL attack `legal()` lists (at units and
 * at AFVs), the FT at Long Range and at AFVs, and Kindling with a MOL, with stacks walking toward the enemy so that PBF
 * attacks come up.
 *
 * Counts MOL Checks by unit type and result, coloured 1s and 6s, Flames from a MOL, MOL and FT To Kill results, FT
 * Collateral Attacks. After every action: no FT attack is voided by a LOS Hindrance; every unit that made a MOL
 * Check for an attack has used its SW (`firedSw`), no unit holds `molUsed` as a new phase begins; at every turn boundary
 * the usual checks (no `molDff`, `molUsed` or `ftDcUsed` left: each is `playerTurn`).
 */
describe('Flamethrowers and Molotov Cocktails in random play (ASLRB A22)', () => {
  it(
    'T18: weighted random play throws MOLs at units and AFVs, kindles with them, fires the FT at Long Range and at AFVs, and leaves no MOL or FT/DC tag behind',
    () => {
      const counts: Record<string, number> = {};
      const bump = (k: string, n = 1) => n && (counts[k] = (counts[k] ?? 0) + n);
      const id = 'asl-testbed-flame';
      const isFt = (st: GameState, w: string) => /\.FT$/.test(st.pieces[w]?.defId ?? '');
      const holderHex = (st: GameState, w: string) => {
        const p = st.pieces[w];
        const h = p?.loc.kind === 'held' ? st.pieces[p.loc.by] : p;
        return h?.loc.kind === 'hex' ? h.loc.hex : null;
      };
      const weigh = weightedPicker((a: Action, _legal: Action[], state: GameState, engine: Engine) => {
        if (isSearchOption(a) || isSpray(a) || isMgOption(a) || a.type === 'fire.opportunity' || a.type === 'rout.volBreak') return 0;
        if (a.type === 'fort.place') return 400;
        if (a.type === 'fire' || a.type === 'defFire') {
          const d = a['decl'] as { units: string[]; sw: string[]; target: string; mol?: string; vsVehicle?: string };
          if (d.mol !== undefined) return d.vsVehicle ? 300 : 200;
          if (d.units.length === 0 && d.sw.length === 1 && isFt(state, d.sw[0]!)) {
            if (d.vsVehicle) return 250;
            const from = holderHex(state, d.sw[0]!);
            return from && statics(engine.env(state)).map.distance(from, d.target.split(':')[0]!) === 2 ? 120 : 40;
          }
          return 3;
        }
        if (a.type === 'fire.kindle') return (a['attempts'] as { mol?: boolean }[]).some((t) => t.mol) ? 60 : 1;
        if (a.type === 'defPass') return 2;
        if (a.type === 'move.start') return 6;
        if (a.type === 'vmove.start') return 8;
        if (a.type === 'move.step') {
          const env = engine.env(state);
          const ms = moveState(env);
          const map = statics(env).map;
          const to = String(a['to']).split(':')[0]!;
          if (!ms?.hex || !map.hex(to)) return 1;
          const enemy = Object.values(state.pieces).filter((p) => p.side !== state.attacker && p.loc.kind === 'hex').map((p) => (p.loc as { hex: string }).hex);
          const near = (h: string) => Math.min(99, ...enemy.map((e) => map.distance(h, e)));
          return near(to) < near(ms.hex.split(':')[0]!) ? 12 : 1;
        }
        if (a.type === 'endPhase') return state.phase === 'MPh' ? 1 : 3;
        return 1;
      });
      const runs: [number, string?][] = [[401], [403, 'mol-pbf'], [404, 'mol-dff'], [405, 'mol-afv'], [407, 'mol-kindle'], [408, 'ft-long'], [409, 'ft-afv'], [410, 'ft-hidden-afv']];
      for (const [seed, fixture] of runs) {
        const where = `${id} seed ${seed}${fixture ? ` ${fixture}` : ''}`;
        const check = turnBoundaryCheck(where);
        const { steps } = playRandom(withoutSnipers(scenarioById(id)!), fixture ? 'fixture-test' : `flame-${seed}`, {
          rand: mulberry(seed),
          maxSteps: fixture ? 400 : 700,
          ...(fixture ? { fixture, reseed: `flame-${seed}` } : {}),
          pick: (legal, st, eng, rand) => {
            const a = weigh(legal, st, eng, rand);
            const bad = eng.validate(st, a);
            if (bad) throw new Error(`${where}: listed but refused: ${JSON.stringify(a)}: ${bad}`);
            return a;
          },
          onStep: (st, events, action) => {
            for (const e of events as LoggedEvent[]) {
              const p = e.payload as Record<string, unknown>;
              if (e.type === 'asl.mol.check') {
                const u = st.pieces[p['unit'] as PieceId];
                const kind = u ? (u.defId.match(/\.(L\d+|\d{3}[a-z]?c?)$/)?.[1] ?? '?') : 'gone';
                bump(`molCheck:${p['use'] ?? 'attack'}:${p['passed'] ? 'pass' : 'fail'}`);
                bump(`molBy:${/L\d/.test(kind) ? 'smc' : /226h|247|228c/.test(kind) ? 'hs/crew' : 'squad'}`);
                // A MOL Check for an attack is the unit's SW use (A22.611, A7.353).
                if (p['use'] !== 'kindle' && u && u.loc.kind === 'hex') expect(u.tags['firedSw'], `${where}: ${u.id} made a MOL Check and has no firedSw`).toBe(true);
              }
              if (e.type === 'asl.mol.coloured') {
                bump(`coloured:${p['colored']}`);
                if ((p['flame'] as { placed?: boolean } | null)?.placed) bump('molFlame');
              }
              if (e.type === 'asl.mol.tkNegated') bump('molTkNegated');
              if (e.type === 'sk3.toKill' && (p['ammo'] === 'MOL' || p['ammo'] === 'FT')) bump(`tk:${p['ammo']}:${p['result']}${p['result'] === 'kill' && (p['dr'] as number[])[0]! + (p['dr'] as number[])[1]! === p['finalTk'] ? ':equal' : ''}`);
              if (e.type === 'sk3.collateral') bump('collateral');
              // A LOS Hindrance never voids a FT's Long Range attack (ASLRB A22.1, A6.7): only a blocked LOS does.
              if (e.type === 'sk1.fire.noLos') expect(p['obstructed'], `${where}: a FT attack voided by a Hindrance`).toBeUndefined();
              if (e.type === 'asl.ft.unseen') bump(`ftUnseen:${p['kind']}`);
              if (e.type === 'fire.kindle.attempt' || e.type === 'asl.fire.kindle') bump('kindle');
              // No unit keeps its MOL use past its phase (A22.611: "that phase").
              if (e.type === 'turn.phaseStarted') for (const q of Object.values(st.pieces)) expect(q.tags[MOL_USED], `${where}: ${q.id} keeps molUsed into ${st.phase}`).toBeUndefined();
              // A Defensive First Fire MOL bars Final Fire only in its Player Turn (A22.611).
              if (e.type === 'turn.phaseStarted' && st.phase === 'RPh') for (const q of Object.values(st.pieces)) expect(q.tags[MOL_DFF], `${where}: ${q.id} keeps molDff into a new Player Turn`).toBeUndefined();
            }
            if (action.type === 'fire.kindle' && (action['attempts'] as { mol?: boolean }[]).some((t) => t.mol)) bump('kindleWithMol');
            check(st, events);
          },
        });
        bump('games');
        expect(steps, where).toBeGreaterThan(0);
      }
      // FLAME_COUNTS=1 shows the counts (as a failure: Vitest keeps a passing test's output to itself).
      if ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env['FLAME_COUNTS']) expect(JSON.stringify(counts)).toBe('');
      const sum = (re: RegExp) => Object.entries(counts).filter(([k]) => re.test(k)).reduce((n, [, v]) => n + v, 0);
      expect(sum(/^molCheck:attack:pass$/), JSON.stringify(counts)).toBeGreaterThan(0);
      expect(sum(/^molCheck:attack:fail$/), JSON.stringify(counts)).toBeGreaterThan(0);
      expect(sum(/^molCheck:afv:/), JSON.stringify(counts)).toBeGreaterThan(0);
      expect(sum(/^molCheck:kindle:/), JSON.stringify(counts)).toBeGreaterThan(0);
      expect(sum(/^coloured:/), JSON.stringify(counts)).toBeGreaterThan(0);
      expect(sum(/^tk:MOL:/), JSON.stringify(counts)).toBeGreaterThan(0);
      expect(sum(/^tk:FT:/), JSON.stringify(counts)).toBeGreaterThan(0);
      expect(sum(/^ftUnseen:/), JSON.stringify(counts)).toBeGreaterThan(0);
    },
    slow(300_000),
  );
});
