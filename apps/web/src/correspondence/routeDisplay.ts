import type { GameState } from '@asl/engine';
import type { Group } from './planningSession';
import { logLabel } from './paths';

type Part = { kind: 'start' | 'step' | 'action'; text: string };
const facing = ['↗', '→', '↘', '↙', '←', '↖'];

// Only physical steps draw links. Targets, facing changes and expenditure
// declarations stay attached to their position in the order sequence.
export function routeDisplays(groups: Group[], board?: GameState) {
  const waiting = new Map<string, { hex: string; number: number }>();
  return groups.map((group, index) => {
    const parent = waiting.get(group.units[0]!);
    const splitFrom =
      parent?.hex === group.from &&
      group.units.every((id) => waiting.get(id)?.number === parent.number)
        ? parent.number
        : undefined;
    const moving = new Set(group.units);
    for (const id of moving) waiting.delete(id);
    function split(ids: string[]) {
      if (!ids.length) return;
      for (const id of ids) {
        moving.delete(id);
        waiting.set(id, { hex: current, number: index + 1 });
      }
      badge('Split · wait ' + names(ids));
    }
    const parts: Part[] = [{ kind: 'start', text: logLabel(group.from) }];
    const links: { from: string; to: string; dashed: boolean }[] = [];
    const name = (id: string) => board?.pieces[id]?.defId.split('.').at(-1) ?? id;
    const names = (ids: string[]) => ids.map(name).join(' + ');
    const badge = (text: string) => parts.push({ kind: 'action', text });
    const target = (label: string, hex?: string) =>
      badge(hex ? label + ' → ' + logLabel(hex) : label);
    let current = group.from;
    const positions = new Map<string, string>();
    function step(to: string, unit?: string) {
      const loc = unit && board?.pieces[unit]?.loc;
      const from = unit
        ? (positions.get(unit) ?? (loc && loc.kind === 'hex' ? loc.hex : group.from))
        : current;
      if (unit) {
        badge(name(unit) + ' at ' + logLabel(from));
        positions.set(unit, to);
      }
      links.push({ from, to, dashed: true });
      parts.push({ kind: 'step', text: logLabel(to) });
      current = to;
    }
    if (group.assault) badge('AM');
    if (group.doubleTime) badge('CX');
    if (!group.commands) group.path.forEach((to) => step(to));
    let stopped: boolean | undefined;
    for (const key of group.commands ?? []) {
      try {
        const a = JSON.parse(key);
        switch (a.type) {
          case 'move.start':
            if (a.assault) badge('AM');
            if (a.dtUnits?.length) badge('CX ' + names(a.dtUnits));
            else if (a.doubleTime) badge('CX');
            break;
          case 'move.step':
            if (a.units) split([...moving].filter((id) => !a.units.includes(id)));
            step(a.to);
            if (a.woods) badge('Woods');
            if (a.declared !== undefined) badge(a.declared + ' MP');
            break;
          case 'move.end':
            break;
          case 'move.split':
            split(a.units);
            break;
          case 'move.stopUnits':
            for (const id of a.units) moving.delete(id);
            badge('Stop ' + names(a.units));
            break;
          case 'move.drop':
            badge('Drop ' + name(a.sw));
            break;
          case 'move.recover':
            badge('Recover ' + name(a.sw) + ' · ' + name(a.unit));
            break;
          case 'move.smoke':
            for (const t of a.throws ?? [a])
              target(
                (t.wp ? 'WP' : 'Smoke') +
                  (t.unit && group.units.length > 1 ? ' ' + name(t.unit) : ''),
                t.target,
              );
            break;
          case 'vmove.begin':
            stopped = true;
            break;
          case 'vmove.start':
            stopped = false;
            badge('Start');
            break;
          case 'vmove.stop':
            stopped = true;
            badge('Stop');
            break;
          case 'vmove.end':
            if (stopped === false) badge('Motion');
            break;
          case 'vmove.delay':
            badge('Delay ' + (a.mp ?? 1) + ' MP');
            break;
          case 'vmove.turn':
            badge('VCA ' + facing[a.vca]);
            break;
          case 'vmove.turret':
            badge('TCA ' + facing[a.tca]);
            break;
          case 'vmove.ce':
            badge(a.ce ? 'CE' : 'BU');
            break;
          case 'vmove.smoke':
            target('Smoke', a.target);
            break;
          case 'vmove.bff':
            target('BFF', a.shot.target);
            break;
          case 'vmove.bffMg':
            target('MG', a.decl.target);
            break;
          case 'banzai.declare':
            target('Banzai', a.target);
            break;
          case 'banzai.step':
            step(a.to, a.unit);
            break;
          case 'banzai.end':
            badge('End ' + name(a.unit));
            break;
          default:
            badge('Unknown order');
        }
      } catch {
        badge('Invalid order');
      }
    }
    return { ...group, title: names(group.units), parts, links, splitFrom };
  });
}
