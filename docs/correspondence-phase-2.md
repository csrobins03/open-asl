# Correspondence Phase 2 investigation

Draft for the opt-in, unranked SK1 pilot. These findings describe the source engine at
`da1a29a`. The storage and recovery changes below are proposals. Live remains unchanged.

## Which decisions can the server skip?

**Start with an empty defender Rally turn.** It can save two changes of player between
the attacker's Rally and Prep Fire. Require a positive determination that nothing can be done.
An action count cannot establish this.

In Demo Crossroads with seed `pbem10`, end the American Rally turn. The German action list
contains only `endPhase`, yet at P5 the 4-6-7 can legally transfer its LMG to the 8-1.
[Engine.legalActions](../packages/engine/src/core/engine.ts#L200) skips definitions without a
generator. The UI constructs additional actions and validates them directly. The same issue
applies to recovery, repair and reversing a DM removal choice. See the
[decision tests](../apps/web/test/correspondenceDecisions.test.ts) for the transfer and a
complete Player Turn with both sides declining optional actions.

| Phase | Current behavior | Correspondence decision |
| --- | --- | --- |
| [Rally](../packages/rules/src/sk1/rally.ts#L304) | Always asks attacker then defender. | Check generated options and directly validated choices before finishing either side. |
| [Prep Fire](../packages/rules/src/sk1/firePhases.ts#L141) | Asks the attacker. Fire generation starts with simple declarations. | Check all declarations and weapon options including destruction before considering a skip. |
| [Movement](../packages/rules/src/sk1/movement.ts#L2620) | The engine can return to the mover without DFF. A retained weapon may still give up rate of fire for residual FP. | Preserve that choice and final fire opportunities. The UI ending a spent stack is separate from ending the phase. No DFF standing orders. |
| Defensive Fire | Asks the defender using the same fire module. | Preserve until all defensive options can be ruled out. |
| Advancing Fire | Asks the attacker using the same fire module. | Apply the same completeness check with advancing fire restrictions. |
| [Rout](../packages/rules/src/sk1/rout.ts#L1417) | Already skips empty sides and blocks Done for unfinished or mandatory routs. | Preserve optional routs. Defer standing orders. |
| [Advance](../packages/rules/src/sk1/advance.ts#L151) | Asks the attacker. A transfer can be legal even without an advance. | Check weapon choices as well as movement. |
| [Close Combat](../packages/rules/src/sk1/closeCombat.ts#L538) | No decision when there are no CC hexes. | Leave selection, arrangement and declaration to players. |

For the first implementation, restrict automatic completion to reviewed scenario and runtime
combinations. Check the current owner and phase, validate Done, and stop for any generated
alternative. Also validate candidate weapon and DM choices using the same rule checks as the
board. Treat unsupported scenario rules, missing runtime capabilities and ambiguous choices
as a reason to ask. Never use the fixture helper's pass fallback in a match. It can choose
a mandatory move for a player.

Submit each forced finish through the engine and retain its action and reason. Recompute the
owner after each action. Bound the loop and stop on a repeated decision, terminal result or
unexpected interrupt. Publish the next human decision once, without intermediate alerts or clocks.
Test an empty side against recovery, repair, transfer, DM, mandatory rout and residual FP cases.
Compare replay, phase cleanup and final owner with manual play.

## Why unconfirmed setup disappears

The Live experiment lost 27 visible placements. The client has no path to restore its own tray.

1. [GameScreen](../apps/web/src/GameScreen.tsx#L1179) initializes local placements empty and
   resets them when the placement decision changes, including on mount.
2. [useOnlineExtras](../apps/web/src/game/onlineExtras.ts#L13) subscribes to drafts but selects
   only the other side. The placing player never loads their own saved placements.
3. [Publication](../apps/web/src/GameScreen.tsx#L1443) can replace the old document with an
   empty map after 300 ms. Clearing deletes immediately. The browser check did not inspect
   the document during disconnect, so the exact timing of that write remains unverified.
4. The shared map deliberately omits hidden counters. A weapon hex cannot identify its holder
   when two squads share the location. Restoring from that map alone would be incomplete.

**Proposed recovery experiment** — Save the full private SK1 placement draft separately by
match, seat, decision and revision, including weapon assignments. Wait for the private read
before publishing initial state. Reject stale revisions and validate pieces, holders and
locations on restore. Keep the existing filtered opponent preview. Cancel delayed writes on
decision changes and clear the private draft only after the server accepts setup or invalidates
the decision. Distinguish unsaved edits from acknowledged writes.

Extend the emulator check to compare actual IDs, locations and weapon holders before close,
during absence and after reopening. Include an immediate close before the debounce, a second
tab and a confirmed setup. Verify the opponent cannot read the private copy.

## Proposed private movement storage

Keep one server-owned exchange per active match, separate from [shared drafts](../firestore.rules#L219).
Deny all direct client access, including list queries. Use authenticated callables that derive
the seat from the match and return only the information that seat has reached.

| Data | Contents and visibility |
| --- | --- |
| Confirmed recording | Existing ordered actions, runtime segments and redacted views. Only accepted actions enter replay. |
| Exchange header | Base action count, pinned runtime, exchange ID, increasing revision, stage, next seat and review cursors. Keep internal progress private. |
| Mover plan | Ordered groups with stable IDs, unit IDs, movement options and intended steps. Only the mover receives future intentions. |
| Defensive review | Ordered passes, attacks and server-resolved results tied to the plan revision and step. The defender gets the current opportunity. The mover gets one response at a time. |

1. **Send.** Check pilot eligibility, seat, base position and runtime. Rebuild from the recording.
   Validate intentions against simulated passes only up to the first unsupported or random decision.
   Keep private simulations out of [playAction](../functions/src/online.ts#L102), which writes
   visible steps, room views and deadlines.
2. **Defend.** Resolve against the server's provisional state. Return the newly visible step
   without future paths, group counts, dice or stop reason from later steps. Stop on forced
   interruption. Disable ordinary submissions and timeout shortcuts that bypass a pending exchange.
3. **Review.** Accept the current prefix before releasing the next response. Resume here keeps
   the revealed shot and its effects. Discard later responses but return remaining intentions
   to the mover for selective reuse. Revalidate retained groups in order with fresh decision IDs.
4. **Commit.** Reuse the recording and per-viewer projection logic for the accepted prefix.
   Atomically check match status, seat, action count, runtime and exchange revision with the
   write. Limit batches to fit the transaction. Store a request ID with the outcome so retries
   cannot fire twice. Reject a stale tab even if an undo restored the same action count.
5. **Resume.** Reconstruct from the accepted recording plus the private prefix. Check the
   pinned runtime before the normal [active runtime migration](../functions/src/online.ts#L50).
   Preserve the save and pause if unavailable. Expire superseded private data after acceptance
   or match termination. Never copy it into public reports or spectator steps.

Before enabling the pilot, exercise two seats, an outsider and a spectator in the emulator.
Check reads, callable responses, logs and notifications for future information. Retry a shot,
race two tabs, disconnect on both sides of each handoff and compare cold replay with the
accepted board. Measure document reads, writes, bytes and function time before adding checkpoints.
