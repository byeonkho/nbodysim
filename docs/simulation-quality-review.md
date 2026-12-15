# Simulation quality review

Reviewed 15 December 2026 at `d4776d4`. The numbers below are a baseline for existing features. They come from local preset decoding, backend comparisons, headless Chromium and WebKit journeys, and isolated Redux timings. They are not production benchmarks. Keep the offline preset path, indexed chunk delivery, typed buffers and separate display frame.

| Phase | Priority | Scope | Status |
| --- | --- | --- | --- |
| 1 | Critical | Moon stability and orbital readouts | Verified locally |
| 2 | Critical | Event processing and playback continuity | Planned |
| 3 | High | Playback controls, frames and accuracy language | Planned |
| 4 | High | Scene and mobile legibility | Planned |
| 5 | Medium | Guided exploration | Planned |

Update the status and record verification evidence as each phase lands. Keep the baseline for comparison.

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

The shorter Phase 1 clips yield 8,455 events in Gas giants + moons and 2,565 in Full system. Keep the older workloads for performance comparisons. The event processing algorithm is unchanged.

- Batch narration, advance through sorted events without rescanning history each tick, and reduce repetitive moon events. Keep meaningful events discoverable and preserve rewind and eviction semantics.
- Fit live chunks and prefetch headroom to client capacity. With 40 bodies, hourly DP853 and High quality, a 12 MiB buffer held 6,553 of 10,000 samples. The requested 5 June 2024 start became 26 October. The next append skipped from July to December 2025.

**Acceptance.** Repeat the seek benchmark and record latency and notification counts. Check that log work stays bounded, events appear once, and low-memory playback starts at the chosen epoch and crosses successive chunks without a time jump.

## Phase 3. Playback controls, frames and accuracy language

- Show completion and offer Replay at a preset's end. Handle the reverse boundary and distinguish a temporary wait for live data. The default clip currently stops after about 100 seconds at 1× with Pause still visible.
- Disable unavailable display frames and select a valid fallback on resubmission. Switching from an Earth-centred view to Gas giants + moons currently leaves a geocentric label and empty Jupiter measurements.
- Label energy drift as a system measurement. Explain how the reference comparison differs and indicate unsupported bodies explicitly. Mobile currently calls a value below 0.0001% “Accuracy”.

**Acceptance.** Check boundaries, replay, buffering, resubmission and reference availability on supported viewports. Labels and measurements should describe the same state.

## Phase 4. Scene and mobile legibility

- Resolve overlapping labels, especially Earth and Moon. Give mobile users a way to identify similar-looking body buttons and see the date while scrubbing.
- Keep the selected body visible above the detail sheet. Reduce the space occupied by controls in landscape. Make dense event markers easier to distinguish and select.

**Acceptance.** Inspect default and full-system screenshots in portrait, landscape and desktop layouts. Verify selection, seeking, marker targeting and safe-area clearance on a touch device.

## Phase 5. Guided exploration

Desktop autorun can skip the introduction and setup. Guide visitors from exploring the solar system to selecting Earth, changing the display frame, comparing against reference positions and running their own configuration.

**Acceptance.** Verify first visit, skip, replay and return visits. Confirm autorun cannot skip essential guidance and that every spotlight points to a usable control.
