import type { Action } from '@asl/engine';
import type { Statics } from '@asl/rules';
import { useExercise } from './useExercise';
import { useLayoutEffect, useMemo, useState } from 'react';
import { BoardView, type BoardOverlay } from '../board/BoardView';
import { crossroads, editing, play, retained, type Answer, type Route } from './exchange';
import './prototype.css';

const placements = [{ board: 'y', x: 0, y: 0 }];
const end = (r: Route) => r.path.at(-1) ?? r.from;
const summary = (r: Route) => r.from.slice(1) + ' → ' + end(r).slice(1);
type Mode = 'Record movement' | 'Defensive First Fire' | 'Review responses' | 'Keep movements';

export default function Prototype() {
  const [demo] = useState(crossroads);
  const { engine } = demo;
  type Snapshot = {
    actions: Action[];
    history: string[];
    routes: Route[];
    mode: Mode;
    index: number;
    draft?: Route;
    answers: Answer[];
    cursor: number;
    keep: string[];
  };
  const exercise = useExercise('movement', engine.ruleset.versionHash, (raw) => {
    const x = raw as Snapshot;
    const base = x.actions.reduce((state, a) => engine.submit(state, a).state, demo.state);
    const validRoute = (r: Route) =>
      demo.routes.some(
        (group) => group.name === r.name && JSON.stringify(group.units) === JSON.stringify(r.units),
      ) &&
      typeof r.from === 'string' &&
      Array.isArray(r.path) &&
      r.path.every((h) => typeof h === 'string');
    if (
      !['Record movement', 'Defensive First Fire', 'Review responses', 'Keep movements'].includes(
        x.mode,
      ) ||
      !x.routes.every(validRoute) ||
      !x.history.every((h) => typeof h === 'string') ||
      !Array.isArray(x.keep) ||
      !x.answers.every((a) => a === 'Pass' || a === 'Fire') ||
      !Number.isInteger(x.index) ||
      x.index < -1 ||
      x.index >= x.routes.length ||
      (x.draft && (!x.routes[x.index] || !validRoute(x.draft)))
    )
      throw Error('Invalid movement draft');
    const replay = play(engine, base, x.routes, x.answers);
    if (
      (x.mode === 'Review responses' && !replay.responses[x.cursor]) ||
      (x.mode === 'Defensive First Fire' && !replay.prompt)
    )
      throw Error('Invalid cursor');
    return x;
  });
  const saved = exercise.saved;
  const [confirmed, confirm] = useState(() => ({
    state:
      saved?.actions.reduce((state, a) => engine.submit(state, a).state, demo.state) ?? demo.state,
    actions: saved?.actions ?? ([] as Action[]),
  }));
  const base = confirmed.state;
  const [history, setHistory] = useState<string[]>(saved?.history ?? []);
  const [routes, setRoutes] = useState(saved?.routes ?? demo.routes);
  const [mode, setMode] = useState<Mode>(saved?.mode ?? 'Record movement');
  const [index, select] = useState(saved?.index ?? -1);
  const [draft, setDraft] = useState<Route | undefined>(saved?.draft);
  const [answers, setAnswers] = useState<Answer[]>(saved?.answers ?? []);
  const [cursor, seek] = useState(saved?.cursor ?? 0);
  const [keep, setKeep] = useState<string[]>(saved?.keep ?? []);
  useLayoutEffect(
    () =>
      exercise.save({
        actions: confirmed.actions,
        history,
        routes,
        mode,
        index,
        ...(draft ? { draft } : {}),
        answers,
        cursor,
        keep,
      }),
    [confirmed, history, routes, mode, index, draft, answers, cursor, keep],
  );
  const recording = mode === 'Record movement',
    defending = mode === 'Defensive First Fire',
    review = mode === 'Review responses';
  const plan = useMemo(() => play(engine, base, routes), [engine, base, routes]);
  const exchange = useMemo(
    () => (defending || review ? play(engine, base, routes, answers) : undefined),
    [engine, base, routes, answers, defending, review],
  );
  const current = exchange?.responses[cursor];
  const prompt = exchange?.prompt;
  const entry = recording ? (draft ?? routes[index]) : undefined;
  const row = plan.rows[index];
  const before = row?.before ?? plan.state;
  const preview = draft ? play(engine, before, [draft]) : undefined;
  const costs = (preview?.rows[0] ?? row)?.costs;
  let legal: string[] = [];
  if (draft && !preview?.error) legal = editing(engine, before, draft);
  let shown = defending
    ? exchange!.state
    : review
      ? current!.state
      : entry
        ? before
        : recording
          ? plan.state
          : base;
  const overlay: BoardOverlay = {};
  if (entry) {
    overlay.selectedHex = entry.from;
    overlay.selectedPieces = new Set(entry.units);
    overlay.highlights = new Map(legal.map((h) => [h, 0x9cbb4e]));
    overlay.arrows = entry.path.map((to, i) => ({
      from: entry.path[i - 1] ?? entry.from,
      to,
      dashed: true,
    }));
    overlay.badges = entry.path.map((hex, i) => ({
      hex,
      text: costs?.[i] != null ? costs[i] + ' MF' : '!',
    }));
    // Only the view gets a duplicate counter. Never feed ghosts to the engine.
    if (entry.path.length) {
      const p = shown.pieces[entry.units[0]!]!;
      const id = p.id + '.preview';
      shown = {
        ...shown,
        pieces: { ...shown.pieces, [id]: { ...p, id, loc: { kind: 'hex', hex: end(entry) } } },
      };
      overlay.ghost = new Set([id]);
    }
  }
  function close() {
    select(-1);
    setDraft(undefined);
  }
  function edit(i: number, r: Route) {
    select(i);
    setDraft({ ...r, path: [] });
  }
  function append(hex: string) {
    if (draft && legal.includes(hex)) setDraft({ ...draft, path: [...draft.path, hex] });
  }
  function swap(i: number, j: number) {
    const next = routes.slice();
    next[i] = routes[j]!;
    next[j] = routes[i]!;
    setRoutes(next);
    close();
  }
  function send() {
    close();
    setAnswers([]);
    seek(0);
    if (!plan.responses.length) {
      // Ending an exhausted move may create no further interrupt.
      confirm({ state: plan.state, actions: [...confirmed.actions, ...plan.actions] });
      setHistory([...history, ...routes.map((r) => r.name + ' · ' + summary(r))]);
      setRoutes([]);
    } else setMode('Defensive First Fire');
  }
  function answer(a: Answer) {
    const next = [...answers, a];
    setAnswers(next);
    const result = play(engine, base, routes, next);
    if (!result.prompt && result.responses.length) setMode('Review responses');
  }
  function accept(resume: boolean) {
    const responses = exchange!.responses;
    const last = resume ? current! : responses.at(-1)!;
    setHistory([
      ...history,
      ...responses.slice(0, resume ? cursor + 1 : responses.length).map((r) => r.label),
    ]);
    const accepted = resume || exchange!.error ? last : exchange!;
    confirm({ state: accepted.state, actions: [...confirmed.actions, ...accepted.actions] });
    const rest = resume || exchange!.error || last.stopped ? last.remaining : [];
    setRoutes(rest);
    setKeep(rest.map((r) => r.name));
    setAnswers([]);
    seek(0);
    setMode(rest.length ? 'Keep movements' : 'Record movement');
  }
  const available = demo.routes.filter(
    (r) => !routes.some((q) => q.name === r.name) && !history.some((h) => h.startsWith(r.name)),
  );
  const visible = exchange?.responses.slice(0, review ? cursor : undefined) ?? [];
  return (
    <main className="correspondence">
      <section style={{ position: 'relative' }}>
        <BoardView
          state={shown}
          statics={engine.statics as Statics}
          placements={placements}
          overlay={overlay}
          animate={false}
          onHexClick={append}
        />
      </section>
      <aside>
        <small>DEMO CROSSROADS · LOCAL PROTOTYPE</small>
        <h2>{mode}</h2>
        <small role="status">{exercise.notice}</small>
        <p>{defending ? 'German defender' : 'American mover'} · Turn 1 · Movement</p>
        {history.length > 0 && (
          <details>
            <summary>Confirmed actions ({history.length})</summary>
            {history.map((h, i) => (
              <p key={i}>{h}</p>
            ))}
          </details>
        )}
        {recording && (
          <>
            <p>
              {draft
                ? 'Choose highlighted hexes in order. All groups use Double Time.'
                : entry
                  ? 'Position before this move · dashed path to destination'
                  : 'Projected position · assuming passes'}
            </p>
            {!draft &&
              routes.map((r, i) => (
                <article key={r.name}>
                  <button
                    disabled={!plan.rows[i]}
                    className={index === i ? 'active' : ''}
                    onClick={() => select(i)}
                  >
                    {r.name} · {summary(r)} ·{' '}
                    {plan.rows[i]?.costs.reduce((a, b) => a + b, 0) ?? '–'} MF
                  </button>
                  <div>
                    <button className="mini" disabled={!plan.rows[i]} onClick={() => edit(i, r)}>
                      Edit
                    </button>
                    <button
                      className="mini"
                      disabled={i === 0 || routes[i - 1]?.ongoing}
                      onClick={() => swap(i, i - 1)}
                    >
                      Earlier
                    </button>
                    <button
                      className="mini"
                      disabled={!!r.ongoing || i === routes.length - 1}
                      onClick={() => swap(i, i + 1)}
                    >
                      Later
                    </button>
                    <button
                      className="mini"
                      onClick={() => {
                        setRoutes(
                          r.ongoing
                            ? [{ ...r, path: [] }, ...routes.slice(1)]
                            : routes.filter((q) => q !== r),
                        );
                        close();
                      }}
                    >
                      {r.ongoing ? 'End here' : 'Remove'}
                    </button>
                  </div>
                  {plan.error && i === plan.rows.length - 1 && <p role="alert">{plan.error}</p>}
                </article>
              ))}
            {draft && (
              <article>
                <strong>{draft.name}</strong>
                <p>{[draft.from, ...draft.path].map((h) => h.slice(1)).join(' → ')}</p>
                <div>
                  {legal.map((h) => (
                    <button className="mini" key={h} onClick={() => append(h)}>
                      {h.slice(1)}
                    </button>
                  ))}
                </div>
                <button
                  disabled={!draft.path.length}
                  onClick={() => setDraft({ ...draft, path: draft.path.slice(0, -1) })}
                >
                  Back one hex
                </button>
                <button
                  className="primary"
                  disabled={!draft.path.length || !!preview?.error}
                  onClick={() => {
                    const next = routes.slice();
                    next[index] = draft;
                    setRoutes(next);
                    close();
                  }}
                >
                  Save path
                </button>
                {preview?.error && <p role="alert">{preview.error}</p>}
              </article>
            )}
            {entry && <button onClick={close}>Return to plan</button>}
            {!draft && (
              <>
                {available.map((r) => (
                  <button
                    key={r.name}
                    disabled={!!plan.error}
                    onClick={() => edit(routes.length, r)}
                  >
                    Record movement · {r.name}
                  </button>
                ))}
                {routes.length > 0 ? (
                  <button className="primary" disabled={!!plan.error} onClick={send}>
                    Send for review
                  </button>
                ) : (
                  <p>{available.length ? 'Choose a group to record.' : 'Exchange complete'}</p>
                )}
              </>
            )}
          </>
        )}
        {visible.length > 0 && (
          <details open={visible.length <= 4}>
            <summary>
              {defending ? 'Defensive responses' : 'Accepted responses'} ({visible.length})
            </summary>
            {visible.map((r, i) => (
              <p key={i}>{r.label}</p>
            ))}
          </details>
        )}
        {defending && visible.length > 4 && <p>{visible.at(-1)?.label}</p>}
        {exchange?.error && (!review || cursor === exchange.responses.length - 1) && (
          <p role="alert">{exchange.error}</p>
        )}
        {defending && prompt && (
          <article>
            <strong>{prompt.label}</strong>
            <p>Suggested response · {prompt.scripted && prompt.fire ? 'Fire' : 'Pass'}</p>
            <button onClick={() => answer('Pass')}>Pass</button>
            <button disabled={!prompt.fire} onClick={() => answer('Fire')}>
              {prompt.fire ? 'Fire from ' + prompt.fire : 'No eligible firer'}
            </button>
          </article>
        )}
        {review && current && (
          <article>
            <strong>{current.label}</strong>
            <p>Continuing accepts this response.</p>
            <button
              className="primary"
              onClick={() =>
                cursor + 1 === exchange!.responses.length ? accept(false) : seek(cursor + 1)
              }
            >
              {cursor + 1 === exchange!.responses.length ? 'Accept exchange' : 'Continue review'}
            </button>
            <button onClick={() => accept(true)}>Resume here</button>
          </article>
        )}
        {mode === 'Keep movements' && (
          <>
            <p>
              Keep selected paths for a fresh review. Clearing an active path ends that move here.
            </p>
            {routes.map((r) => (
              <article key={r.name}>
                <label>
                  <input
                    type="checkbox"
                    checked={keep.includes(r.name)}
                    onChange={(e) =>
                      setKeep(
                        e.target.checked ? [...keep, r.name] : keep.filter((n) => n !== r.name),
                      )
                    }
                  />{' '}
                  Keep {r.name} · {summary(r)}
                </label>
              </article>
            ))}
            <button onClick={() => setKeep(routes.map((r) => r.name))}>Select all</button>
            <button onClick={() => setKeep([])}>Clear all</button>
            <button
              className="primary"
              onClick={() => {
                setRoutes(retained(routes, keep));
                setMode('Record movement');
              }}
            >
              Resume with selected movements
            </button>
          </>
        )}
        <hr />
        <button className="ghost mini" onClick={exercise.reset}>
          Reset demonstration
        </button>
      </aside>
    </main>
  );
}
