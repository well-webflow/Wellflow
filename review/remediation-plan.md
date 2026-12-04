# Wellspring — App review remediation plan

Working document for the second submission. Reviewer wording is preserved; working IDs (F1–F6)
are ours, because the review notes carried no finding IDs.

## Handling

- Partner/App: Wellspring (Hybrid App — Designer Extension + Data Client)
- Authorized recipients: Kevin Gerstner; Webflow App Review
- Security owner: not required — no finding reports a credential exposure, cross-tenant access,
  or an exploitable production path. No containment lane is open.
- Sensitive details: none in this file. Secrets stay in `wrangler secret` (`WEBFLOW_CLIENT_SECRET`,
  `TOKEN_ENCRYPTION_KEY`) and are never quoted in the packet.

## Review target

- App type: Hybrid
- Issued review: Marketplace review notes received 2026-11-27 (no priorities assigned)
- Submitted artifact: `designer-extension/bundle.zip`, built from the tree whose app chunk is
  `assets/index-BLyBhK71.js` (the reviewer quotes that filename, and `designer-extension/dist`
  still holds it)
- Source revision: `main` @ `46d413e` ("Document the App for Marketplace review")
- Worker: `api.heywellspring.com` (Cloudflare Worker, Hono + D1)
- Authorized sandbox site: the demo site named in `review/submission-notes.md` — needs to be
  re-confirmed as published on `.webflow.io` before resubmission
- Release/resubmission owner: Kevin Gerstner

## Finding matrix

| ID | Reviewer title | Issued priority | Provenance | Authority | Acceptance criterion | Evidence state | Layer |
|----|----------------|-----------------|------------|-----------|----------------------|----------------|-------|
| F1 | OAuth Callback Does Not Provide a Persistent Installation Outcome | unassigned (reviewer lists it as required) | issued finding | Webflow-issued OAuth credential; audience Webflow Data API; resource customer sites; capability Custom Code; type authorization code → access token | Successful installs redirect to the authorized site in Designer **or** show a persistent confirmation with a link and instructions to open Wellspring from the Apps panel; the window closes only for a verified extension-initiated popup flow; error pages stay open and offer an actionable retry | **runtime-observed** | Automation + Database |
| F2 | Add Slider Setup and Usage Guidance | unassigned (required) | issued finding | N/A | After Create, the panel explains that content goes inside `swiper-slide`, that duplicating that element adds slides, and that the script must be installed from Setup; documentation is linked from both Setup and the edit view | source-verified | Automation |
| F3 | Prevent Accidental Nested Slider Creation | unassigned (required) | issued finding | N/A | Create refuses to build a slider inside an existing Waterfall wrapper and says which element to select instead | **runtime-observed** | Automation |
| F4 | Replace Native Browser Confirmation Dialogs | unassigned (recommended) | issued finding | N/A | Update, Uninstall and Disconnect confirm in-panel with Confirm/Cancel controls and report the outcome through `webflow.notify`; no `confirm()` remains | **runtime-observed** (breaking-Update panel still unreachable, see F6) | Automation |
| F5 | Remove Runtime Style Injection from the Loader | unassigned (recommended) | issued finding | N/A | The loader animation comes from the compiled stylesheet; `react-loader-spinner` is removed; the shipped bundle contains no styled-components runtime injection | **artifact-verified** (runtime owed) | Automation |
| F6 | Resubmit After Resolving Required Findings | unassigned | issued finding | N/A | Production bundle + matching source maps + review materials + change summary + test steps for Update, Uninstall and Disconnect | missing | Judgment (submission) |

Evidence states are per the skill's vocabulary: `missing`, `source-verified`, `artifact-verified`,
`runtime-observed`, `reviewer-accepted`. Nothing here is `reviewer-accepted`.

---

## Implementation cards

### F1 — Persistent installation outcome at the OAuth callback

**Observed behavior (source-verified).** `data-client/src/index.ts:254` defines one `authPage`
template whose body ends in `setTimeout(() => window.close(), 3000)`. Every callback outcome uses
it: success (`:346`), denial (`:288`), missing code (`:297`), bad/expired/replayed state (`:300`),
failed token exchange (`:328`), failed site listing (`:338`). The listing's Install URL is this
Worker's own `/auth` (`:222`), so a Marketplace install lands in an ordinary tab that closes itself
after three seconds with nothing to act on. The Designer Extension's own flow
(`designer-extension/src/lib/api.ts:93` → `window.open(API_BASE + '/auth')`) is the only flow the
auto-close was written for; it polls `checkAuthStatus` every 2s
(`useWaterfallInstall.ts:112`), so closing the window is a convenience there, not the signal.

**Owning layer.** Automation (callback rendering) + Database (the flow marker has to be stored
with the state row, not read from the callback query string).

**Control that must become true.** The callback distinguishes a flow the extension started from a
Marketplace install *on server-side state it minted itself*, auto-closes only the former, and
leaves every other outcome on a persistent page with a next action.

**Smallest responsible change.**

1. `data-client/src/index.ts` `/auth`: read an allow-listed `flow` query value (`panel`, default
   `marketplace`) and pass it to `saveState`. The extension appends `?flow=panel`.
2. `migrations/0002_oauth_state_flow.sql` + `schema.sql`: add `flow TEXT NOT NULL DEFAULT 'marketplace'`
   to `oauth_states`.
3. `data-client/src/db.ts`: `saveState(env, state, sessionId, flow)`; `consumeState` returns
   `{ flow } | null` instead of a boolean. Keep today's rule that a session-mismatched state is
   *not* deleted (`db.ts:54`).
4. Split `authPage` into three renderers:
   - `closingPage` — success, `flow === 'panel'` only. Keeps the 3s `window.close()`.
   - `outcomePage(title, message, actions)` — persistent, no script. Success on a Marketplace
     install lists each authorized site with an "Open in Designer" link and the instruction to
     open Wellspring from the Designer's Apps panel. `GET /v2/sites` already runs at `:340` and
     returns `shortName`, so the links need no extra scope.
   - Every error outcome uses `outcomePage` with a "Try again" link back to `/auth` (preserving
     `?flow=panel` when the state carried it, so a retry from the popup still behaves like one).
5. `designer-extension/src/lib/api.ts:94`: `window.open(\`${API_BASE}/auth?flow=panel\`, ...)`.
   It must stay the **first statement** of the click handler — `review/prohibited-popups.md`
   tells the reviewer exactly that, and an `await` in front of it would lose user activation.

**Decided 2026-11-27.** The persistent confirmation page, with per-site Designer links *as links*.
No redirect. A hard redirect depends on the `https://webflow.com/design/<shortName>` pattern, which is **not
documented** on the Hybrid Apps page the reviewer linked, nor on Designer Extensions, nor on
register-an-app (checked 2026-11-27). If that pattern ever changes, a link leaves the user with
working instructions; a redirect leaves them on an error page. The success page is therefore
persistent for a Marketplace install and auto-closing only when the state was minted with
`flow=panel`.

**Positive test.** `data-client/test/index.spec.ts`, `describe('oauth callback')`:
state minted at `/auth?flow=panel` → success response contains `window.close` and no site list.
State minted at `/auth` (no flow) → success response contains the site links and the Apps-panel
instruction, and **no** `window.close`.

**Negative/isolation tests.**
- A callback carrying `?flow=panel` whose state was minted without it renders the persistent page
  (proves the marker is server-side, which is the "verified" in "verified extension-initiated
  popup flow").
- Each error path — denial, no code, expired state, replayed state, cross-browser state, no cookie,
  502 from token exchange, 502 from site listing — renders no `window.close` and includes a retry
  link. The existing tests at `:308`–`:357` already drive five of these; extend their assertions.
- The existing state tests must keep passing unchanged: single-use, TTL, session-bound.

**Production artifact check.** `npm run build` in `designer-extension` (the `?flow=panel` string
must appear in the app chunk); `wrangler deploy --dry-run` for the Worker.

**Authorized runtime check.** On the sandbox site: (a) install from the listing's Install URL in a
plain tab → persistent page, Designer link works, panel shows Connected after the Designer is
reopened; (b) install from the panel's Install button → window closes, panel proceeds to Install
Code; (c) deny authorization in both flows → persistent cancelled page with a retry link.

**Rollback.** The migration is additive with a default, so the previous Worker version runs against
the new schema. `wrangler rollback` restores the old callback with no data change.

**Owner.** Kevin.

**Status — 2026-12-03: implemented, tested, deployed, runtime-observed.**

| Item | Value |
|------|-------|
| Added | `migrations/0002_oauth_state_flow.sql` and the matching column in `schema.sql` — `flow TEXT NOT NULL DEFAULT 'marketplace'` on `oauth_states`. Additive with a default, so the running Worker keeps working against the new schema |
| Changed | `src/db.ts` — new `OAuthFlow` type; `saveState()` takes the flow; `consumeState()` returns `{ flow }` or null instead of a boolean, and treats an unrecognised stored value as `marketplace`. The rule that a session-mismatched state is left in place is unchanged |
| Changed | `src/index.ts` `/auth` — reads an allow-listed `flow` query value, anything else being `marketplace`, and stores it with the state |
| Changed | `src/index.ts` — the single self-closing `authPage` is replaced by a `shell` plus three renderers: `closingPage` (success, panel flow only, keeps the 3s `window.close()`), `outcomePage` (persistent, no script, carries a **Try again** link back to `/auth`), and `installedPage` (the persistent Marketplace confirmation, listing each authorized site as a Designer link with the Apps-panel instruction) |
| Added | `escapeHtml()` — site names come from the Webflow API and are escaped before they reach the markup |
| Changed | `designer-extension/src/lib/api.ts` — opens `/auth?flow=panel`. Still the first statement of the click handler, so the window keeps its user activation |
| Tests | `npm test` in `data-client`: 33 passing, 6 new. They cover the flow recorded per install (`panel`, absent, and an unrecognised value), success closing the window only for the panel flow, a Marketplace install staying open with a Designer link, **a callback claiming `flow=panel` against a state minted as `marketplace` still getting the persistent page**, a site name being escaped rather than injected, and every failure page offering a retry while closing nothing |
| Tests | `npx tsc --noEmit` clean for the Worker; `npx wrangler deploy --dry-run` bundles |
| Artifact | Extension rebuilt for the `?flow=panel` change: `bundle.zip` sha256 `8c54bf980ac683a42b405cb0075f5526c613de31d906465181109142ce02ba33`, app chunk `assets/index-C6j0bh1F.js`; `/auth?flow=panel` present in the chunk |
| Deployed | 2026-12-03 by the developer: the D1 migration, then `npm run deploy`. Confirmed live from outside — `GET /auth` returns 302 and awaits `saveState` before redirecting, so the four-column insert including `flow` succeeded; the migration is therefore applied |
| Runtime observed | 2026-12-03 against `api.heywellspring.com`: a never-issued state returns 400 "Authorization expired", a missing code returns 400 "Authorization incomplete", and `error=access_denied` returns 200 "Authorization cancelled". All three carry a **Try again** link to `/auth` and contain zero occurrences of `window.close`. `GET /auth` sets the session cookie `HttpOnly; Secure; SameSite=Lax; Max-Age=900` |
| Runtime observed | 2026-12-03, by the developer, both success paths walked end to end: a Marketplace install opened from `/auth` in a plain tab stays open with working Designer links, and the panel's Install closes its own window. Replay of a spent state was checked at the same time |
| Not reachable by hand | The cross-browser state, since after any success the state is already spent and the page cannot tell the two refusals apart. Covered by `rejects a state issued to a different browser`, which also asserts the original browser's pending install survives the replay |
| Not reachable by hand | The token-exchange and sites-listing 502 branches. Forcing either means tampering with the live client secret, so they stay covered by the unit tests |

---

### F2 — Slider setup and usage guidance

**Observed behavior (source-verified).** `NewWaterfallLayout.tsx:33` Create calls `createWaterfall`
(`useWaterfallLogic.ts:134`), which builds wrapper → `.swiper` → `.swiper-wrapper` → one empty
`.swiper-slide` (`waterfallElements.ts:83`–`:93`), notifies "Created new Waterfall", and navigates
to the edit view. Nothing in `NewWaterfallView.tsx` or the edit views tells the user that the slide
is where content goes, that duplicating it adds slides, or that the script comes from Setup — which
is how the reviewer's test slider published as an empty block.

**Owning layer.** Automation.

**Control that must become true.** A user who has just created a slider is told, in the panel, how
to fill and activate it, and can reach documentation from both Setup and the edit view.

**Smallest responsible change.**
1. A `GettingStarted` card component (plain `Card` + `Paragraph`, no new dependency) with three
   steps: put content inside `swiper-slide`; duplicate `swiper-slide` to add slides; install the
   script from Setup and publish.
2. Render it at the top of the edit view (`edit/EditView.tsx`) — that is where Create lands — and
   on `NewWaterfallView.tsx` above the category list.
3. A documentation `NavigationLink` in `SetupView.tsx` (next to the Changelog heading) and in the
   edit view's card. `HomeView.tsx:56` already links `https://heywellspring.com`; this needs a real
   docs URL.
4. Make the create-success notify actionable: "Created new Waterfall. Add your content inside the
   swiper-slide element."

**Approach changed 2026-12-03.** The in-panel guidance cards are dropped. Instead a **Help**
link sits in the app's name bar (`WellflowHeader`), opposite the app name, so documentation is one
click from every view inside the app — Setup and the edit screens included, which is more than the
two places the finding asks for. The URL is per-app, on `WellflowApp.helpUrl`.

What this means for the finding: the "link to documentation" half is covered and then some. The
other half — explaining that content belongs inside `swiper-slide`, that duplicating it adds
slides, and that the script must be installed from Setup — now rests entirely on the documentation
page. **If that page does not carry those three points plainly, this finding comes back.**

Documentation stack chosen: VitePress, in `docs/` in this repo, deployed to Cloudflare Pages.
Markdown beside the code, versioned with it, with an Edit-on-GitHub link. No vendor tier to
outgrow — Mintlify's Pro is $450/month and GitBook's free plan has no custom domain.

`heywellspring.com/apps/waterfall` is the app's **marketing** page, not the docs, and Waterfall's
runtime prints it to the console deliberately. No redirect is involved. `helpUrl` points there for
now and moves to the documentation site once that site has content.

**Decided 2026-11-27.** A new documentation page, to be written and published alongside this work.
`heywellspring.com` and `/contact` are the only links in the extension today. **Still needed: the
URL.** The page has to exist, and cover slide content, duplication and script install, before the
resubmission goes in — the finding asks for a link from two places, so a dead or placeholder link
is worse than none.

**Positive test.** Manual, in the Designer: create a slider → the card is visible without
scrolling; both links open the docs page.

**Negative test.** The card never blocks or hides the settings UI; it renders with no waterfall
loaded and with a waterfall that has many slides.

**Production artifact check.** The docs URL appears in the bundle; `verify-bundle.js` keeps passing
(it is an https link, not a banned pattern).

**Runtime check.** Follow the guidance verbatim on the sandbox site: duplicate the slide twice, add
content, publish, confirm the slider works on the published page. Screenshot for the packet — this
is the reviewer's own reproduction, inverted.

**Rollback.** Presentational only; revert the component.

**Owner.** Kevin (docs page is a prerequisite).

---

### F3 — Nested slider validation

**Observed behavior (source-verified).** `createWaterfallElement` (`waterfallElements.ts:38`) takes
whatever `webflow.getSelectedElement()` returns and prepends into it. The only gate is
`parentEl?.children` (and `canCreate` in `NewWaterfallLayout.tsx:19`). Selecting a Waterfall
wrapper, the `.swiper`, the `.swiper-wrapper` or a `.swiper-slide` and clicking Create builds a
second slider inside the first.

**Owning layer.** Automation, with one Judgment call (below) that has to be settled first.

**Superseded 2026-12-03 — see "Why the rule changed" below. Original decision 2026-11-27: option
(a), structural elements only.** Nested sliders are an intended
feature in this codebase:
`syncWaterfallNameClass` skips a child that carries `ATTR_WATERFALL` because "a nested slider (a
thumbs or controller waterfall) owns its own name" (`waterfallElements.ts:171`). A blanket ban on
creating inside a Waterfall subtree would remove the thumbs/controller workflow. Options:
- **(a) Block the structural elements only** — refuse when the selection is a Waterfall wrapper or
  carries `swiper` / `swiper-wrapper` / `swiper-slide` (`STRUCTURAL_CLASSES`, `waterfallElements.ts:27`);
  allow a plain container deeper inside. Satisfies the reviewer's wording ("selecting an existing
  Waterfall wrapper does not create another slider inside it") and keeps thumbs sliders buildable.
  **This is the chosen rule.** The ancestor map below is therefore not needed.
- **(b) Block anywhere inside a Waterfall subtree** — strictest reading, removes the nested use case.
- **(c) Warn and let the user continue** — weakest; the reviewer asked for validation, so this is
  likely to come back.

**Control that must become true.** With a Waterfall wrapper or one of its structural elements
selected, Create does not mutate the canvas and the panel says which element to select instead.

**Smallest responsible change.**
1. `waterfallElements.ts`: `describeInvalidParent(el): Promise<string | null>` — returns the
   message when the target is disallowed, `null` when it is fine. Checks `ATTR_WATERFALL` on the
   element and its class chain against `STRUCTURAL_CLASSES`.
2. There is **no** `getParent()` on elements in `@webflow/designer-extension-typings` (only
   `getParentComponent`), so an ancestor check has to build a child→parent map from
   `webflow.getAllElements()` + `getChildren()`, keyed on the `{component, element}` id pair. Under
   option (a) the class/attribute test on the selection itself is enough and the map is unnecessary
   — a second reason to prefer (a).
3. Call it from `createWaterfall` (`useWaterfallLogic.ts:134`) before `setIsLoading(true)`, and
   surface the same message as `Button`'s `disabledTooltip` in `NewWaterfallLayout.tsx` by folding
   the check into `canCreate`, so Create is visibly unavailable rather than failing on click.

**Positive test.** Create still works on a plain section, div, and a Collection List Wrapper parent
in `cms` mode.

**Negative/isolation test.** With each of wrapper / `.swiper` / `.swiper-wrapper` / `.swiper-slide`
selected: Create is disabled with a tooltip, clicking it (if reachable) creates nothing, and the
element count on the canvas is unchanged.

**Runtime check.** In the Designer, reproduce the reviewer's path and confirm no second slider
appears and the message names a suitable parent.

**Rollback.** Revert the guard; nothing persists.

**Owner.** Kevin.

**Why the rule changed (2026-12-03).** Reading the runtime settled it: nesting is a supported,
documented feature, and one nesting position is not merely untidy but broken.

- `ATTR_NESTED` (`waterfall-nested`) maps to Swiper's `nested` option in the runtime's
  `src/modules/general.ts:23`, the panel already exposes it as **Nested** in the Touch/Click
  module, and Waterfall's README documents it: "Set to `true` on a Swiper nested inside another
  Swiper with the same direction, so touch events are captured correctly."
- Thumbs and controller sliders link by **name**, not by nesting — `thumbsConfig` resolves
  `waterfall-thumbs-swiper` through `getWaterfallByName`. An earlier note in this plan implied
  nesting was how they are built; that was wrong, and the real nested use case is Swiper's
  vertical-inside-horizontal.
- The runtime initializes each slider with `el.querySelector('.swiper')`, where `el` is the
  element carrying `waterfall` (runtime `src/index.ts:120`). `createWaterfallElement`
  **prepends**, so a slider created with a wrapper selected lands first in document order: the
  outer slider initializes on the **inner** slider's element and never builds its own track.
  That is exactly the gesture the reviewer reported, and it silently breaks a working slider.

Position by position: the wrapper is broken as above; `.swiper` puts a slider where the runtime
ignores it; `.swiper-wrapper` is the track, whose children must be slides; `.swiper-slide` is
where a nested slider belongs. So the rule blocks the first three and allows the fourth, which
still satisfies the issued wording ("selecting an existing Waterfall wrapper does not create
another slider inside it") without removing the documented feature.

**`waterfall-nested` stays manual (decided 2026-12-03).** An automatic version was built and
then withdrawn. Because Swiper applies `nested` only to an inner slider matching its parent's
direction, deriving it means tracking position *and* direction and keeping the attribute in step
as either changes — more moving parts than the finding calls for. The setting remains the user's
to switch on under Touch & Click, as it was. No part of this is required by the finding.

**Status — 2026-12-03: implemented, artifact-verified, runtime-observed.**

| Item | Value |
|------|-------|
| Added | `describeInvalidParent()` in `waterfallElements.ts` — returns the reason a selection cannot hold a slider, or null. Blocks `[waterfall]`, `.swiper`, `.swiper-wrapper`; allows `.swiper-slide`. It reads the selection's own attribute and class chain, so it needs no ancestor walk |
| Changed | `useWaterfallLogic.ts` — `createWaterfall()` refuses an invalid parent with a `webflow.notify` naming what to select instead |
| Changed | `NewWaterfallLayout.tsx` — Create is disabled for an invalid selection, with the reason as its tooltip, so the action is visibly unavailable instead of failing on click. The action re-checks on click, since the selection can change between render and click |
| Unchanged | `waterfall-nested` is still a normal setting under Touch & Click. Nothing sets it for the user |
| Tests | `npx tsc --noEmit` clean; `npx eslint . --ext ts,tsx --quiet` no errors |
| Artifact | `bundle.zip` sha256 `8c54bf980ac683a42b405cb0075f5526c613de31d906465181109142ce02ba33`; app chunk `assets/index-C6j0bh1F.js`, stylesheet `assets/index-KYv_-395.css` |
| Artifact check | All three refusal messages are present in the app chunk. `insertRule`, `styled-components` and `confirm(` remain at 0 |
| Runtime observed | 2026-12-03, by the developer in the Designer: Create refuses the wrapper, `.swiper` and `.swiper-wrapper`, and still works inside a `.swiper-slide`. Reported as "observed fixed and complete" |

**Second bug found in testing (2026-12-03), not a review finding.** Deleting a slider while its
settings were open in the edit view left the panel holding a stale element handle, and Save then
returned without a word — `saveWaterfall` bailed out at `if (!el) return` / `if (!attr) return`,
so a save against a deleted slider looked exactly like one that worked. The Designer API has no
"element deleted" event (only `selectedelement`, `mediaquery`, `currentpage`, `currentcmsitem`
and `currentappmode`), so the panel now checks whether the loaded element still answers at the
two moments that matter: when the selection changes, since deleting an element changes it, and on
save. A missing slider unloads, reports through `webflow.notify`, and returns the user to the
Edit list; every silent `return` in `saveWaterfall` now reports instead.

The slider is deliberately **not** rebuilt. The element was deleted on purpose or by an action
the user is about to undo, and a replacement would be an empty slider with none of the original's
content or styling, re-added to a page the user may have just cleared — so the message points at
the Designer's own undo, which restores the real element. No timer was added: a poll would cost
API calls for the whole time the panel is open, and the only case the selection-driven check
misses is a deletion made without the element being selected, which surfaces at the next
selection change or save anyway.

**Bug found while verifying F3 (2026-12-03), not a review finding.** Creating a second waterfall
under a name already used classed the new wrapper with a combo chain — `.swiper-slide.my-slider`
instead of `.my-slider`. `getOrCreateStyle` in `src/utils/webflowHelpers.ts` accepted any style
matching the name, and `getOrCreateComboStyle` creates a combo of the waterfall's name under each
of `swiper`, `swiper-wrapper` and `swiper-slide`, so four styles share that name after the first
create. A combo is bound to its base chain, so applying one classed the wrapper as a slide as
well — and the runtime counts slides with `swiperEl.querySelectorAll('.swiper-slide')`, which is
descendant-wide, so the outer slider's slide count would have included it. The default name
"New Waterfall" made this the common path: the second create hit it unless renamed first.
`getOrCreateStyle` now ignores a combo match and looks for the plain class before creating one.
It predates this review round — `webflowHelpers.ts` is unchanged since the submitted build — and
elements already created keep the wrong chain until fixed by hand in the Designer.

**Reviewer note (draft).** Paste-ready; adjust once runtime observation is recorded.

> **Prevent Accidental Nested Slider Creation.** Resolved. Create now refuses a selection that
> cannot hold a slider and names what to select instead: the Waterfall wrapper itself, the
> `.swiper` container, and the `.swiper-wrapper` track. The button is disabled with the reason
> on it, and the action re-checks on click, since the selection can change in between.
>
> The wrapper case is the one you reported, and it was worse than a tidiness problem: the
> runtime initializes each slider with `el.querySelector('.swiper')` and the App inserts the new
> structure first in document order, so the outer slider would initialize on the inner slider's
> element and never build its own track.
>
> Creating inside a `.swiper-slide` is deliberately still allowed. A slider inside a slide is
> the nested configuration Swiper's `nested` option exists for, which Waterfall exposes as
> `waterfall-nested` and documents, so blocking it would remove a supported feature rather than
> prevent an accident. That option stays the user's to set, under Touch & Click.

---

### F4 — In-panel confirmation instead of `confirm()`

**Observed behavior (source-verified).** Three `confirm()` calls:
`useWaterfallInstall.ts:65` (breaking update), `SetupView.tsx:46` (uninstall), `SetupView.tsx:70`
(disconnect). All three sit in click handlers, which is what `review/prohibited-popups.md` told the
reviewer — the new finding is about suppression inside an embedded frame, not about popups. The
reviewer notes they did not reproduce suppression; the fix is still cheap and removes the doubt.
`useWaterfallInstall` has exactly one consumer, `SetupView`, so the surface is small.

**Owning layer.** Automation.

**Control that must become true.** Each destructive action asks in-panel, proceeds only on an
explicit Confirm, and reports success or failure through `webflow.notify`.

**Smallest responsible change.**
1. A `ConfirmPanel` component (title, body, Confirm, Cancel) rendered inline in the Setup card —
   not a portal or overlay, so nothing depends on dialog support.
2. `useWaterfallInstall.update()` drops the `confirm()` and instead exposes
   `needsUpdateConfirmation` / `confirmUpdate()` / `cancelUpdate()`; `SetupView` renders the
   breaking-change copy that is currently inside the `confirm()` string (it already has the same
   text as a paragraph at `SetupView.tsx:204`).
3. `handleUninstall` and `handleDisconnect` become `requestUninstall` / `requestDisconnect` plus
   confirmed handlers. The existing `webflow.notify` success/error calls stay as they are.
4. Add `[/\bconfirm\(/, 'confirm()']` to the banned patterns in `verify-bundle.js:51` so the
   artifact proves the dialogs are gone.

**Positive test.** Each action: Confirm runs it and notifies; Cancel leaves state untouched and
runs nothing.

**Negative/isolation test.** The buttons stay disabled while a request is in flight (today's
`isUninstalling`/`isInstalling` gating), and a failed request notifies Error and restores the
buttons. `npm run verify` fails if `confirm(` reappears.

**Runtime check.** Part of the Update / Uninstall / Disconnect test steps the reviewer asked for
(see F6).

**Rollback.** Revert; `confirm()` was the only prior behavior.

**Owner.** Kevin.

**Status — 2026-11-30: implemented and artifact-verified. 2026-12-03: runtime-observed, except the breaking-Update panel.**

| Item | Value |
|------|-------|
| Added | `designer-extension/src/components/UI/ConfirmPanel.tsx` — inline `role="alertdialog"`, Cancel autofocused, Escape cancels, both controls disabled while the action runs |
| Changed | `useWaterfallInstall.ts` — `confirm()` gone; `update()` opens the confirmation, new `isUpdateConfirmOpen` / `confirmUpdate()` / `cancelUpdate()`; unused `latestVersion` dropped from the hook |
| Changed | `SetupView.tsx` — `pendingAction` state drives Uninstall and Disconnect confirmations; the buttons that open a confirmation are disabled while one is open; all three outcomes report through `webflow.notify`, cancellation included |
| Changed | `components/Typography.tsx` — `Heading` and `Paragraph` accept `id`, so the panel can point `aria-labelledby` / `aria-describedby` at them |
| Changed | `verify-bundle.js` — added the banned pattern `/\bconfirm\(/`, so the artifact itself enforces this finding |
| Tests | `npx tsc --noEmit` clean; `npx eslint . --ext ts,tsx --quiet` no errors. (`npm run lint` still reports 14 pre-existing warnings under `--max-warnings 0`, all in files this change does not touch.) |
| Build | `npm run build` passed, new verifier included |
| Artifact | `bundle.zip` sha256 `8c54bf980ac683a42b405cb0075f5526c613de31d906465181109142ce02ba33`; `sourcemaps.zip` sha256 `3c48ea6523ad5b780b9789a58e0a8f17b71fb1d9ae022879d268082c105c379a`; app chunk now `assets/index-C6j0bh1F.js` (was `assets/index-BLyBhK71.js`) |
| Artifact check | `confirm(` occurs 0 times in every bundled `.js`, `.css` and `.html` file; `alertdialog` occurs once |
| Runtime observed | 2026-12-03, by the developer in the Designer: the confirmation panels appear and behave. **Still outstanding:** the breaking-version Update panel, which cannot be reached until a test site sits behind the pinned version — the same setup F6 needs for the Update test steps. Recorded separately rather than treating this finding as fully exercised. |

**Unrelated change in the same build (2026-12-01).** VS Code bundles TypeScript 6.0.3 while the
project builds on 5.9.3, and TS 6 stopped honouring this project's `typeRoots` override, so the
editor reported 80 phantom `Cannot find name 'webflow'` errors. Fixed by dropping `typeRoots` and
referencing the typings directly from `src/vite-env.d.ts`, dropping the non-package `types` entry
in `data-client/tsconfig.json`, and replacing the one `process.env.NODE_ENV` read in
`WaterfallContext.tsx` with `import.meta.env.DEV`. Both projects now typecheck clean under 5.9.3
and 6.0.3. Only the last of these changes emitted output; it is why the app chunk is
`assets/index-C6j0bh1F.js` and the bundle checksum differs from the earlier F4 build. The
production bundle now contains no `process.env` reference at all.

**Dev-script change (2026-12-01), not in the artifact.** `npm run dev` ran
`concurrently -r "webflow extension serve" "vite"`, and both default to port 1337, so every run
printed "Port 1337 is already in use" from whichever bound second. The CLI server now takes 1338
(`webflow extension serve 1338`), leaving 1337 to Vite, which is what the Designer connects to.
This touches only `scripts.dev` in `designer-extension/package.json`, so `dist/` and `bundle.zip`
are unaffected — but `verify-bundle.js` compares the `package.json` inside `sourcemaps.zip`
against the one on disk. The F5 build has since refreshed it, so both archives match the
`package.json` on disk again.

**Reviewer note (draft).** Paste-ready; adjust once runtime observation is recorded.

> **Replace Native Browser Confirmation Dialogs.** Resolved. All three `confirm()` calls are
> gone — breaking-version Update, Uninstall and Disconnect now confirm in-panel through a new
> `ConfirmPanel` component (`designer-extension/src/components/UI/ConfirmPanel.tsx`) rendered
> inline in the Setup tab: no native dialog, no portal and no overlay, so nothing about it can be
> suppressed by the embedding frame. Each action reports its outcome through `webflow.notify`,
> including cancellation. Cancel takes focus when the confirmation appears, so a stray Enter on
> the button that opened it cannot carry through into confirming, and Escape cancels. The build
> now enforces this: `verify-bundle.js` fails on `confirm(` anywhere in the bundle, and the
> submitted `bundle.zip` contains zero occurrences across every `.js`, `.css` and `.html` file.
> The app chunk is `assets/index-C6j0bh1F.js`, replacing the `assets/index-BLyBhK71.js` named in
> the review notes.

**Follow-on — done.** `review/prohibited-popups.md` described the three `confirm()` calls as
click-gated; its "Confirmation dialogs" section now records that they are gone and what replaced
them, so it no longer contradicts the bundle.

---

### F5 — Remove runtime style injection from the loader

**Observed behavior (artifact-verified).** `designer-extension/src/components/UI/Loader.tsx:1`
imports `Puff` from `react-loader-spinner`. The shipped chunk
`designer-extension/dist/assets/index-BLyBhK71.js` — the file the reviewer names — contains three
`styled-components` references and one `insertRule`. `Loader` has exactly one usage,
`WaterfallLayout.tsx:32`. So the dependency buys one 40px spinner behind a dim overlay.

**Owning layer.** Automation.

**Control that must become true.** The loader animates from the compiled stylesheet, the dependency
is gone from `package.json` and the lockfile, and the production bundle contains no
styled-components runtime and no `insertRule`.

**Smallest responsible change.**
1. Rewrite `Loader.tsx` as a div-based spinner using Tailwind's `animate-spin` (already compiled —
   `SetupView.tsx:114` uses it on the FontAwesome spinner) or a `@keyframes` block in
   `src/index.css`, which `build-css.js` compiles into the shipped `assets/app.css`.
2. `npm uninstall react-loader-spinner` in `designer-extension`.
3. Add `[/insertRule/, 'runtime style injection']` and `[/styled-components/, 'styled-components runtime']`
   to `verify-bundle.js` banned patterns — this is the finding's own acceptance test, enforced on
   the artifact.

**CSP note.** The reviewer asks to "verify compatibility under the enforced CSP" and states that
`insertRule` alone does not establish a CSP failure. We are not claiming it does: the change removes
the dependency because it is unnecessary, and the artifact check proves the removal. If the packet
needs a CSP claim, it should say only that the panel renders with no style-src violation in the
Designer console — observed, not inferred.

**Positive test.** The overlay still appears during `isLoading` and animates in both Designer
themes.

**Negative/isolation test.** `npm run verify` fails if either pattern reappears; `grep -c insertRule`
on the new chunk returns 0.

**Production artifact check.** Rebuild, then confirm on the new chunk:
`grep -c "styled-components" dist/assets/index-*.js` → 0, `grep -c insertRule` → 0. Record the new
chunk hash — it replaces `index-BLyBhK71.js` in the packet, and the reviewer cited that name.

**Rollback.** Revert the component and reinstall the dependency.

**Owner.** Kevin.

**Status — 2026-12-01: implemented, artifact-verified. Runtime observation owed.**

| Item | Value |
|------|-------|
| Changed | `src/components/UI/Loader.tsx` — the `Puff` import is gone; the overlay now renders two `<span>` rings styled by `.loader-rings`, and carries `role="status"` with an accessible name |
| Changed | `src/index.css` — added `.loader-rings` and `@keyframes loader-rings`, next to the existing `@keyframes tooltip-in`, so the animation compiles into `assets/*.css` |
| Removed | `react-loader-spinner` from `package.json` and `package-lock.json` (`npm uninstall`) |
| Changed | `verify-bundle.js` — added the banned patterns `/insertRule/` and `/styled-components/` |
| Tests | `npx tsc --noEmit` clean; `npx eslint . --ext ts,tsx --quiet` no errors |
| Build | `npm run build` passed, which is itself the finding's test: the build fails on either new pattern |
| Artifact | `bundle.zip` sha256 `8c54bf980ac683a42b405cb0075f5526c613de31d906465181109142ce02ba33`; `sourcemaps.zip` sha256 `3c48ea6523ad5b780b9789a58e0a8f17b71fb1d9ae022879d268082c105c379a`; app chunk `assets/index-C6j0bh1F.js`, stylesheet `assets/index-KYv_-395.css` |
| Artifact check | `insertRule`, `styled-components`, `confirm(` and `process.env` each occur 0 times in every bundled `.js`, `.css` and `.html` file (the app chunk alone is 191,291 bytes). The reviewed build had 1 × `insertRule` and 3 × `styled-components` in `assets/index-BLyBhK71.js`. |
| Side effect | `bundle.zip` is 11.8 KB smaller than the F4 build: 433,611 → 421,447 bytes |
| Runtime owed | Confirm the overlay appears and animates, in both Designer themes. It renders from `WaterfallLayout.tsx:32` on `isLoading`, set by only three paths: `createWaterfall`, `loadWaterfall` and `initNewWaterfall`. The last sets and clears it with no await in between, so React batches it and nothing paints — ignore that path. Use **Create**, or the reload button in the edit toolbar (`EditLayout.tsx:32` → `loadWaterfall`), which re-runs `searchForWaterfalls`: one `getAllElements()` plus a `getWaterfallName()` per element, so the busier the page, the longer the overlay holds. With Reduce Motion on, the rings correctly render as a single static ring |

**On the CSP question.** The reviewer asked us to verify compatibility under the enforced CSP and
noted that `insertRule` alone does not establish a CSP failure. We make no CSP claim: the
dependency is gone because the extension never needed runtime styling, and the artifact check
above is what proves the removal. If a CSP statement is wanted, it should say only that the panel
renders with no style-src violation in the Designer console — observed, not inferred — and that
observation is still owed.

**Accessibility note (not required by the finding).** The replacement honours
`prefers-reduced-motion: reduce` with a resting ring, and the overlay is announced as a status
region. The `Puff` component did neither.

**Reviewer note (draft).** Paste-ready; adjust once runtime observation is recorded.

> **Remove Runtime Style Injection from the Loader.** Resolved. `react-loader-spinner` is
> uninstalled and the `Puff` loader is replaced by two rings animated from `@keyframes
> loader-rings` in `src/index.css`, which compiles into the bundled stylesheet
> (`assets/index-KYv_-395.css`). The submitted bundle contains zero occurrences of `insertRule`
> and zero of `styled-components` across every `.js`, `.css` and `.html` file; the reviewed build
> had one and three respectively in `assets/index-BLyBhK71.js`. `verify-bundle.js` now fails the
> build on either pattern, so the removal is enforced rather than asserted. The bundle is 11.8 KB
> smaller as a result. We make no claim that `insertRule` would have failed under the enforced
> CSP — the dependency is removed because the extension does not need runtime styling.

---

### F6 — Resubmission packet

**Owning layer.** Judgment (submission), gated on F1–F3 at minimum.

**What the reviewer asked for.** A production bundle with matching source maps, review materials, a
summary of changes, and **test steps for Update, Uninstall and Disconnect**, which they could not
verify.

**Steps.**
1. `cd designer-extension && npm run build` — `clean-webflow.js` → `tsc` → `vite build` →
   `build-css.js` → `extract-sourcemaps.js` → `webflow extension bundle` → `verify-bundle.js`.
   Record `bundle.zip` + `sourcemaps.zip` checksums and the new app-chunk filename.
2. `cd data-client && npm test && npm run deploy`. Run the D1 migration first:
   `npx wrangler d1 execute wellspring --remote --file=./migrations/0002_oauth_state_flow.sql`.
3. Publish the sandbox `.webflow.io` site with the corrected revision installed.
4. Run **App Review Preflight** on the corrected `bundle.zip` and the same review ZIP that goes on
   the form; keep the `wfpre_…` receipt. Report its own labels (Blocker / Required update / Manual
   review / Suggested update) and readiness (`ready` / `changes_required` / `needs_review`) as
   they come back. The receipt reconciles artifacts; it is not acceptance of any finding.
5. Write the reviewer-facing test steps. Update and Disconnect both need setup:
   - **Update** needs a site behind the pin. `WATERFALL_VERSION` lives in `data-client/src/index.ts`
     and the release metadata in `src/releases.ts`. Plan: install on the sandbox site while the
     Worker pins an older release, then deploy the current pin — the panel then shows "Update
     available" (routine) or "Update needs review" (breaking) depending on the release pair chosen.
     Both kinds should be demonstrated, because only the breaking one shows the confirmation.
   - **Uninstall** is reachable whenever the script is installed: Uninstall → publish → confirm the
     script is gone from the live page.
   - **Disconnect** only renders when the site is authorized and the script is *not* installed
     (`SetupView.tsx:157`), so the steps must say: Install → Uninstall → Disconnect.
6. Update `review/` to match the new bundle: `prohibited-popups.md` (the `confirm()` section),
   `submission-notes.md` (the chunk name, the callback behavior, the dependency list), and add a
   `review/change-summary.md` mapping F1–F6 to files, tests and evidence.

**Owner.** Kevin.

---

## Sequencing

Two independent lanes, then one convergence:

- **Lane A (Worker):** F1 — `index.ts`, `db.ts`, `schema.sql`, migration `0002`, vitest, deploy.
- **Lane B (Extension):** F5 → F3 → F4 → F2 — F5 first because it is self-contained and shrinks the
  bundle; F2 last because it depends on the docs URL existing.
- **Converge:** the `?flow=panel` change in `lib/api.ts` belongs to Lane A's acceptance but lives in
  the extension, so it ships with the Lane B bundle. Then F6: rebuild, deploy, publish sandbox,
  Preflight, runtime evidence, packet.

Suggested branch: `review-round-2` off `main` @ `46d413e`.

## Verification receipts

| State | Evidence | Result |
|-------|----------|--------|
| Source verified | Paths/lines cited per card; `npm test` (data-client), `tsc` + `eslint` (extension) | **F3, F4, F5 done** (tsc clean, eslint no errors); F1, F2 pending |
| Artifact verified | `npm run build`; `verify-bundle.js` incl. new `confirm(` / `insertRule` / `styled-components` patterns; new chunk hash | **F3, F4, F5 done** (bundle.zip `8c54bf98…`; 0 × `confirm(`, `insertRule`, `styled-components`); F1, F2 pending |
| Installed revision verified | Sandbox `.webflow.io` site, version receipt from the Setup tab | pending |
| Runtime observed | Marketplace install, panel install, denial path, Update (routine + breaking), Uninstall, Disconnect | **F3 done; F4 done except the breaking-Update panel**; F5 and F1 pending |
| Submitted | Submission receipt + `wfpre_…` Preflight receipt | pending |
| Reviewer accepted | — | not applicable yet |

## Decisions taken 2026-11-27

- **F1** — persistent confirmation page for Marketplace installs; auto-close only for a
  `flow=panel` state. No Designer redirect.
- **F3** — block the structural elements only (option (a)); nested thumbs/controller sliders stay
  buildable.
- **F2** — link to a new documentation page, to be written as part of this round.

## Open items blocking resubmission

1. **F2** — the documentation page itself, and its URL, do not exist yet.
2. **F6** — an older-pin deployment, or another route, to demonstrate the Update path.

## Verdict

`NOT READY TO RESUBMIT` — F1 is deployed and runtime-observed. F3 is runtime-observed. F4 is runtime-observed apart from the
breaking-version Update panel, which needs a site behind the pinned version to reach. F5 is
artifact-verified with its visual check still owed. Two required findings remain unstarted: F1
(OAuth callback completion) and F2 (slider setup guidance, also waiting on a documentation page
that does not exist yet). This states partner readiness, not any Webflow decision.
