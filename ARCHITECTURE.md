# nbodysim architecture

> The product is **nbodysim** ([nbodysim.com](https://nbodysim.com)); the codebase and repository are named `spacesim`. Same project.

A solar-system n-body simulator with a Java/Spring Boot backend (Orekit, JPL ephemerides, Zstd compression) and a Next.js + React Three Fiber frontend, communicating over HTTP/2. This document covers what the system is, how it's shaped, the decisions behind that shape, and what's planned.

## Vision

End-to-end hosted simulation. A user picks bodies, frame, integrator, and time scale; the browser plays trajectories back smoothly with trails, scaled views, and per-body inspection. Canonical presets use precomputed clips, while custom simulations are computed server-side from JPL initial conditions and streamed to the frontend.

## Reading guide

- **Current production system** describes behavior implemented in the live application.
- **Measured evidence** records a scoped experiment or reproducible test result, not a general production latency guarantee.
- **Known model boundaries** explain where numerical integration, force-model assumptions, ephemeris inputs, and wire quantization limit interpretation.
- **Future direction** is confined to the planned-work and Beyond v1 sections. It is not presented as shipped behavior.

## Current production system

```
┌──────────────────┐                                  ┌─────────────────────┐
│  Next.js + R3F   │  ◄── zstd-compressed binary ─────┤  Spring Boot + Orekit│
│  Redux + thunk   │  ──► POST /chunk {sessionID} ───►│  REST controller     │
│  React Three     │                                  │  Sim session store   │
│  Fiber scene     │                                  │  Pluggable integrator│
└──────────────────┘                                  └─────────────────────┘
        │                                                       │
   Cloudflare Pages                                      Railway
```

**Backend.** Spring Boot 4 + Orekit 13. `POST /api/simulation/initialize` builds a session with bodies, frame, integrator, and start date; subsequent `POST /api/simulation/chunk` calls return zstd-compressed binary trajectories. After each chunk is served, the next block of up to 10,000 steps is speculatively pre-computed on a daemon executor so subsequent requests hit cache. Sessions are tracked by sessionID and evicted by a periodic idle-timeout sweeper.

**Frontend.** Next.js + React Three Fiber. Redux Toolkit holds a typed-array-backed chunk buffer (`Float64Array` positions, velocities, and timestamps) laid out in the same row-major shape as the wire format, giving O(1) lookup by timestep index. The decode worker transfers its typed-array buffers to the main thread without cloning; Redux then uses one `Float64Array.set()` bulk copy to append them to the long-lived buffer. An async thunk fetches the next chunk when the next chunk fits alongside the unplayed samples and the buffer dips below a speed-aware threshold (`max(1000, speedMultiplier × FPS × rolling-fetch-latency × 1.5)`), and `copyWithin`-shifts the oldest entries left when capacity is reached. Capacity is byte-budget-derived at session start (12 MiB mobile / 48 MiB desktop) so it scales inversely with body count. The render loop tape-plays the buffer at a target frame rate via R3F's `useFrame`; the scene supports Real and Stylized scale presets with per-parent moon-system scaling.

**Wire format (v4).** Custom little-endian binary layout. A one-time header carries body names + µ, DP853 telemetry, and the timestep count. Each snapshot carries its UTC display timestamp and continuous SI milliseconds from J2000. The continuous key preserves the instant across and inside leap seconds, and drives reference queries and Hermite intervals. Time quantization is at most half a millisecond. The two int64 values cost 16 bytes per snapshot before compression, independent of body count. Positions ride as a per-body `float64` reference (timestep 0) plus per-step `float32` deltas; the client reconstructs absolute positions by prefix sum, and accumulated drift stays sub-kilometre over a chunk in the measured scenarios. Velocities are `float32` temporal-deltas (row 0 absolute, the rest per-step deltas), reconstructed the same way with ~0.02 m/s error in the measured scenarios. Both `float32` planes (position deltas and velocities) are laid out structure-of-arrays *and* byte-plane shuffled: each value's 4 bytes are split into 4 contiguous runs, so zstd sees long stretches of stable high-order bytes and compresses them hard. The whole body is zstd-compressed (level 3) with a 4-byte little-endian uncompressed-size prefix. The Web Worker un-shuffles positions and velocities into `Float64Array` buffers, reads both timestamp planes into `Float64Array` buffers, and transfers the buffers to the main thread without cloning. Redux then bulk-copies them into its long-lived rolling buffer.

## Architecture decisions

The shape of the system reflects a handful of pivotal calls. Listed roughly in the order they were made.

### N-body integration via a global state vector

Trajectories are computed by an in-house pluggable integrator (Euler / RK4 / Dormand–Prince 853) operating on a flat 6N-dimensional state vector (`[r₀, v₀, r₁, v₁, …]`) with mutual gravitational accelerations summed across all body pairs each step. Earlier the codebase propagated each body independently using Orekit's per-body APIs; the rewrite introduced `GlobalState`, `NBodyDerivatives`, and a sealed `Integrator` interface. **Trade-off:** trajectories now come from our integrator's accuracy budget rather than JPL's; JPL ephemerides only seed t=0. This is intentional: the project's portfolio angle is "I built the integrator," not "I read JPL's tables." The reality-drift overlay makes this trade-off visible against a separate JPL reference track.

### Chunk delivery over HTTP/2, not WebSocket

Simulation results stream as zstd-compressed binary chunks via `POST /api/simulation/chunk`. The original implementation used WebSocket; this was migrated out together with reconnect and replay machinery. HTTP/2 fits the current protocol because each chunk is independently indexed and retryable, while the client needs no persistent connection. The current stateful POST response is not CDN-cacheable; stateless edge delivery remains future work. Session lifecycle uses a scheduled 15-minute idle-timeout sweep instead of disconnect cleanup.

### Sun-relative emission at the snapshot boundary

When the Sun is present, `Simulation.snapshotFromState` subtracts its position and velocity from every body before serialization. Otherwise the snapshots retain the integration frame. The client can center the view on Earth by subtracting Earth's position at render time (see `framePivot.ts`). This leaves the stored samples unchanged.

The desktop compass and mobile display control allow switching only when both bodies are present. A run with just one of the two uses that body as its center. A run with neither displays the integration frame. These fallbacks preserve the saved preference for the next run that can honor it.

### Imperative scene graph, no per-tick React rerenders

The 3D scene's R3F components (`Sphere`, `Trail`, `Reticle`, `GhostLabel`, `Camera`) update positions imperatively inside `useFrame` by reading from the chunk buffer at the current timestep via `useStore.getState()`; they never subscribe to per-frame state. Per-frame Redux subscriptions would force React to reconcile the entire scene on every animation tick, which dominated the cost in earlier profiles. Pattern documented in the project's hot-path engineering notes. Active body identity carries as a string (`activeBodyName`), not a buffer reference, so identity changes don't cascade.

**Label placement.** [GhostLabel](frontend/src/app/components/scene/GhostLabel.tsx) centers each label 34 CSS pixels above its body's projected center. The bottom edge stays fixed as hover details expand upward. Nearby names can overlap so that passing bodies never make text jump between sides. [LabelLayout](frontend/src/app/components/scene/LabelLayout.tsx) hides labels outside the usable scene or under the focus marker and controls. A resize observer caches text dimensions, so each frame takes one pass over the labels without measuring the DOM.

### System map

The [system map](frontend/src/app/components/chrome/SystemMap.tsx) projects the buffered positions from above. It uses the same display center and fractional playback index as the scene. The map keeps a fixed orientation when the camera rotates. To fit the inner and outer planets together, it maps a projected distance `r` to a fraction `log(1 + 100r / R) / log(101)` of the map radius, where `R` is the farthest projected distance at that instant. Coincident bodies stay at the center when `R` is zero. The rings are visual guides. Neither the rings nor the dot sizes represent physical measurements.

While open, the SVG samples playback ten times per second. It reads the current sample directly, reuses position vectors and skips unchanged samples. Picking uses the last drawn positions and offers a choice when several bodies share a target. The name picker also reaches every body by keyboard. Both paths use the existing camera tracking action. Resetting the camera releases tracking without changing the playhead, scale or display frame.

Each planet name stays centered 16 CSS pixels above its marker. Other bodies show their names below the marker on hover or selection, so a moon and its planet can share a location. Nearby names can overlap. Keeping the offset fixed prevents labels from jumping between positions or disappearing during playback. The [map viewport](frontend/src/app/utils/systemMap.ts) reserves space around the outer ring on resize. Each update applies the same translation to the marker and its label in a single pass over the bodies.

### Hot-path mutating-output pattern

Anything in the frontend render loop or backend integrator step uses pre-allocated buffers and mutating-output APIs (`scaleDistanceInto`, `subtractInto`, `derivativesInto`, `stepInto`, etc.) to avoid per-frame allocation. Documented in the project's hot-path engineering notes. The Trail.tsx perf bug (closures plus per-frame `Array.find()` summing to ~45 000 closure allocations per frame at trail length 5000) was the motivating incident.

### Typed-array buffer mirrors the wire format end-to-end

The chunk buffer is a flat `Float64Array` of position+velocity (`idx × bodyCount × 6` doubles per timestep, components `[px, py, pz, vx, vy, vz]`) paired with a `Float64Array` of millis-since-epoch timestamps. The wire encodes this compactly (delta-encoded, byte-shuffled, see "Wire format" above). The decode worker reconstructs typed arrays and transfers their buffers to the main thread without cloning; Redux then appends them with one `Float64Array.set()` bulk copy. Consumers (`Sphere`, `Trail`, `Reticle`, etc.) resolve `bodyName → index` once per session via a `Map` and read state at `(timestep, body)` via mutating accessors (`readBodyPositionInto`, `readBodyStateInto`) into pre-allocated scratch `THREE.Vector3` refs. The previous architecture was a date-keyed `Record<string, CelestialBody[]>`: every per-frame lookup paid `Object.keys()` (O(N) in buffer size) and every body access paid `.find()` (O(N) in body count), so buffer-size and consumer-count both fed the per-frame cost. The typed-array layout decouples them; per-frame cost is now O(1) regardless of buffer depth. **Trade-offs:** Immer doesn't draft typed arrays (so the slice keeps the same wrapper object reference across appends, and `appendChunk` mutates in place); selectors that need to fire on chunk-arrival depend on `totalTimesteps` rather than buffer-reference identity.

**Playback boundaries.** A preset pauses on the final sample. Replay returns to the first sample in memory. Reverse playback pauses at the earliest retained sample and offers forward playback at the same speed. For a live session the last available sample is temporary. The client shows Buffering until more data arrives and respects a manual pause throughout. If the session expires, the retained window remains available for seeking and replay.

### Speculative precompute + speed-aware prefetch

The backend starts computing the next chunk as soon as it serves the current one, caching the result in a per-session `CompletableFuture<byte[]>`. At 16× playback, the initial one-second latency estimate triggers prefetch with 1,440 samples remaining. The client also checks that the next transfer can fit without overwriting the playhead. On overflow, `copyWithin` shifts only the rows that must be retained. If a rewind during a fetch makes the append unsafe, the client discards the response and later requests the same index from the server cache.

**Live transfer size.** At launch the client reserves 48 bytes per body plus 20 bytes per sample for UTC, reference time and energy. It sends half the resulting capacity, capped at 10,001, as the optional `maxChunkSamples` field on `/initialize`. For 40 bodies, the 12 MiB buffer holds 6,486 samples and each transfer holds at most 3,243. This budget covers the rolling typed arrays only. Network, decode and rendering memory are separate.

The server fits the number of outer steps to that limit, reserving one slot for the initial state. The original 10,000-step grid still determines sample spacing. Fixed-step runs keep the same stride, and DP853 keeps the same interpolation interval across transfers. This trades more requests for continuous playback at the selected quality. Omitted limits retain the full chunk size. The binary format and offline clips are unchanged.

### Timeline events

The scanner works on incoming samples and carries pair trends across transfers. When a moon and its planet are both selected, solar extrema describe the planet. For bodies tracked this way, the scanner reports a minimum distance to the Sun once as perihelion and excludes the same pair from the closest-approach scan. Repeated approaches between the same two moons of one planet are spaced by 30 simulated days while their previous marker remains in the buffer. An increase from informational to warning severity is shown immediately. Other pairs keep their original prominence thresholds.

The scrubber reads a stable list of retained markers. A separate sorted queue holds events awaiting narration. Each append merges new detections with the unconsumed suffix and prunes evicted events, including late confirmations. An ordinary playback tick checks the next event in O(1). When playback crosses events, a binary search finds the last eligible one and a single Redux action adds at most 200 rows. Rewinding leaves previously narrated events consumed. See the [seek measurements](docs/simulation-quality-review.md#phase-2-results).

The event log retains the latest 200 entries across all filters. Rows with a retained target are buttons that support pointer and keyboard seeking. Older rows lose their seek action when their samples leave the buffer or a new run starts.

The scrubber groups events by available width. A dot seeks directly. A numbered marker opens the individual events in time order. Each choice retains its fractional index and uses the UTC date of the preceding or coincident saved snapshot, matching the playback clock. Mobile reserves a separate row of 44-pixel-wide targets above the seek track.

### Global simulation admission

A 50-slot reservation covers both pending initialization and live sessions. Failed initialization, explicit removal, and idle eviction return the reservation exactly once. First chunks and speculative next chunks share a compute budget of `max(2, availableProcessors / 2)`. A first-chunk request that cannot reserve compute capacity returns 503 without advancing its session; speculative work is skipped when capacity is occupied. No unbounded computation backlog is created. Reservations remain held until computation ends even if its result is cancelled. These are concurrency bounds, not a measured heap guarantee; deployment sizing still requires representative load tests.

### Buffer capacity is byte-budgeted, not step-counted

Two device-class tiers picked at session start: 12 MB (mobile / `deviceMemory ≤ 4` / viewport `< 768px`) and 48 MB (everything else). Capacity falls out as `floor(byteBudget / (bodyCount × 48 + 20))`, so a 3-body sim gets a much deeper buffer than a 12-body sim under the same budget. Decoupling the cap from a fixed timestep count means user-driven body-count changes don't accidentally exceed the memory budget; decoupling from device class means mobile won't try to allocate ~43 MB on a phone. Heuristic ceilings, not measured. The validation path, not yet run: profile baseline non-buffer heap on a mid-tier phone via Safari Web Inspector / Chrome remote devtools to learn the fixed footprint, raise the cap until iOS Safari reloads the tab to find the real ceiling, and add `performance.memory.usedJSHeapSize` telemetry (Chromium-only) to refine post-launch.

### Cubic Hermite interpolation + per-integrator emission

The user picks a "Playback quality" bucket in SimSetupDrawer (4 buckets, per-integrator landing default of Euler→High, RK4→Medium, DP853→Med-Low, auto-resets on integrator change). The defaults sit one bucket below the middle on purpose: client-side Hermite interpolation keeps positions sub-pixel even at coarse keyframe density, so the lower defaults cut chunk size ~34–47% with no visible difference, and users who want denser trails or finer residual resolution move the slider up. Wire format is a single `fidelityBucket` string on `/initialize`; backend resolves to per-integrator emission settings via the `FidelityBucket` enum (one source of truth, mirrored on both sides).

**Orbit resolution.** The selected time unit sets an upper bound on the outer step. At launch, each selected pair of a body and its parent (including the Sun) contributes a limit based on the circular period at its initial distance, `2π √(r³ / orbitalMu)`. The shortest limit wins, rounded down to whole seconds with a one-second floor. Fixed-step runs target 160 steps per orbit, leaving about eight snapshots at the coarsest setting. Adaptive runs target 32 outer steps per orbit because the integrator subdivides internally and the lowest quality still samples about 30% of those steps. The estimate is local to the starting state. It cannot guarantee accuracy during later close encounters, and forward Euler still accumulates drift.

The server reports `effectiveStepSeconds` in the launch metadata and preset manifest. Presets take 10,000 outer steps per chunk. Smaller live transfers preserve the same sample spacing and playback rate in samples per second. Faster orbits therefore shorten the simulated time covered. At the preset epoch, Inner system and Full system use 173 seconds per step, Gas giants + moons uses 515 seconds, and the default and NEOs retain 3,600 seconds. See the [quality review](docs/simulation-quality-review.md) for regression evidence.

**Fixed-step integrators (Euler, RK4)** thin the external-step grid by K: the backend emits every Kth integration step, with cross-chunk continuity preserved by a monotonic `globalStepCount` cursor inside `Simulation` so chunk N+1's first kept frame lands exactly K steps after chunk N's last. Bucket→K table: Med-Low/20, Medium/10, Med-High/5, High/2.

**DP853 (adaptive)** runs Mode C time-gap thinning instead. Emissions land at exact schedule timestamps (`simStart + k × gap` for k = 0..N-1) via Hipparchus's per-substep interpolator: the substep handler computes interpolated state at the precise target time rather than emitting at whichever substep first crosses the target. Produces uniformly-time-spaced samples by construction, which is load-bearing for any consumer that iterates the chunk buffer by integer index (Trail.tsx, etc.): those treat adjacent buffer entries as equally spaced in time, so non-uniform timestamps would render visible wobble between vertices. Cross-chunk continuity via a per-session `adaptiveEmitCount` cursor; bucket→N table: Med-Low/3000, Medium/5000, Med-High/7500, High/10000. The DP853 tier is heavier on opt-in (up to ~4.5 MB compressed at the highest bucket vs the ~3 MB default-tier ceiling). Discoverable accuracy for users who opt in; default flows land on the fixed-step integrators.

**Frontend** uses cubic Hermite interpolation between samples: analytic-tangent form using the integrator-emitted velocities (already on the wire), no estimation. The Hermite read path takes its intervals from the continuous timestamps in the v4 payload. Hermite at integer keyframe indices short-circuits to a direct typed-array read, so existing integer-index callers (Trail tail loop) keep the no-allocation fast path.

**Wire compactness.** The encoding history matters here. Absolute `float32` positions were the initial encoding experiment but caused visible orbit-plane jitter on outer planets at high fidelity (float32's ~540 km quantization at Neptune's 4.5×10¹² m radius dominated per-sample Z motion), so positions reverted to `float64`. v2 then clawed the size back without the jitter by shipping `float32` per-step deltas off a `float64` reference (timestep 0) and prefix-summing on the client; this keeps accumulated position reconstruction error sub-kilometre over a chunk in the measured scenarios. v3 added byte-plane shuffling to *both* `float32` planes (position deltas and velocities) so zstd compresses their stable high-order bytes, and moved velocities to temporal-deltas. The shuffle is 16–31% smaller losslessly at zstd-3, rising to ~48% once velocities are also temporal-delta encoded (which adds ~0.02 m/s of reconstruction error). Velocities stay quantization-safe in the measured scenarios: their downstream uses (Hermite tangent over one gap-interval; Keplerian v² → semi-major axis) damp precision loss far below visible. Combined with Mode C, DP853 default chunks dropped from ~16 MB compressed (the old "emit every accepted substep + throw at MAX_SNAPSHOTS_PER_CHUNK" model) to the low-MB range.

### Minor-body initial state via JPL Horizons HTTP (cached, serialized)

Bodies outside Orekit's bundled DE-440 (dwarf planets like Ceres, named near-Earth asteroids like Eros / Apophis / Bennu / Ryugu) source their initial state vectors from JPL Horizons at sim-submit time, keyed by SPK ID and the user's chosen epoch. The factory wraps the HTTP call in a process-local `ConcurrentHashMap` cache keyed by `(SPK_ID, epochMillisFromJ2000)`: state vectors at any (body, epoch) are deterministic from JPL's orbit fits, so once fetched they never need to re-query in the same process. All outbound HTTP serializes through a single global fair `Semaphore` to honor JPL's published "one API request at a time" rule, which the per-key cache locks don't enforce across distinct bodies. Horizons returns Sun-relative positions in ICRF orientation; the factory adds Orekit's Sun PV in the user's chosen frame so the resulting state is consistent with Orekit-sourced major-planet states whether the frame is Heliocentric, ICRF (SSB-centered), or GCRF. **Trade-offs:** adds a network dependency at sim-submit time (~500 ms per cold body, ≤9 minor bodies → ~4.5 s worst case for a fully-cold submission). Cache has an on-disk warm-load layer; on Railway it survives redeploys when mounted on a volume, otherwise the first sim after each deploy pays the full latency. JPL's query syntax has a quirk worth flagging: SPK IDs for IAU-numbered small bodies (range 2_000_001+) need the `COMMAND='DES=<spkId>;'` form because bare numeric values are interpreted as IAU asteroid numbers (max 887103); major-body codes 1..999 (future moons) use the bare form. Orekit doesn't natively read SPICE SPK kernels, so HTTP was the only path without reimplementing kernel readers.

Horizons vector requests explicitly use TDB, after converting the requested instant from its original time scale, and preserve fractional seconds. The first returned record must match the requested instant within 1 ms. Cache keys and fetch instants share a canonical nearest-millisecond epoch. The `tdb-v2` disk namespace and `horizons-prebaked-v2` classpath seeds exclude older entries fetched under ambiguous time scales; old files are preserved but ignored. Preset assets carry scientific data revision 2 in both their manifest and URL. See the [Horizons API time parameters](https://ssd-api.jpl.nasa.gov/doc/horizons.html).

### Massive / test-particle dispatch in NBodyDerivatives

The N-body force kernel partitions bodies into a `[massive | test]` prefix layout and bounds every body's force sum to the massive prefix. Massive bodies feel gravity from other massives; test particles feel gravity from the massive prefix but exert none. State buffer layout `[massive | test]` lets `NBodyDerivatives` take a single `massiveCount` and switch the inner-loop bound with one hoisted local read, with no per-pair branch in the hot path. Cost is `M·(M−1) + T·M` per integrator substep instead of `(M+T)·(M+T−1)` for a full N². At the current catalog scale this is modest, but the scaling matters once the catalog grows: a future asteroid-belt expansion at T=1000 test particles would cost ~9k ops/step instead of ~1.0M. Asteroid masses are 10⁻⁴ to 10⁻⁹ Earth, so their pull on planets is well below numerical noise, and the test-particle approximation is physically faithful at the current scale. **Trade-offs:** test particles exert no force on the system, so the `ΔE/E₀` energy readout has to be computed over the massive subsystem only; otherwise test-particle kinetic + potential terms would couple the integrator-quality metric to noise. Test particles also can't form bound pairs with each other (e.g. the Pluto-Charon barycenter dance needs both bodies massive). Newton's 3rd law is preserved on the massive subsystem; the asymmetric "massive feels test but test doesn't feel massive" variant would non-conserve momentum.

### Major moons: Horizons bare-NAIF routing, classification, per-parent scale

The catalog gained 21 named major moons (Mars: Phobos, Deimos; Jupiter's four Galileans; Saturn's seven biggest including Titan; all five Uranus majors; Triton + Nereid; Charon), taking it from 19 to 40 bodies. Three decisions shape how they work.

**Sourcing.** Moons live in a dedicated `MoonCatalog`, kept separate from the minor-body catalog because they query JPL Horizons differently: major-body NAIF codes in the 1..999 range (`501` Io, `606` Titan, `901` Charon) resolve with a bare `COMMAND='<id>'`, whereas IAU-numbered asteroids need the `COMMAND='DES=<id>;'` designation wrapper (a bare numeric there is read as an IAU asteroid number, max 887103, and fails out of range). `HorizonsClient` exposes two methods over a shared URL-build path (`fetchByMajorBodyId` for moons, `fetchByDesignation` for asteroids), and the body factory's dispatch order is MoonCatalog → MinorBodyCatalog → Orekit. Each moon carries a non-Sun `orbitingBody` (its parent planet) so the renderer can position it relative to the parent. Earth's Moon stays on the Orekit DE-440 path it always used and is deliberately not in MoonCatalog.

**Conserving system mass and motion.** Orekit's DE-440 outer-planet GM and position describe entire planetary systems. Before integration, each selected massive moon is split out: its GM is subtracted from the parent, and the residual parent's position and velocity are adjusted so the combined GM, barycenter, and momentum equal the original system record. This also handles partial moon selections. Omitted moons and selected test particles retain their physical mass in the collapsed parent; their motion is not resolved in that parent model. The residual is therefore an approximation to the physical planet center, especially for partially resolved systems. Rounded moon GM values and different ephemeris fits limit center accuracy. See [JPL system parameters](https://ssd.jpl.nasa.gov/astro_par.html).

**Classification.** Eight bodies are massive (feel and exert mutual gravity): Earth's Moon, the four Galileans (allowing mutual perturbations), Titan, Triton, and Charon. Charon is massive despite being ~10× lighter than Triton because it's ~12% of Pluto's mass, the largest moon-to-planet ratio in the solar system, and the Pluto-Charon barycenter only dances if both bodies are massive. The other 14 are test particles (their backreaction is omitted by the simplified model), sorted into the test suffix of the `[massive | test]` state layout by the same `SimulationFactory` partition that handles minor bodies.

**Relative orbits.** Both members of a massive pair accelerate toward one another. After splitting the parent, the server assigns each child an `orbitalMu` equal to the sum of both gravitational parameters, or just the parent's for a test particle. A missing parent yields zero. The orbit line, hover text and body panels all use this value. The force calculation and reference comparison retain the individual masses.

**Per-parent render scale.** Heliocentric log compression (the Stylized preset's `A=60`, `r_ref=1 AU`) crushes parent-relative moon distances to a tiny fraction of a world unit, so every moon would clamp to the min-separation floor and pile on top of its parent. The scale pipeline now consults a `MOON_LOG_SCALE` map keyed by parent planet; when a body's parent isn't the Sun, `worldDistanceFromParent` applies that parent's own log curve (`A=5`, `r_ref` = the parent's innermost-moon real distance) instead of the heliocentric one, so each planet system spreads into its own readable cluster rather than collapsing to a ring. The per-parent anchors (all `A=5`, `r_ref` = innermost-moon real distance in metres): Earth 3.84e8 (Moon), Mars 9.38e6 (Phobos), Jupiter 4.218e8 (Io), Saturn 1.855e8 (Mimas), Uranus 1.297e8 (Miranda), Neptune 3.5476e8 (Triton), Pluto 1.96e7 (Charon). The parent name is resolved once per scene component (memoized, with a cached body index) so the per-frame render path stays allocation-free.

### Reference overlay: matching times and planetary systems

The overlay compares the simulated path with Orekit's DE-440 reference for planets and Pluto. Numeric distance and angle use the **last saved snapshot** and a reference sample at its continuous millisecond time key. The scene is smoothed between snapshots, but those interpolated positions are never reported as new numeric measurements. The difference includes numerical integration, wire quantization, initial-state precision, and simplified physics; it is not a pure integrator error estimate. Energy conservation remains a separate diagnostic within the simulated model.

**Bounded exact sampling.** A sessionless POST to `/api/simulation/ground-truth` carries at most 2,000 continuous millisecond keys from J2000. Bounding the time window instead of coarsening the cadence avoids sparse Hermite interpolation appearing as thousands of kilometres of numerical error. The backend samples each instant directly, including irregular rounded adaptive-step timestamps and instants inside UTC leap seconds. The legacy cadence-based GET remains available. A static body allowlist prevents reference requests from causing Horizons network traffic.

The client keeps a bounded window behind and ahead of playback. At high speeds it reserves more samples in the direction of travel. Playback can request another window every three seconds through 4×, every 1.5 seconds at 8× and every 750 ms at 16×. The client clips requests to the bundled reference dates, retaining even a single valid snapshot. Coverage comes from the returned samples. Geometry stays inside that coverage. Numeric values require an exact match, and the angle requires two nonzero position vectors. Compared with the former 400-anchor window, responses can be about five times larger, in exchange for removing interpolation error from the readout.

Playback, seeks and new chunks share one retry timer. A temporary failure delays the next attempt by one second, doubling up to 30 seconds. A server's `Retry-After` deadline applies across body changes and new runs. When a 429 response has no readable deadline, the client waits one minute. Other client errors except timeouts suspend requests for that body until the user turns Drift back on or starts a new run. Superseded responses cannot replace current measurements.

**Like-for-like system comparison.** DE-440 records for Mars through Pluto describe planetary systems. When selected massive moons are resolved, the reference compares the simulated GM-weighted center of mass of the residual parent and those moons with the ephemeris system barycenter. Earth and its Moon already have separate records. The UI labels these system comparisons explicitly.

### Preset clips: canonical scenarios as static edge assets

Every canonical solar preset (the builders' untouched default plus the four catalog quick-selects) is precomputed once and committed as a static binary bundle (`clip-<presetId>-v4-science3.bin`) that Cloudflare Pages serves from the edge: the captured initialize response plus the first several wire-format chunks, played back through the same decode path as a live stream but with no session, so a preset run costs the backend nothing. Both builders intercept Run with an **exact** match (same epoch, frame, integrator, step, fidelity, and a set-equal body selection); anything else runs live, because a false positive would serve the wrong physics while a false negative only costs a live session. A single frontend registry drives the generator's preset table, the loader, and a staleness-guard test that fails CI whenever a committed asset no longer matches the registry, the shared preset constants, or the wire version.

Both builders start each edit from the last submitted configuration. They compare the epoch at UTC millisecond precision because a date picker can drop trailing zeros. Switching from a live run to a clip clears the active session and keeps its ID in memory solely for release on the next live launch. No cleanup request is needed during offline playback. If the visitor never starts another live run, the server reclaims the session after the idle timeout.

Two sizing rules keep clips inside the playback buffer's byte budget on low-memory clients: the 40-body full-catalog clip ships fewer chunks than the rest, and the generator asserts every clip decodes to at most 80% of the low-memory budget, with a runtime pre-fetch check falling back to the live path as the backstop. Mobile's scenario chips were removed in the same change: with every quick-select playing instantly from the edge, the builder is the single configuration surface on both platforms, and the mobile auto-run just plays the default clip.

Two consequences ride along. The DE-440 reference track for the drift overlay became sessionless (`body` + `frame` request params against a static allowlist, which also guarantees an arbitrary request can never trigger a JPL Horizons fetch), since clip playback has no session to derive them from. And the ~29 Horizons state vectors the catalog needs at the fixed default epoch are baked into the backend jar as classpath seeds, harvested from the clip generation run itself, so a fresh container serves any default-epoch scenario without touching JPL; the disk cache (wiped on redeploy without a volume) now only matters for non-default epochs.

### Gravity scenarios in the main simulator

The System picker in simulation setup switches between the solar catalog and five fixed starting configurations. A request with a `scenarioId` must include that system’s bodies in order and use the inertial `icrf` frame. `GravityScenario` converts normalized positions, velocities and masses to SI units and centers each system on its own center of mass. The epoch sets the start of the timeline. These bodies have no JPL identities or DE-440 reference tracks.

Figure eight and Three-body chaos use [published three-body initial conditions](https://www.aanda.org/articles/aa/pdf/2011/05/aa14949-10.pdf#page=21). Binary suns places a planet outside a close stellar pair. Trojan asteroids adds two massless tracers near the triangular Lagrange points. Hot Jupiter starts a gas giant at periapsis. Each system caps the chosen time step to resolve its fastest motion.

The default DP853 runs ship as one precomputed chunk each. Changing the epoch, integrator, time unit or fidelity starts a live simulation through the same endpoints as the solar system. Regenerate just these assets with `cd backend && ./mvnw test -Dtest=PresetClipAssetGeneratorTest -Dpresetclip.write=true -Dpresetclip.scenariosOnly=true`.

Both paths use the main scene, camera, timeline, map and inspector. Stylized mode scales distances linearly to preserve the shape of each trajectory and enlarges the bodies. Real mode keeps physical proportions. Orbit lines trace up to 4,096 samples from the playback buffer so that multistar encounters retain their actual paths.

### Optional mergers

**Merge on contact** starts a live run for any system. Leave it off to keep the point-mass model and the usual preset clips. The simulation checks physical radii independent of display scale. Smaller integration steps near contact limit how far bodies can move between checks. A close pass can therefore occur between saved frames without passing through the other body.

This is a perfectly inelastic approximation. The more massive body keeps its identity, the center of mass and velocity are mass-weighted, and the new sphere has the sum of the two volumes. The energy drift baseline resets after each impact because the merger changes mechanical energy. Test particles can be absorbed by a massive body but contribute no gravitational mass or impulse. The model omits fragmentation, spin and material effects.

The simulation keeps the initial slot order throughout a run. Absorbed slots stop exerting gravity and mirror their survivor in the snapshots. Transfers with contacts use version 5 of the binary format, which appends a little-endian count (uint16) and a record per merger to the version 4 planes. Each record carries the first post-contact sample in the transfer (uint32), survivor and absorbed slots (two uint16), and the resulting GM and radius (two float64). Ordinary chunks and existing assets retain version 4.

Playback indexes the changes by absolute sample number. Prefetch therefore cannot hide a body before its impact. The camera follows a selected body into its survivor, scrubbing backwards restores earlier bodies, and the final merger becomes the replay boundary when only one body remains.

## Resolved design decisions (UI redesign)

Decisions made during the Tailwind + Radix + shadcn migration that shape what's on screen now:

1. **Body selector composition.** Catalog expanded to 40: Sun + 8 planets + 22 moons (Earth's Moon + the 21 major moons, see the "Major moons" architecture decision and #17 below) + 5 dwarf planets / large main-belt asteroids (Pluto, Ceres, Vesta, Pallas, Hygiea) + 4 named near-Earth asteroids (Eros, Apophis, Bennu, Ryugu). The configure drawer groups bodies into three sections (Planets / Dwarf planets / Near-Earth asteroids), with moons nested under their parent body within each section. Default selection is Sun + 8 planets + Earth's Moon (10 bodies) so a first-run sim doesn't fan out a pile of Horizons fetches on submit; the other moons and all minor bodies are explicitly opt-in via the drawer. N-body framing remains a feature, not a footnote.
2. **Camera.** Desktop defaults to the top-down view and offers free orbit. The mobile renderer uses free orbit without changing the desktop preference. Camera, frame and tour preferences use browser storage when available. A failed read uses the default and a failed write leaves the current choice in effect. A perspective view offset centers the orbit target in the area between the body rail, playback controls and inspector. The same projection drives drawing, label placement and pointer picking.
3. **Scale terminology.** The two scale presets are labeled **Real** and **Stylized** (see decision 16); Stylized is backed by real logarithmic distance compression.
4. **Display frame switching happens in the renderer.** Switching between the Sun and Earth changes the pivot without a new request or buffer reset. The integration frame is chosen at launch.
5. **Step accept %.** Hide row entirely for fixed-step integrators (Euler, RK4); show only for DP853.
6. **REC indicator dropped.** Replaced with `BUFFER` + `CHUNK` status, which surfaces a real engineering detail rather than mimicking a video recorder.
7. **SimParams "Run" semantics.** Run always re-inits the session. A small set of fields may go live-editable later (Δt, frame, body toggles).
8. **Drift overlay.** The Drift toggle sits with the other view controls. The scene shows the reference path, and the selected body’s details show the comparison at the last saved snapshot.
9. **Dev surfaces.** DevMetrics + dev-camera tweaker keep their slot, mounted only under `?dev=1`.
10. **Mobile.** Below 1280 CSS pixels, a scrollable rail shows body names alongside their colors. The controls display the UTC day while seeking. On landscape screens up to 600 pixels tall the inspector moves to the right, and playback buttons sit beside the timeline. The collapsed dock uses 92 pixels in this layout and 156 pixels in portrait, plus the bottom safe area. When the controls expand, the client measures the new dock and Build button bounds so the scene labels stay clear of both.
11. **Toggleable body graphics.** UI chrome bodies use flat radial-gradient circles per the design's body color tokens. Scene 3D bodies ship realistic textures by default; a live-toggleable "stylized" variant renders flat-shaded matte spheres matching the chrome palette.
12. **Sim setup as primary entrypoint.** Promoted from a left-rail gear icon (modal) to a labeled CTA in the top bar paired with a clickable Configuration chip; both open the same drawer. Pulse-dot on the CTA hints "do this first" until the user has run their first sim (suppressed once `lastRequest` is set).
13. **No keyboard shortcut for opening the SimSetup drawer.** Spacebar is reserved for play/pause (universal media-app reflex). Drawer keeps Esc-to-close (Radix default). If a shortcut is added later, use `S` (not space, not ⌘K).
14. **Buffer readout.** The top strip counts saved samples ahead of the current playback position. It reaches zero on the last sample.
15. **System energy drift.** Each snapshot carries the signed change in total mechanical energy `(E − E₀) / |E₀|` as a float32. Only mutually gravitating bodies contribute. The desktop strip and body card show the signed ratio. Mobile displays the magnitude as a percentage and distinguishes zero from values below 0.0001%. Even a small drift can accompany a large position error, especially for a test particle. The separate Drift overlay compares positions against DE-440. Both layouts explain when the selected body lacks reference data and skip the request. DP853 chunks also carry chunk-aggregate `avgStepSeconds` and `acceptRate` in the header with the latter approximated as `acceptedSubsteps / (evaluations / 15)`. DP853 costs 12 tableau stages plus 3 dense-output stages per interpolated accepted step, and the count is pinned against the live Hipparchus build by a unit test, so the readout stays well under 1% error at chunk scale.
16. **Scale pipeline: Real / Stylized presets via explicit pipeline functions.** Replaced the legacy `positionScale` / `radiusScale` knobs (which had a 40× body-vs-distance distortion in the old "Semi-Realistic" preset and a per-body `×15` Moon hack) with a pipeline of three pure functions: `worldDistance(r, preset)` for radial distance, `worldRadius(R, preset)` for body size, `worldDistanceFromParent(...)` for child-of-parent minimum separation. Two presets. **Real**: linear divide by 1e8, giving physically accurate ratios, bodies are dots at default zoom, the truth reference. **Stylized**: `A · log10(1 + r / r_ref)` radial compression (`A=60`, `r_ref=1 AU`, putting Mercury at 8.8 wu, Neptune at 89.5 wu, full system in one viewport) plus power-law body radii `(R/1e8) ^ k` (`k=0.5`, sqrt-ish, so the Sun dominates, the Moon is visibly half the size of Earth, and every body stays clickable). The Moon `×15` patch generalised into a body-agnostic minimum-separation rule that fires for any body with `orbitingBody` set, computing the threshold from runtime data (parent + child world radii). Works automatically for any future small satellite without per-body hardcoding. Pipeline params live in `devSettingsStore` and are live-tunable via three sliders in the dev panel (`?dev=1`), namely `Log A`, `Log r_ref` (log-mapped slider), and `Body k`, so the values shipped as production defaults could be picked by direct visual comparison rather than from a spreadsheet.
17. **Moons nest under their parent body.** The 21 major moons share the existing `planet` BodyCategory rather than getting their own top-level section. In the configure drawer, every parent body that has moons renders a collapsible "Moons" group directly beneath it (Earth → Moon; Jupiter → the Galileans; Saturn → its seven; and so on), in whatever section the parent lives, so Charon nests under Pluto inside the Dwarf planets section. A section's master toggle and count span its top-level bodies plus the moons nested under them, which means a moon counts under its parent's section even when its own category differs (Charon is category `planet` but counts under Dwarf planets via Pluto). Default first-paint selection stays Sun + 8 planets + Earth's Moon; the other 20 moons are opt-in via their parent's group toggle, so a default Run doesn't fan out 20 Horizons fetches. Collapse is hand-rolled React state (the drawer already hand-rolls its own toggle switch) rather than adding a collapsible dependency.
18. **Cold-load scene reveal needs no separate Suspense fallback.** R3F's `<Canvas>` already wraps the scene in a single internal `<Suspense>`, so React withholds the whole scene until the last texture decodes and then commits it in one pass: bodies appear together, never piecemeal. The blurred-skybox LQIP backdrop on `Layout` covers the gap until that commit. A dedicated scene-level Suspense fallback was considered (to add a loading indicator on the static-clip cold path, where `FirstLoadSpinner` is gated to live sessions and never fires) and dropped as redundant, since the LQIP already is the load state. On caching: the body textures are ES-module imports, so Next content-hashes them into `_next/static/media/` with immutable names; the skybox is the one texture served by literal path, so its filename carries a version suffix (`skybox-full-vN.jpg`, bump on replacement) and `_headers` caches it immutably the same way the preset clips are, closing the last returning-visitor re-download.

## Status

Runs end-to-end on `master`: three integrators (Euler / RK4 / Dormand–Prince 853) are wired in; the frontend renders bodies with scaled distances and per-body textures; time controls, body selection, geocentric/heliocentric frame switching, and Keplerian-element readouts function. The headline demo layer, the reality-drift overlay (predicted vs DE-440 reference), has shipped. The project is deployed and live: a Railway backend and Cloudflare Pages frontend behind Cloudflare, at [nbodysim.com](https://nbodysim.com).

## Planned work

### Production hosting

- Sentry uptime monitoring: a dashboard check on the public URL. (A backend `/actuator/health` monitor is intentionally skipped: continuous polling would keep the sleeping Railway dyno awake and fight the spend cap; backend faults surface via Sentry error events instead.)

> Already in place: Railway backend (Dockerfile + `/actuator/health`), Cloudflare Pages frontend, Cloudflare proxy for DDoS protection and bot detection (defends against IP-rotation attacks that per-IP rate limiting alone can't stop), env-driven CORS allowlist, per-IP per-endpoint + global rate limiting (Bucket4j), a Cloudflare origin-lock filter, env-gated Sentry error tracking (backend + frontend), security headers + non-root container, the live demo link + hero GIF in this README, and GitHub Actions CI for both stacks.

### Frontend showcase

> Already in place: interesting-moment timeline markers (a client-side scanner reads the decoded chunk buffer and detects closest approaches plus perihelia and aphelia, surfaced as clickable markers on the desktop and mobile scrubbers and narrated into the event log as playback crosses them, with no backend or wire-format changes), reality-drift overlay (predicted vs DE-440 reference, with the visible-window reference model, see the architecture decision above), integrator residuals (`ΔE/E₀`) in the body card and top strip, log-compressed distance scaling (the Stylized preset, see decision 16), cubic Hermite client-side interpolation between keyframes using the integrator-emitted velocities (which replaced the originally-planned Catmull-Rom approach), orbital trails, planet rotation, decoupled render loop (R3F `useFrame` + refs), Sun unlit material, web-worker zstd decompression, custom binary wire format, fully imperative scene graph, frame switching (helio/geo) with honest geocentric trail reprojection, Keplerian elements display, hot-path allocation discipline.

### Quality plumbing

- Mobile responsive review: touch interactions for camera, sheet behaviour on narrow viewports.

> Already in place: OpenAPI generation with shared types between backend and frontend (a committed `openapi.json` feeds the frontend's TypeScript codegen, and a contract test fails CI on drift, which we'd already paid for once via Redux-key typos); ESLint + Prettier on CI; test-scope rule followed in both stacks (write tests where failures would be silent, where correctness contracts are non-obvious, or at two-sided boundaries; skip the rest); Vitest + JUnit running in both CIs; force model, all three integrators, and binary wire-format round-trip pinned by tests.

## Beyond v1: collaborative / classroom direction

Once the single-user portfolio piece is shipped, the most interesting direction is **multi-user shared sessions**: one user ("presenter" / "teacher") drives the simulation; others ("audience" / "students") follow in synced lockstep. The economic case is concrete: the same simulation viewed by N people should cost the backend ~1× bandwidth, not N×, because every viewer is watching identical bytes.

**Architectural shape:**

- **Future stateless simulation chunks over HTTP/2:** a content-addressed chunk could be served from a CDN edge so another viewer can reuse chunk N.
- **Sync events over WebSocket**: small JSON deltas (`{event:"scrub", index:4521}`, `{event:"pause"}`, `{event:"setActiveBody", name:"Earth"}`). Sub-kilobyte messages, broadcast from presenter to all subscribers.

This split lets each protocol do what it's actually good at: HTTP for bulk + caching, WebSocket for low-latency real-time fan-out. Mirrors how Figma, Google Docs, etc. are structured.

**Features that fall out of this:**

- Shared cursor / camera ghosts so viewers see where others are looking.
- Annotations pinned to (timestep, body): leave a note that other viewers see.
- Quizzes / interactive prompts pushed from teacher to students mid-session.
- Recording + replay of full sessions, including all sync events.
- Teacher dashboard showing student attention / interaction state.
- Streamed LLM narration ("explain what's happening at the current moment"), token-streamed over the same sync channel.

**Why not now:** needs identity (who's the teacher? who's a student?), permissions (can a student take the controls?), persistence (stored sessions, replays). It's a product layer on top of the simulation engine. The relevant *technical* prep work is making chunk delivery cacheable and stateless, which is the v1 protocol-migration step.

## Known tradeoffs

- **Backend is stateful.** Simulation sessions live in JVM memory. Single-instance deployment only; server restart resets all in-flight sessions. This is intentional. The project's portfolio angle is end-to-end systems plus frontend performance, not horizontal scaling. If multi-instance ever matters, the in-memory `ConcurrentHashMap` becomes a Redis-backed store.
- **Compute is server-side** in Java rather than browser-side WASM. This trades client autonomy for accuracy and access to Orekit's astrodynamics tooling (JPL ephemerides, real reference frames, validated integrators).
- **Wire format is custom binary** rather than a schema-driven protocol like MessagePack or protobuf. The shape is uniform numeric data (positions + velocities), so a flat little-endian layout compresses well under zstd and is trivial to write/parse on both ends. Schema-driven formats would add tooling overhead without measurable wins for this payload shape.
- **Horizons disk cache stays ephemeral on the deployed instance** (no persistent volume mounted). A persistent volume was considered and declined. Railway mounts volumes root-owned, but the container runs as a non-root user by deliberate hardening, so a writable volume would force either running the whole container as root (undoing that hardening) or an entrypoint privilege-drop shim, both for a marginal payoff: the backend jar seeds every catalog body at the default epoch, and App Sleeping resumes the same container (so the cache survives sleep, only a fresh image wipes it). The remaining cost is that the first non-default-epoch sim after a manual redeploy pays a one-time JPL refetch, a path that already retries. Not worth reintroducing root or entrypoint complexity for that.

### Examined, not problems

Two issues that look plausible on a code read but were checked during review and found not to bite, recorded so a later review does not rediscover them as new:

- **Idle eviction's `CompletableFuture.cancel(true)` does not interrupt a running precompute task.** True in the abstract (it cannot interrupt a `supplyAsync` supplier that is already executing), but the only place a session is cancelled is the idle sweep, which fires after 15 minutes of inactivity, so there is no live computation left to orphan. No production path cancels a session with work in flight.
- **Dev-mode Redux `immutableCheck` walking the multi-million-element chunk buffer on every dispatch.** The buffer's typed arrays do sit in Redux state with only `serializableCheck` disabled, but the check does not impose the claimed per-dispatch cost in practice (verified by reading the installed middleware and by direct measurement), and `immutableCheck` is development-only, stripped from production builds, regardless.

## Tech choices

| Layer | Choice | Why |
|---|---|---|
| Backend framework | Spring Boot 4.0 (Java 21 target, Temurin 25 runtime) | Current Spring baseline with focused MVC/RestClient modules; HTTP/2 supports independently retryable indexed chunk delivery |
| Astrodynamics | Orekit 13 | JPL ephemerides, ICRF/GCRF reference frames, validated propagators; avoids reinventing physics |
| Wire compression | Zstd | Good ratio on the binary trajectory format; small WASM decoder client-side |
| Frontend framework | Next.js (CSR) | Project is interactive; SSR not relevant here |
| 3D rendering | React Three Fiber | Three.js wrapped in React's declarative model |
| State | Redux Toolkit | Async thunks model the "fetch → worker decode → buffer → tick" pipeline cleanly |
| UI primitives | Tailwind v4 + Radix + shadcn | CSS-first design tokens, headless primitives, vendored components |

## License and attribution

Original project source is licensed under
[AGPL-3.0-only](LICENSE). Third-party asset, font, and astronomy-data terms are
recorded in the canonical [attribution file](ATTRIBUTIONS.md). Astrodynamics
uses [Orekit](https://www.orekit.org/) by CS GROUP / CNES.
