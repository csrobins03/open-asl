# Correspondence play roadmap

**Status** — Phase 2 match integration on `draft/correspondence`. Live play is unchanged.

See the [integration roadmap](CORRESPONDENCE_INTEGRATION_ROADMAP.md) for prototype findings, the transition to the normal game board and acceptance checks.

**Goal** — Two friends can play a game from any Starter Kit at different times, close either browser between decisions, and finish a Movement Phase without exchanging a message for every possible Defensive First Fire (DFF) opportunity.

## What the players should experience

The maintainer described a VASL-style play-by-email approach on Discord, as relayed by the contributor. Both sides can play ahead. The mover chooses how much movement to record, and the defender steps through it in order. The mover then reviews the defensive responses and can change course even after an ineffective shot. This is a proposed experiment. The maintainer highlighted competing priorities and the risk of engine changes during a long game.

| Step | What happens | What survives |
| --- | --- | --- |
| Record | The mover submits 15 steps, assuming passes at DFF opportunities. | The server retains the confirmed position and a private plan. |
| Defend | The defender passes through step 3, fires at step 4 with no effect on the mover, then pins a squad at step 10. | Review stops at 10. The defender never sees steps 11–15. |
| Review | The mover sees the shot at step 4 and changes course because the defender has fired. | Keep steps 1–4, including the shot, its dice and markers. Discard the rest, including the provisional shot at 10. |
| Resume | The mover records a new path from the position immediately after that shot. | Both seats resume from the same confirmed history. |

The example assumes the mover stops **before** viewing the later shot. A player cannot unlearn a revealed response. Define the point at which viewing the next step commits the previous one before implementing rollback.

## How this compares with VASL PBEM

[VASL PBEM guide, section 3 — Play-by-Email with VASL](https://vasl.info/intro.htm) describes a play-by-email convention. The mover logs movement costs and the defender steps through the file, stopping to fire at the current expenditure. Advancing gives up that opportunity. VASL relies on fair play to prevent looking ahead. Our server should release only the current step and visible history.

VASL recommends rolling routine checks for the opponent and continuing after harmless fire. Players may skip a pinned or broken unit’s remaining moves and review independent moves. They return the file when residual fire threatens the next mover, a key loss changes the plan or they are unsure. Our engine can resolve automatic checks, but it cannot judge which squad mattered to the plan.

The example above stops on a pin but lets the defender see B’s route through O8 before the mover can reconsider A at O7. Discarding B’s attack cannot erase that knowledge.

### When to hand movement back after fire

Resolve the whole sequence at the current expenditure. Allow further legal shots until the defender passes or the engine closes the opportunity. Respect any intervening mandatory decisions. Keep the unused queue private for the mover to resume or edit, and revalidate it against the resulting board.

The mover chooses **When to return movement** for each queue and can save defaults on this device. Return on hidden information, a break, an elimination or before entering new or increased residual fire of at least 1 FP by default. Pin and any fire start off. Each condition works independently. An ordinary pass advances the queue. The defender may voluntarily return movement only after taking a defensive action at the current opportunity. No option automatically passes a defensive fire decision.

Check residual FP before exposing the next destination, and return only for new or increased FP meeting the threshold. Sending a queue accepts the residual FP already on the board, including on the first and final steps. The engine still resolves the attack. When a counter stops, continue with the engine’s mobile stack members if permitted. Skip unused steps for a closed group. Return control if a required decision or an illegal continuation prevents replay. Only the mover sees the unused paths, instructions and reason for stopping.

The daily pilot covers infantry movement in SK1 through SK4. Test the German gun line, vehicle reactions and Japanese concealment with the [two-seat exercise](docs/correspondence-phase-2.md#two-player-browser-exercise). Vehicle and Banzai orders use a separate sequence of engine choices. Ranked correspondence remains a separate decision.

## Current behavior and code map

| Area | Where to look | Constraint |
| --- | --- | --- |
| Clocks | [Pace definitions](packages/platform/src/clock.ts), [server validation](functions/src/lib/clock.ts) | Live allows 10 minutes per move and 2 minutes per interrupt. Expiry permits a victory claim or forced pass. Friendly correspondence uses advisory deadlines of 3 days and 1 day respectively. Both retain five-second secret windows. |
| Match creation | [Deploy panel](apps/web/src/lobby-v2/DeployPanel.tsx), [invitations](functions/src/invites.ts), [scheduled listings](functions/src/lobbyListings.ts) | The panel and scheduled games select Live. Server validation rejects unavailable paces. Changing timers alone leaves every DFF handoff in place. |
| Seats | [Users](functions/src/lib/users.ts), [matches](functions/src/matches.ts) | One online seat uses `activeMatchId`. Computer and hotseat games bypass it. Audit all writers before allowing concurrent games. |
| Movement | [SK1 movement](packages/rules/src/sk1/movement.ts), [hidden choices](packages/rules/src/asl/czWindow.ts) | Reuse the engine's legal decisions. Do not infer fire opportunities from hex count. Keep hidden information in the referee and project each seat separately. |
| Synchronization | [Online session](apps/web/src/game/onlineSession.ts), [server](functions/src/online.ts), [Firestore rules](firestore.rules) | Preserve server validation, per-seat visibility, sequence checks and deterministic replay. The opponent can read the filtered setup preview, so keep private movement plans separate. |

## Implementation phases

### 1. Establish a baseline and prototype the handoff

- Use the [local setup guide](docs/getting-started.md) in WSL2. Run `pnpm dev` and then `pnpm seed attacker@example.com defender@example.com` in a second terminal. Use two browser profiles at <http://localhost:5173> with the emulator password `password`.
- Play a friendly Live match on [Demo Crossroads](packages/content/src/scenarios/demo.ts) or [S7](packages/content/src/scenarios/skFree.ts). Wait for the phase splash to clear before placing counters. Reach a DFF decision, close the defender's browser, leave the timeout unclaimed and resume. Record the revision, runtime ID, decision, and outcome.
- Mock up **Record movement**, **Send for review**, **Pass**, **Fire** and **Resume here** with a scripted sequence in the existing board UI. Show whose decision is next and distinguish pending steps from confirmed actions. Keep the prototype separate from Live and production data.

**Done when** both roles can walk through the example above and an all-pass exchange. Capture screenshots and compare the number of player handoffs against Live.

#### Trying the local prototype

Run `pnpm --filter @asl/web dev` and open [Demo Crossroads](http://127.0.0.1:5173/?fixture=correspondence).
This development-only page uses the source engine, fixture seed `pbem10`, and a single browser
that switches roles. Refresh resumes the exercise, including an unfinished path or review.
Use **Reset demonstration** for a new run. The UI hides future moves, but this local
exercise stores both roles together. Never use it for private multiplayer play.

- Inspect A, B or C to see the board before that move, the destination counter, arrows and MF costs.
  **Return to plan** restores the projected board. **Edit** starts a replacement path. Click
  highlighted hexes, then **Save path**. Removing a group makes it available to record again.
  This exercise uses three fixed groups and Double Time. Each opportunity offers one preset attack.
- **All passes** — Send the sample unchanged. Pass at every opportunity, then continue through review
  and accept. The test compares the final state with the same moves submitted individually.
  Counting each change of responsible player, 15 First Fire decisions mean 30 handoffs in
  step-by-step play and two in this exchange. That comparison comes from engine decisions.
- **Forced stop** — Refresh, choose **Send for review** and pass except for **Fire from P5** against A at O7 (step 4) and **Fire from P1** against B at O8 (step 10).
  In **Review responses**, use **Continue review** to reach each shot. Look for
  `4+3 · 3+1 · Continues` (attack roll and A’s passed MC), then `Pinned` for B.
  The prototype shows dice and outcomes without separate MC or PIN check labels. Accept the exchange and check
  that C is still available. Its path never appears during defensive review.
- **Partial reuse** — Repeat the two shots. When the mover reaches O7, choose **Resume here**
  before revealing the later shot. Uncheck B, retain A and C, and change A's continuation to O6.
  C keeps its original path. The first attack remains in the confirmed log. B's provisional pin
  is discarded. Sending the revision starts fresh defensive review.

#### Compare the movement prototypes

Use the same development server. Each version saves its own exercise in this browser.
The original link above still runs the preset experiment.

- [V2 · Immediate handoff](http://127.0.0.1:5173/?fixture=correspondence-v2)
- [V3 · Configurable continuation](http://127.0.0.1:5173/?fixture=correspondence-v3)

Start empty. Select K8, L9 or J8 on the map. J8 lets you choose the squad, leader or
stack. Plot highlighted steps and save each path. Try reordering or editing before sending.
These exercises use the Crossroads infantry counters and Double Time. Both use the same controls. V2 starts with return on any fire enabled. V3 starts with the defaults above.

For a repeatable comparison, load the A → B → C sample. Send it and pass three times.
Select P5, choose 467 + LMG, select O7 and fire. A passes its MC. Try another legal
attack at O7, or finish fire here after the first shot to compare the two handoffs.

- V2 returns to mover review. Accept through O7, retain all three paths and send again.
  A should continue to N6 without replotting.
- V3 offers **Finish fire and continue one step** or **Finish fire and hand back** after the passed MC. Continue, then pass up to B at O8, fire the P1 squad
  with its MMG and finish any remaining fire. B pins. Choose **Hand back** to keep C private, or **Continue with next group** to see C at K8. B stays pinned.
- Reset V3 and load the residual test. Repeat the P5 shot, finish fire and continue
  with passes. B pauses at N7 before the queued step into the 2 residual FP at O7.
  Check the warning under the review buttons and edit B's remaining route.

#### Two-player emulator test

The [authenticated exercise](docs/correspondence-phase-2.md#two-player-browser-exercise)
tests cross-device drafts, immediate withdrawal, consent after opening, private fire
and replay with configurable handoffs. The server checks for empty Rally turns across SK1–SK4 on the reviewed runtime. The local exercises remain available for movement planning.

#### Prototype design goals

- Put the exercise, suggested actions and expected results on screen. Identify the active group, expenditure and next group in the mover’s queue. Label each attack, check, roll and outcome so players can distinguish a passed MC from a miss.
- Start with an empty queue. Select individual counters or a legal stack on the board, plot a path, add another group, reorder, edit and remove moves. Make order, start and end hexes, costs and invalidated paths readable. Use engine decisions for selection and legality as the prototype grows beyond fixed groups.
- Replace the preset firing button with board selection of firers, weapons and targets. Never advertise an eligible firing hex on a production button. Exercise multiple attacks at one expenditure and show residual fire before resuming.
- For the real-match test, use the Live board controls for defensive fire. Replay movement and attack effects in order as each seat reveals them, including dice, checks and outcomes. Respect disabled effects and prevent duplicate playback on acceptance or reconnect. The prototype button list and text log are temporary.
- Defer two mover-only aids until the basic queue is readable. Allow an overlay of all planned paths and private playback of the draft before submission. Neither should expose future movement to the defender.

#### Incremental checks

Run `pnpm test apps/web/test/correspondence*.test.ts` for changes to the queue, projection or review
logic. This selects just the correspondence tests. For UI changes, also run the walkthroughs
above and `pnpm --filter @asl/web typecheck`. Include relevant rules or board tests when changing
shared code. Reserve the longer workspace `pnpm typecheck` and `pnpm test` runs for integration and
pre-submission review. Check the resolved files with `pnpm exec vitest list --filesOnly` plus
the intended filters before relying on exclusions in this multi-project workspace.

#### Live recovery check

With the emulators running, seed `alice@example.com` and `carol@example.com`. Use dedicated
test accounts because the browser check leaves their existing emulator matches. Run
`mkdir -p /tmp/live && RECOVERY=1 SHOTS=/tmp/live pnpm test:e2e:opponent`.
This extends the existing LMA-9 test. It closes the placing profile before confirmation,
then closes the defender for 130 seconds without claiming the interrupt timeout.

Observed on Linux with two headless Chromium profiles at revision `3fc8408224661fba7df28d345b4015b5ebf4f51a`
and runtime `3e2c27cb2bffb92f4eaada84cda64dc811c72e8100f8dc2d2b02a6b9389d1be0`:

- The opponent saw all 27 auto-placed counters. Reopening the placing profile showed 0 placed
  before confirmation. Auto-placement restored the position for the rest of this check. This
  measures the tray on screen and leaves the cause open.
- The British defender resumed the same MPh `firstFire` decision (`xVZAIkuzN7Yfy`) after the
  unclaimed timeout. The pass reached the mover, ending movement prompted a second First Fire
  decision, and passing again finished the stack's move. That one-step example took four changes
  of responsible player.

### Recovery requirement for correspondence

A player can close the game at any decision and resume in the same browser profile on the
same device without losing work or learning anything beyond the authorized review position.

- Setup recovery is integrated on this branch. Its local storage checks also cover correspondence drafts. The [server movement pilot](docs/correspondence-phase-2.md#server-movement-pilot) covers configurable handoffs, private review and prefix commits in the emulator. The [normal match interface](docs/correspondence-phase-2.md#normal-match-interface) now starts movers in the queue on eligible SK1–SK4 daily tables. Defenders open review from Orders. Friendly invitations offer correspondence. The lobby follows the pending player and shows the advisory clock.
- Apply the setup recovery safeguards to all local correspondence drafts. Movement queues, Rally orders and defensive reviews expire after seven days without edits. Setup drafts expire after 30 days. Submitted exchanges and saved defaults are independent of draft expiry.
- Another device resumes at the last server-recorded decision. Opening the game, reading history or editing locally preserves drafts elsewhere. Continuing play from either device invalidates drafts based on the previous server revision.
- See [draft ownership and revision checks](docs/correspondence-phase-2.md#draft-ownership-and-revision-checks) for storage, stale-draft warnings and recovery tests.

### 2. Record movement and skip empty decisions

See the [Phase 2 investigation](docs/correspondence-phase-2.md) for the decision audit, setup recovery findings and proposed storage design.
Follow [upstream Rally order](packages/rules/src/sk1/rally.ts#L353). The attacker completes Rally, then the defender completes Rally. Empty-turn checks preserve that order. The alternating activity prototype, walkthrough and regression tests are archived on `archive/correspondence-rally` at `8cdf370`.

- Open the pilot to opt-in, unranked matches across the full Starter Kit range. Cover infantry, guns, vehicles and concealed units. Fall back to individual engine decisions whenever a move cannot be queued safely. Enforce eligibility on the server.
- In every phase, automatically pass only when the engine confirms that passing or finishing is the sole legal choice. Record the reason in the log and continue without confirmation, undo, a clock handoff or an alert. If eligibility is uncertain, stop for the player.
- For example, skip the defender's Rally turn if nothing is available. Stop for an optional recovery, even if no unit can rally. Never skip a mandatory rout.
- Store ordered movement intentions against the confirmed sequence and rules runtime. Simulate passes locally only while the path is legal. Stop at any unsupported decision or unresolved random outcome.
- Let the defender reveal one step at a time. Revalidate on the server, stop the affected group on a pin or break, recheck the next group before revealing it, and hand control back when a mover decision is required.
- Where a legal DFF choice exists, let the defender choose **Pass** or **Fire** in sequence. Leave DFF standing orders out of the pilot.

**Done when** an empty Rally turn needs no handoff, optional and mandatory choices remain available, an all-pass log produces the same board as Live, a forced stop prevents further playback, and neither network payloads nor direct reads reveal future steps.

### 3. Review responses, resume safely and support one-step undo

- Allow the mover to stop after reviewing all fire at an expenditure. Preserve its outcome and all accepted effects. Supersede only unaccepted actions. Never rewrite confirmed history.
- Persist the review position, next actor and revision. Reject stale tabs. Make repeated submissions safe after a network retry. Rebuild from the last confirmed state and verify the accepted sequence against replay.
- Test a miss followed by a route change, residual fire, rate of fire, weapon malfunction, multiple attacks, a broken mover, and reconnecting on either side of each handoff.

#### One-step undo

Private drafts are freely editable. Only the latest eligible manual submission can be
undone. A submitted decision or queue counts as **one step**, regardless of its length.
Automatic passes never create an undo opportunity. Existing ruleset restrictions still apply.

| State of the submission | Player action |
| --- | --- |
| No new information revealed and opponent has not begun reviewing this submission | Withdraw immediately without a confirmation dialog or opponent consent. |
| Review has begun and no new information has been revealed | Show the decision or queue, ask the submitter to confirm the request and require opponent approval. Pause playback pending approval, refusal or cancellation. A refusal closes the request for this submission. |
| New information revealed to the submitter | No undo, even with consent. This takes precedence over review status. |

Dice results, defensive fire, newly disclosed hidden units, LOS checks that teach the
player something new and subsequent opponent decisions all close the undo window.
Offer **Resume here** only at a revealed defensive action. A pass or an unopposed step cannot reopen the plan. Preserve the action and its effects. A completed exchange can always be accepted.

Opening the lobby, loading the board or reading older history does not begin review.
The server must [serialize review and withdrawal](docs/correspondence-phase-2.md#review-and-withdrawal)
before releasing the first step. On success, return the submission for editing, issue
a fresh revision and consume the opportunity. Reconnecting or repeating Undo cannot
unlock earlier decisions. A new submission gets its own eligibility check.

**Done when** the 15-step example passes end to end, an unopened queue can be withdrawn
and edited, review requires consent, and neither retries nor reconnects allow a player
to reverse a revealed result or walk backward through a queue.

#### Future option for unranked games — Friendly undo

Keep the **Strict** policy above for the pilot. Later, consider letting both players
agree at match creation to **Friendly** undo. Evaluate Friendly as the default for
unranked games after playtesting.

Friendly would let a player request reversal of the latest manual decision even
after a result is revealed, for example a shot at the wrong squad. The ordinary
withdrawal rules still apply before disclosure.

- Require explicit consent from both players. Show the action and its effects to
  each player within their existing visibility limits. If hidden information was
  revealed, warn that reversing the board cannot erase what either player learned.
- Pause playback until approval, refusal or cancellation. Keep the one-step limit
  across reconnects. Never undo an automatic pass or reopen an earlier decision.
- On approval, restore the prior board and random generator state so repeating the
  identical shot produces the same dice. Issue a fresh revision, invalidate stale
  drafts and permanently log the reversal without exposing private information.
- Before rollout, test changed targets and fire groups after a reversal. A player
  who knows the next roll could use it for a different action. Decide whether
  those changes need additional limits.

#### Defender Rally queue

- [One-time defender orders](docs/correspondence-phase-2.md#defender-rally-orders) are available in friendly Starter Kit correspondence games. Prepare them in Advance or Close Combat, or while the next attacker is handling Rally. The server checks each instruction in order when the defender takes over.
- Skip obsolete orders and log the reasons privately for the defender. Pause for displaced counters or uncertain decisions. Keep completed actions and return control for manual play.
- A queue can authorize specific actions and dice rolls. Any remaining optional choice still belongs to the defender. Standing instructions to decline optional choices are separate future work.

#### Standing pass orders for Rally

- Let a player opt in ahead of time to passing on selected optional Rally actions. During log review, show the pending order at the position where the choice arises. Allow the player to override it and act instead.
- Commit the pass before revealing the next position, dice or opponent response. Reopening the log must preserve that boundary. Test both overriding before reveal and rejecting a revision after reveal.
- Evaluate Rout separately after Rally. Account for mandatory movement, destination choices and interdiction before offering any standing orders there.

### 4. Connect the lobby, clocks and notifications

- Implemented friendly Starter Kit invitations and separate Live seat tracking. Scheduled games and open seats stay Live.
- Consider showing expected response times in the invitation and at each handoff. Let players agree on a rhythm such as “usually within 24 hours” and note weekend availability or time zones. Show whose decision is pending and the actual clock deadline separately. Missing an informal target should never trigger a forced pass or a timeout claim.
- Show **Your move** with a resume link. Start the clock when responsibility passes to the next player. Use manual coordination first, then evaluate the [notification service](functions/src/notifications.ts) for one optional alert per handoff.
- Test simultaneous Live and correspondence games, declined invitations, timeout claims, completion, concessions and stale notifications. Check computer and hotseat saves.

**Done when** two players can finish a game across multiple sessions without losing their Live seats or receiving duplicate alerts.

## Decisions to resolve before expanding the pilot

- **Fairness** — Decide which events force a stop and what the defender learns if a later response is discarded. Prevent retries from changing dice or revealing future random results. Keep ranked play out of scope until these issues are settled.
- **Compatibility** — Hold the test revision fixed for each game. Check the archived runtime on resume. If unavailable, preserve the save and explain the incompatibility. Test an engine upgrade before promising long-lived games.
- **Privacy** — Test unauthorized seat access, spectators, logs and replay. Avoid timing or notification clues about hidden units. Use S30 to verify that hidden guns and crews stay private until legally revealed.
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
