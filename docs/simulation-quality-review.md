# Simulation quality review

Reviewed 15 December 2026 at `d4776d4`. The numbers below are a baseline for existing features. They come from local preset decoding, backend comparisons, headless Chromium and WebKit journeys, and isolated Redux timings. They are not production benchmarks. Keep the offline preset path, indexed chunk delivery, typed buffers and separate display frame.

| Phase | Priority | Scope | Status |
| --- | --- | --- | --- |
| 1 | Critical | Moon stability and orbital readouts | Verified locally |
| 2 | Critical | Event processing and playback continuity | Verified locally |
| 3 | High | Playback controls, frames and accuracy language | Verified locally |
| 4 | High | Scene and mobile legibility | Verified locally, physical phone pending |
| 5 | Medium | Guided exploration | Verified locally |
| 6 | High | Cross-feature regression and consistency | Verified locally |
| 7 | High | Reference reliability and interaction edge cases | Verified locally |
| 8 | High | Interface resilience and consistency | Verified locally |
| 9 | Critical | Simulation integrity and configuration continuity | Verified locally |

The improvement cycle closed after Phase 9 on 16 December 2026. The [low-priority backlog](#low-priority-backlog) records the remaining findings. No further phase is scheduled.

## Phase 1. Moon stability and orbital readouts

In Inner system, Phobos began 9,408 km from Mars. With hourly RK4 it reached 223,544 km after 20 hours and 1,704,956 km after 30 hours. At about 30 hours the adaptive DP853 run gave 9,473 km. Raising playback quality alone left RK4's result unchanged. Phobos also escaped in Full system, Mimas escaped in Gas giants + moons and Full system, and Deimos escaped late in Inner system. These small moons are test particles excluded from the energy calculation, so even a tiny energy residual can hide a lost moon.

- Resolve fast orbits in the integrator and sample them often enough for smooth playback. Check both saved positions and interpolated motion. Document costs and preserve static delivery and the mobile memory budget.
- Account for both bodies' gravity when computing relative orbital elements for massive pairs. Apply the same rule to desktop and mobile details, hover readouts and orbit lines. Preserve one-way gravity for test particles.
- Regenerate affected presets and invalidate stale assets. Test whole clips, chunk seams and a live run against an independent integration or orbital calculation.

**Acceptance.** Phobos, Deimos and Mimas stay bound throughout the affected clips. Charon's displayed period agrees with the roughly 6.38 days measured in the trajectory (previously 8.22 days). Check that unrelated presets still start offline.

### Phase 1 results

The [step limit and orbital calculation](../ARCHITECTURE.md#cubic-hermite-interpolation--per-integrator-emission) ship in the third revision of the preset data. Snapshot counts and playback duration in real seconds are unchanged. The shorter time span in the three fast-moon clips is intentional.

| Preset | Outer step | Simulated days | Saved positions per body |
| --- | ---: | ---: | ---: |
| Default and NEOs | 3,600 s | 2,500 | 6,001 |
| Inner system | 173 s | 120.1 | 6,001 |
| Gas giants + moons | 515 s | 357.6 | 6,001 |
| Full system | 173 s | 80.1 | 4,001 |

- [Backend regressions](../backend/src/test/java/personal/spacesim/simulation/SimulationFactoryTest.java) compare two RK4 chunks of Phobos positions with DP853 and check all three fast moons in a six-body RK4 run over the original 60,000 hours.
- [Decoded asset checks](../frontend/src/app/utils/presetOrbits.test.ts) cover saved samples, interpolated midpoints and chunk boundaries. Saved distances across the affected clips were 9,238–9,520 km for Phobos, 23,454–23,463 km for Deimos and 182,537–189,458 km for Mimas.
- Charon's measured period and desktop readout both round to 6.38 days. The [browser checks](../frontend/e2e/journeys/moon-orbits.spec.ts) also cover the mobile orbit size. These comparisons establish consistency within the simulation. Agreement with observed ephemerides over the whole interval remains unverified.
- All five presets loaded locally without simulation API calls. A custom Inner system run using RK4 at High quality reported the same 173-second step as the preset. All 27 applicable browser journeys passed.

## Phase 2. Event processing and playback continuity

Seeking from start to end triggered 49,157 Redux notifications for 49,155 detected events in Gas giants + moons. Only 200 log rows survive. Local production-mode store processing took 5.3–6.3 seconds there and about 3.5 seconds for Full system (34,196 events), excluding rendering.

Before Phase 2, the shorter Phase 1 clips yielded 8,455 events in Gas giants + moons and 2,565 in Full system. The event processing algorithm was unchanged at that point.

- Batch narration, advance through sorted events without rescanning history each tick, and reduce repetitive moon events. Keep meaningful events discoverable and preserve rewind and eviction semantics.
- Fit live chunks and prefetch headroom to client capacity. With 40 bodies, hourly DP853 and High quality, a 12 MiB buffer held 6,553 of 10,000 samples. The requested 5 June 2024 start became 26 October. The next append skipped from July to December 2025.

**Acceptance.** Repeat the seek benchmark and record latency and notification counts. Check that log work stays bounded, events appear once, and low-memory playback starts at the chosen epoch and crosses successive chunks without a time jump.

### Phase 2 results

The [event middleware](../frontend/src/app/store/middleware/notableEventsMiddleware.ts) checks the next pending event once per tick. Seeks use binary search and one log update containing at most 200 rows. Marker and log clicks retain fractional event positions.

| Original workload | Notifications before | Notifications after | Seek before | Median seek after |
| --- | ---: | ---: | ---: | ---: |
| Gas giants + moons, 49,155 events | 49,157 | 2 | 5.3–6.3 s | 0.32 ms |
| Full system, 34,196 events | 34,198 | 2 | about 3.5 s | 0.28 ms |

For the comparison, replay the event lists from the original clips at `d4776d4` in a production-mode store, subscribe to count notifications and time the dispatch from the start to the last saved index. The new times are medians of five local seeks. They exclude scanning, decoding and rendering. A [regression test](../frontend/src/app/store/middleware/notableEventsMiddleware.test.ts) pins dispatch count, log order, rewind behavior and marker identity without relying on machine speed.

With the [moon event rules](../ARCHITECTURE.md#timeline-events), the current Gas giants + moons clip yields 400 events and Full system yields 112. The [desktop check](../frontend/e2e/journeys/notable-events.spec.ts) verifies that seeking forward, rewinding and seeking again leaves the same 200 clickable rows in the dense preset.

The [mobile WebKit check](../frontend/e2e/journeys/live-playback.spec.ts) ran Full system with 40 bodies, Hours, DP853 and High quality. It verified the requested 5 June 2024 epoch, identical paused timestamps before and after successive appends through chunk four, and forward playback after eviction. The 12 MiB rolling buffer holds 6,486 samples including both clocks and energy. Each transfer contains at most 3,243 samples. [Server tests](../backend/src/test/java/personal/spacesim/apis/SimulationControllerTest.java) check every timestamp across four chunks for RK4 and DP853. Smaller transfers increase request frequency at the same playback quality.

Local verification passed 239 backend tests, 464 frontend tests and all 29 applicable browser journeys. The asset generator was gated off. The frontend production build, lint and TypeScript checks also passed. Mobile verification used headless WebKit.

## Phase 3. Playback controls, frames and accuracy language

- Show completion and offer Replay at a preset's end. Handle the reverse boundary and distinguish a temporary wait for live data. The default clip currently stops after about 100 seconds at 1× with Pause still visible.
- Disable unavailable display frames and select a valid fallback on resubmission. Switching from an Earth-centred view to Gas giants + moons currently leaves a geocentric label and empty Jupiter measurements.
- Label energy drift as a system measurement. Explain how the reference comparison differs and indicate unsupported bodies explicitly. Mobile currently calls a value below 0.0001% “Accuracy”.

**Acceptance.** Check boundaries, replay, buffering, resubmission and reference availability on supported viewports. Labels and measurements should describe the same state.

### Phase 3 results

The [playback checks](../frontend/e2e/journeys/playback-states.spec.ts) cover four scenarios on both desktop Chromium and mobile WebKit.

- The default preset stops at index 6,000. Replay reuses the loaded clip. Reverse stops at index zero and offers Play forward.
- Holding the second live chunk leaves the player buffering at index 5,000. Releasing it advances playback without another click. [Reducer tests](../frontend/src/app/store/slices/SimulationSlice.test.ts) also cover manual pause, evicted history and expired sessions.
- Starting in Geocentric view, switching to Gas giants + moons fixes the view on the Sun and shows Jupiter’s range in AU. Inner system restores the saved Geocentric preference.
- Both body panels separate system energy drift from the position difference at the last saved snapshot. Selecting the Moon explains the lack of reference data without a request. Selecting Mercury retrieves distance and angle. [Middleware tests](../frontend/src/app/store/middleware/groundTruthMiddleware.test.ts) cover changes of selection during a failed request.

Local verification passed 473 frontend tests, the production build, lint, TypeScript and all 37 applicable browser journeys. The suite skipped 15 viewport combinations by design. Mobile checks used headless WebKit. Dense scene labels still overlap in the screenshots.

## Phase 4. Scene and mobile legibility

- Resolve overlapping labels, especially Earth and Moon. Give mobile users a way to identify similar-looking body buttons and see the date while scrubbing.
- Keep the selected body visible above the detail sheet. Reduce the space occupied by controls in landscape. Make dense event markers easier to distinguish and select.

**Acceptance.** Inspect default and full-system screenshots in portrait, landscape and desktop layouts. Verify selection, seeking, marker targeting and safe-area clearance on a touch device.

### Phase 4 results

- The original four-way label layout made names jump during playback. [Labels](../frontend/src/app/utils/labelLayout.ts) now stay 34 CSS pixels above their bodies, even when names overlap. [Visibility tests](../frontend/src/app/utils/labelLayout.test.ts) cover control clearance, and the [playback check](../frontend/e2e/journeys/legibility.spec.ts) measures the offset on consecutive frames.
- The mobile rail displays each body’s name. The UTC day stays visible during seeking. The camera centers the selected body in the space left by the inspector. On short landscape screens the inspector moves beside the scene and the collapsed dock shrinks from 156 to 92 CSS pixels before safe-area padding.
- A single dot seeks immediately. A numbered group opens a list of individual events. The [marker tests](../frontend/src/app/utils/markerLayout.test.ts) cover target spacing at both endpoints and preservation of fractional positions. Marker choices and event messages share the playback clock’s saved UTC date.

The [browser checks](../frontend/e2e/journeys/legibility.spec.ts) cover the default and full presets, individual and grouped events, and rotation while tracking Earth and Charon. They use Chromium and touch-enabled WebKit, including 390 × 844, 844 × 390, 360 × 640 and 640 × 360 viewports. The rotation check simulates safe-area insets. A physical phone check remains open for drag gestures, edge taps and rotation with a real cutout.

Local verification passed 478 frontend tests, the production build, lint, TypeScript and all 41 applicable browser journeys. The suite skipped 17 viewport combinations by design.

## Phase 5. Guided exploration

Desktop autorun can skip the introduction and setup. Guide visitors from exploring the solar system to selecting Earth, changing the display frame, comparing against reference positions and running their own configuration.

**Acceptance.** Verify first visit, skip, replay and return visits. Confirm autorun cannot skip essential guidance and that every spotlight points to a usable control.

### Phase 5 results

- The desktop tour stays on Welcome as the default clip loads. Visitors who start early can wait on the timeline step or go straight to setup. Skipping or finishing suppresses the introduction on return visits. The question mark replays the tour without restarting the simulation.
- The [desktop checks](../frontend/e2e/journeys/guided-exploration.spec.ts) measure each spotlight against its control and check that the control receives input. They follow Earth, switch to the Earth-centred view, compare positions and start a custom run. Cancelling setup returns to the last step. With Gas giants + moons, replay follows Jupiter and skips the unavailable frame switch.
- The Drift step leaves comparison optional. When enabled, it brings the snapshot difference into view. The backend supplies reference positions from the bundled JPL DE-440 data. The checks confirm that leaving Drift off keeps the preset tour offline.
- The [mobile check](../frontend/e2e/journeys/mobile-build-step-tap.spec.ts) opens and closes Earth’s details, verifies that the canvas can receive input during the gesture lesson and taps the highlighted Build button.

Local verification passed 480 frontend tests, the production build, lint, TypeScript and all 43 applicable browser journeys. The suite skipped 19 viewport combinations by design. Mobile verification used headless WebKit.

## Phase 6. Cross-feature regression and consistency

The combined review of phases 1–5 at `2bd61c1` found seven issues in existing features.

1. Clear stale distances and label placement when a replacement run omits the previous parent.
2. Keep exact Drift comparisons available at high speeds in either direction. At 16×, 15 of 25 sampled readouts were blank.
3. Keep the event picker usable during the timeline lesson and restore the lesson on dismissal.
4. Reconcile reverse playback at the start when the first live chunk arrives.
5. Keep the mobile Build spotlight and lesson aligned as the control dock moves.
6. Match inspector guidance and the tour to the available reference bodies and orbital measurements.
7. Count a solar closest approach and the corresponding perihelion once. The default clip had 30 duplicates and NEOs had 20.

**Acceptance.** Repeat the failing scenarios with browser or automated regression checks. Preserve fractional seeks, exact snapshot comparisons, offline preset playback and live buffering. Check desktop and mobile screenshots and record remaining limits.

### Phase 6 results

- The [replacement-run check](../frontend/e2e/journeys/cross-feature.spec.ts) switches from the default clip to Mars and Jupiter without the Sun. It delays the first live chunk and selects reverse. Both layouts clear old distances, pause at the first sample and explain why the orbit is unavailable. Replay gives the same guidance. [Readout tests](../frontend/src/app/utils/bodyReadout.test.ts) check that Earth-relative measurements still work when the Sun is absent.
- The [Drift checks](../frontend/src/app/store/middleware/groundTruthMiddleware.test.ts) advance through successive windows at 16× in either direction. Each request still covers at most 2,000 exact samples. In local Chromium, sampling Earth’s readout every 260 ms gave distances in 25 of 25 observations forward and 25 of 25 in reverse, compared with 10 of 25 in the original forward run. The samples include the stop at each end. A slow response can still leave a gap. The panel says “Waiting for reference…” until a matching sample arrives.
- The [desktop tour](../frontend/e2e/journeys/guided-exploration.spec.ts) yields to the event picker and resumes the same step after Escape or selection. On [mobile](../frontend/e2e/journeys/mobile-build-step-tap.spec.ts), the Build spotlight follows the expanding dock. The 640 × 360 check verifies the card stays in view and the highlighted button opens the builder.
- The [event scanner](../frontend/src/app/utils/notableEventStreamScanner.ts) reports each solar minimum once, including [across chunk boundaries](../frontend/src/app/utils/notableEventStreamScanner.test.ts). Rescanning all bundled clips found zero matching perihelion and closest-approach duplicates. Default fell from 272 to 242 events and NEOs from 120 to 100. Inner system has 10, Gas giants + moons has 400 and Full system has 112.

Local verification passed the production build, lint, TypeScript, 488 frontend tests and all 47 applicable Chromium and WebKit journeys with two workers. The suite skipped 21 viewport combinations by design. Screenshots confirmed that the picker is unobstructed, the mobile inspector clears the dock and the Build button stays highlighted in portrait and short landscape. Physical phone gestures and real cutout clearance remain unverified.

## Phase 7. Reference reliability and interaction edge cases

The review at `fabf82e` found six remaining issues.

1. Bound Drift requests to the bundled reference dates. A valid saved position must remain comparable even if the requested future window extends beyond January 2150. Explain when the selected moment itself is out of range.
2. Respect Retry-After, back off on temporary failures and stop automatically repeating permanent failures. A paused 16× run sent seven requests in four seconds after a 60-second rate limit.
3. Keep the position difference but omit the angle when either position is at the origin.
4. Keep mobile labels clear of the expanded controls and the floating Build button.
5. Preserve progress when a new preset removes the current tour lesson. Switching to Gas giants + moons during the frame lesson previously restarted Welcome.
6. Leave the center of the scene available for gestures during the mobile landscape lesson.

**Acceptance.** Check exact samples at both ends of the reference range, failure recovery, forward and reverse playback, and zero-length directions. Repeat the preset change and verify mobile control clearance and canvas hit testing in portrait and landscape.

### Phase 7 results

- The [reference checks](../frontend/e2e/journeys/reference-limits.spec.ts) start a live run on 1 December 2149. Drift retrieves 125 valid samples in one request. Seeking beyond the cutoff shows “Outside reference dates” and returning restores the comparison without another request. A separate geocentric run shows Earth’s distance with a dash for its undefined angle.
- The [request tests](../frontend/src/app/store/middleware/groundTruthMiddleware.test.ts) cover both date boundaries, a single remaining snapshot, network failures and server deadlines. The paused 16× rate-limit check in Chromium fell from seven requests in four seconds to one. A hidden `Retry-After` header also yielded one request with the one-minute fallback. Switching bodies or starting a new run preserves the deadline. Permanent failures stop automatic requests for the affected body.
- At 16× in local Chromium, Earth’s distance appeared in 25 of 25 observations in each direction on the default clip and 25 of 25 moving forward in a live run. These observations include the stops at the ends of the clip. Long reference windows can still take several seconds to load. A live run with weekly steps returned 656 exact samples spanning more than a century.
- The [interaction checks](../frontend/e2e/journeys/interaction-edges.spec.ts) switch to Gas giants + moons during the frame lesson and continue with Jupiter. They check labels against the expanded dock and Build button in portrait and landscape. During the gesture lesson, the center and upper third of the scene accept input at 568 × 320, 640 × 360 and 844 × 390.

Local verification passed the production build, lint, TypeScript, 497 frontend tests and all 52 applicable Chromium and WebKit journeys with two workers. The suite skipped 26 viewport combinations by design. Screenshots confirmed the restored comparison, resumed tour, mobile label clearance and landscape lesson placement. Physical phone gestures and cutout clearance remain unverified.

## Phase 8. Interface resilience and consistency

The combined review at `1036b81` found six issues in existing controls.

1. Keep the simulation usable when browser storage is unavailable or full. Skipping the mobile tour could trigger the error screen and a desktop frame change could fail.
2. Keep the expanded event log clear of Frame on short desktop screens. At 1280 × 600 the log intercepted the highlighted control.
3. Preserve the desktop camera choice through changes in viewport width. Crossing from 1280 to 1279 pixels and back saved Free over Top.
4. Keep the canvas accessible during the gesture lesson even when visitors use the expanded controls on a 568 × 320 phone.
5. Describe the 200-entry event history accurately, remove the inactive “view all” affordance and support keyboard activation of seekable rows.
6. Explain the J2000 day count. The default clip already reads T+8,921 days at the first snapshot.

**Acceptance.** Repeat the storage, resizing, tour and dock scenarios in the browser. Verify keyboard seeking, event history limits and the time explanation. Check desktop and mobile screenshots and rerun the frontend regression suite.

### Phase 8 results

- The [preference checks](../frontend/e2e/journeys/interface-resilience.spec.ts) simulate blocked reads and quota errors in Chromium and WebKit. Visitors can skip the introduction and change frames in both layouts. Desktop camera changes still work. When storage is unavailable, a later visit can start with default settings and show the tour again.
- Mobile uses free orbit while preserving the desktop camera setting. In a paused run, resizing from 1280 to 1279 pixels and back kept Top selected on desktop, including after a reload.
- The expanded log shares a column with Frame and moves beside it on short screens. The browser check clicks Frame during the lesson at 1280 × 600, 1280 × 540 and 1280 × 720, then clicks it again outside the tour.
- The [dense event check](../frontend/e2e/journeys/notable-events.spec.ts) verifies that Enter and Space seek to different retained events. The footer explains the shared 200-entry limit. The timeline explains that the day count is relative to January 1, 2000 and that a live run can drop older samples.
- The gesture card sits below the body rail. With controls expanded, the canvas receives input at screen center at 568 × 320, 640 × 360 and 320 × 568. The 640 × 360 check simulates 44-pixel side insets and a 21-pixel bottom inset.

Local verification passed the production build, lint, TypeScript, 499 frontend tests and all 60 applicable browser journeys with two workers. The suite skipped 30 viewport combinations by design. Chromium and WebKit screenshots confirmed the desktop log and tour placement, the day-count explanation and the compact mobile layouts. Physical phone gestures and cutout clearance remain unverified.

## Phase 9. Simulation integrity and configuration continuity

The review at `daa107c` reproduced five issues.

1. With just the Sun and Mercury starting on 5 June 2024, weekly RK4 put Mercury 111.76 AU from the Sun on 4 February 2032. Daily RK4 gave 0.41 AU. Include Sun-centered orbits in the step limit and preserve the existing hourly presets.
2. A live run followed by a preset and another live run left the original session allocated. Carry its ID through offline playback for the next live request.
3. Editing the epoch and restoring the default minute unnecessarily called the backend on both desktop and mobile. Match equivalent UTC values without accepting a different instant.
4. Switching layouts reset a 23-body configuration to 10 bodies in the builder. Escape retained uncommitted edits. Restore the last successful configuration when opening either builder.
5. A full history put 200 buttons in the tab order. Keep one tab stop for seekable rows and use arrow keys to move between them.

**Acceptance.** Compare Mercury with adaptive integration and check the original date. Verify session release, offline preset matching, cancellation and resizing in the browser. Check keyboard navigation and seeking through dense history. Rerun backend, frontend and browser checks.

### Phase 9 results

- The [step limit](../backend/src/main/java/personal/spacesim/simulation/Simulation.java) now applies to Sun-centered orbits too. The [Mercury regression](../backend/src/test/java/personal/spacesim/simulation/SimulationFactoryTest.java) checks that Mercury stays bound through the first chunk and compares its position near day 2,800 with daily adaptive integration. The hourly presets keep their existing steps.
- In the original two-body case, choosing Weeks with RK4 yielded an effective step of 37,291 seconds. At 00:00 UTC on 4 February 2032, cubic Hermite interpolation of the decoded live samples gave 0.411743 AU. Hourly RK4 and daily DP853 both gave 0.411749 AU. The weekly setting's position differed from DP853 by about 5,500 km. These are comparisons within the model. The smaller step reduces the simulated interval per chunk and does not prevent long-term drift or guarantee accuracy during later close encounters.
- The [configuration checks](../frontend/e2e/journeys/configuration-continuity.spec.ts) verify that restoring the preset date keeps Gas giants + moons offline in Chromium and WebKit. In Chromium, cancelling edits and switching from 1280 to 1279 pixels kept all 23 bodies on resubmission. A separate WebKit check restored a two-body run with a custom time, barycentric frame, DP853, daily steps and High quality after cancelling changes. Both builders use the same draft logic. Reset to defaults restores the entire draft, including playback quality.
- A live run followed by a preset and another live run now releases the original session on the second live launch. A request for the old chunk returned HTTP 410. The server still uses idle eviction if the visitor stays on the preset or closes the page.
- The [keyboard check](../frontend/e2e/journeys/notable-events.spec.ts) covers 200 seekable rows. Tab moves from the history to playback speed, Shift+Tab returns to the same row, Up and Down move one row, Home and End reach the limits, and Enter and Space seek.

Local verification passed backend compilation, 240 backend tests, the production frontend build, lint, TypeScript, 501 frontend tests and all 64 applicable Chromium and WebKit journeys. The preset generator and 32 viewport combinations were skipped by design. Screenshots confirmed the restored builder and the focused log row. Physical phone interaction remains unverified.

## Final verification

The combined branch at `2168d05` includes the dependency updates from `f1cc4f2`. Backend compilation, 240 backend tests, the frontend production build, lint, TypeScript, 501 frontend tests and all 64 applicable Chromium and WebKit journeys passed. The preset generator and 32 viewport combinations were skipped by design.

An Android emulator running Chrome with SwiftShader passed the tour, touch drag, Earth inspection, setup, portrait and landscape rotation, preset replay and a live High quality run with 5,001 snapshots. An earlier run using host graphics showed missing scene content and a Chrome GPU process crash. Physical phone testing remains deferred, including gesture feel and cutout clearance.

## Low-priority backlog

The final review at `93d9413` found five cases outside the usual preset flow. These are deferred. The last three were reproduced by delaying or altering local network responses.

| Finding | Reproduction and possible follow-up |
| --- | --- |
| Eccentric orbits | Starting Neptune and Nereid on 5 June 2024 with weekly RK4 put them 68.7 million km apart on 5 September 2051. Hourly RK4 and daily DP853 both gave about 1.71 million km. Prefer finer steps for this case. Consider estimating the step limit near closest approach. |
| Initial camera position | On mobile, Jupiter and Io, Saturn and Titan, or Neptune and Nereid can start outside the view. Selecting the planet brings the pair into view. Consider framing the selected system at launch. |
| Duplicate sessions on retry | A timeout after the server created a session led to a second session on retry. Both sessions returned a first chunk. Consider reusing one launch identifier across retries. |
| Edits lost during a slow launch | Close setup while a run starts, reopen it and edit the selection. The earlier response can close the new draft. Restrict completion callbacks to the opening that submitted the run. |
| Incomplete preset playback | A Gas giants + moons download ending after one complete chunk played 1,001 of 6,001 snapshots. A manifest alone left no playback buffer. Validate the complete clip before replacing the current run. |
