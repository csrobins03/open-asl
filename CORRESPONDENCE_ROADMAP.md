# Correspondence play roadmap

**Status** — Planning only on `draft/correspondence`, based on `79f29e8`. Start with Phase 1. No correspondence feature has been enabled.

**Goal** — Two friends can play a Starter Kit infantry game at different times, close either browser between decisions, and finish a Movement Phase without exchanging a message for every possible Defensive First Fire (DFF) opportunity.

## What the players should experience

The maintainer described a VASL-style play-by-email approach on Discord, as relayed by the contributor. Both sides can play ahead. The mover chooses how much movement to record, and the defender steps through it in order. The mover then reviews the defensive responses and can change course even after an ineffective shot. This is a proposed experiment. The maintainer highlighted competing priorities and the risk of engine changes during a long game.

| Step | What happens | What survives |
| --- | --- | --- |
| Record | The mover submits 15 steps, assuming passes at DFF opportunities. | The server retains the confirmed position and a private plan. |
| Defend | The defender passes through step 3, fires at step 4 with no effect on the mover, then pins a squad at step 10. | Review stops at 10. The defender never sees steps 11–15. |
| Review | The mover sees the shot at step 4 and changes course because the defender has fired. | Keep steps 1–4, including the shot, its dice and markers. Discard the rest, including the provisional shot at 10. |
| Resume | The mover records a new path from the position immediately after that shot. | Both seats resume from the same confirmed history. |

The example assumes the mover stops **before** viewing the later shot. A player cannot unlearn a revealed response. Define the point at which viewing the next step commits the previous one before implementing rollback.

## Current behavior and code map

| Area | Where to look | Constraint |
| --- | --- | --- |
| Clocks | [Pace definitions](packages/platform/src/clock.ts), [server validation](functions/src/lib/clock.ts) | Live allows 10 minutes per move and 2 minutes per interrupt. Expiry permits a victory claim or forced pass. The disabled daily pace allows 3 days and 1 day respectively. Both retain five-second secret windows. |
| Match creation | [Deploy panel](apps/web/src/lobby-v2/DeployPanel.tsx), [invitations](functions/src/invites.ts), [scheduled listings](functions/src/lobbyListings.ts) | The panel and scheduled games select Live. Server validation rejects unavailable paces. Changing timers alone leaves every DFF handoff in place. |
| Seats | [Users](functions/src/lib/users.ts), [matches](functions/src/matches.ts) | One online seat uses `activeMatchId`. Computer and hotseat games bypass it. Audit all writers before allowing concurrent games. |
| Movement | [SK1 movement](packages/rules/src/sk1/movement.ts), [hidden choices](packages/rules/src/asl/czWindow.ts) | Reuse the engine's legal decisions. Do not infer fire opportunities from hex count. Exclude hidden information from the first pilot. |
| Synchronization | [Online session](apps/web/src/game/onlineSession.ts), [server](functions/src/online.ts), [Firestore rules](firestore.rules) | Preserve server validation, per-seat visibility, sequence checks and deterministic replay. The opponent can read setup drafts, so keep private movement plans separate. |

## Implementation phases

### 1. Establish a baseline and prototype the handoff

- Use the [local setup guide](docs/getting-started.md) in WSL2. Run `pnpm dev` and then `pnpm seed attacker@example.com defender@example.com` in a second terminal. Use two browser profiles at <http://localhost:5173> with the emulator password `password`.
- Play a friendly Live match on [Demo Crossroads](packages/content/src/scenarios/demo.ts) or [S7](packages/content/src/scenarios/skFree.ts). Wait for the phase splash to clear before placing counters. Reach a DFF decision, close the defender's browser, leave the timeout unclaimed and resume. Record the revision, runtime ID, decision, and outcome.
- Mock up **Record movement**, **Send for review**, **Pass**, **Fire** and **Resume here** with a scripted sequence in the existing board UI. Show whose decision is next and distinguish pending steps from confirmed actions. Keep the prototype separate from Live and production data.

**Done when** both roles can walk through the example above and an all-pass exchange. Capture screenshots and compare the number of player handoffs against Live.

### 2. Record and review movement

- Restrict the pilot to opt-in, unranked SK1 matches. Enforce eligibility on the server. Keep other phases on the existing decision flow.
- Store ordered movement intentions against the confirmed sequence and rules runtime. Simulate passes locally only while the path is legal. Stop at any unsupported decision or unresolved random outcome.
- Let the defender reveal one step at a time. Revalidate on the server, stop on a pin, break or invalid continuation, and hand control back when a mover decision is required.

**Done when** an all-pass log produces the same board as Live, a forced stop prevents further playback, and neither network payloads nor direct reads reveal future steps.

### 3. Review responses and resume safely

- Allow the mover to stop after a revealed shot. Preserve its outcome and all accepted effects. Supersede only unaccepted actions. Never rewrite confirmed history.
- Persist the review position, next actor and revision. Reject stale tabs. Make repeated submissions safe after a network retry. Rebuild from the last confirmed state and verify the accepted sequence against replay.
- Test a miss followed by a route change, residual fire, rate of fire, weapon malfunction, multiple attacks, a broken mover, and reconnecting on either side of each handoff.

**Done when** the 15-step example passes end to end, discarded actions have no effect on the board or public replay, and reopening either browser cannot reroll an accepted shot.

### 4. Connect the lobby, clocks and notifications

- Offer the daily pace for eligible invitations. Track correspondence games separately so finishing or abandoning one cannot clear a Live seat. Keep scheduled Live games unchanged.
- Show **Your move** with a resume link. Start the clock when responsibility passes to the next player. Use manual coordination first, then evaluate the [notification service](functions/src/notifications.ts) for one optional alert per handoff.
- Test simultaneous Live and correspondence games, declined invitations, timeout claims, completion, concessions and stale notifications. Check computer and hotseat saves.

**Done when** two players can finish a game across multiple sessions without losing their Live seats or receiving duplicate alerts.

## Decisions to resolve before expanding the pilot

- **Fairness** — Decide which events force a stop and what the defender learns if a later response is discarded. Prevent retries from changing dice or revealing future random results. Keep ranked play out of scope until these issues are settled.
- **Compatibility** — Hold the test revision fixed for each game. Check the archived runtime on resume. If unavailable, preserve the save and explain the incompatibility. Test an engine upgrade before promising long-lived games.
- **Privacy** — Test unauthorized seat access, spectators, logs and replay. Avoid timing or notification clues about hidden units. Use S30's hidden guns and crews as an exclusion test before considering later Starter Kits.
- **Cost** — Measure document reads, writes, function time and bytes per exchange, including cold resumes. Compare with the same movement in Live. Consider private checkpoints only if replay cost warrants them. Avoid polling while players are away.

## Review workflow

Keep AI-generated changes on `draft/correspondence`. Leave `main` clean. For the first local review, use a clean WSL checkout and a new branch from the same base as the draft.

```bash
git fetch origin
git switch -c feature/correspondence origin/main --no-track
git merge --squash origin/draft/correspondence
git restore --staged .
```

Review modified and new files in VS Code. For later reviews, compare against the last reviewed draft commit so local edits are preserved. Keep this planning document out of an upstream code submission unless explicitly wanted.

Follow [CONTRIBUTING.md](CONTRIBUTING.md). Discuss the feature with upstream in an issue before substantial contribution work. Run focused tests, `pnpm typecheck` and `pnpm test`. Personally test the running app, check applicable rule references, review every change, and sign off the final scoped commits. Write the [PR description](.github/PULL_REQUEST_TEMPLATE.md) personally and include before-and-after screenshots for visible changes.
