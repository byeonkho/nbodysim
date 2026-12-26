# nbodysim

> Real-time N-body simulation of the solar system, computed from real astronomy data and played back in 3D in your browser.

**Live demo: [nbodysim.com](https://nbodysim.com)**

[![nbodysim: the solar system simulated in 3D, with orbital paths and trails computed from real astronomy data](assets/hero.gif)](https://nbodysim.com)

Pick the bodies, a reference frame, an integrator, and a time step. Canonical presets start instantly from precomputed clips; custom scenarios are integrated by the backend from JPL initial conditions. The frontend tape-plays both paths in 3D at adjustable speed. Trajectories use the same zstd-compressed binary format and Web Worker decode path, so you can scrub, pause, and rewind without the simulation needing to keep up with the camera.

## What's interesting here

- **A hand-written N-body integrator, not a black box.** Every body pulls on every other one, and the code that advances them through time is written from scratch rather than handed to a physics library. Under the hood that is a single 6N-dimensional state vector, stepped by Euler, RK4, or adaptive Dormand–Prince 853. A live `ΔE/E₀` energy readout makes the accuracy gap visible: it ticks past `1e-2` on Euler at a daily step, then sits at machine precision on DP853.
- **A custom binary wire format.** Trajectories are a firehose of numbers, so they ship in a compact binary layout tuned to compress, not as bulky JSON. Positions travel as float32 per-step deltas off a float64 reference, byte-plane-shuffled so zstd squeezes the stable high-order bytes hard, and rebuilt by prefix-sum on the client. The Web Worker transfers decoded typed arrays to the main thread without cloning; Redux then bulk-copies them into its long-lived rolling buffer.
- **A reality-drift overlay.** The integrator's predicted position is drawn next to the reference position from JPL's DE-440 ephemeris at the same date, with an "off by" readout. Euler visibly diverges; RK4 stays close. It turns one part of the accuracy trade-off into something you can see.

## Run locally

You'll need:

- **Java 21** ([Temurin](https://adoptium.net/) recommended)
- **Node.js 22+** and npm

### Backend

```bash
cd backend && ./mvnw spring-boot:run
```

> First time only, if you get "permission denied": `chmod +x backend/mvnw` (from the repo root), then retry.

Serves on `http://localhost:8080`:

- `POST /api/simulation/initialize`: build a session, returns a sessionID
- `POST /api/simulation/chunk`: body `{sessionID}`, returns the next computed chunk as a zstd-compressed binary stream

### Frontend

In a second terminal:

```bash
cd frontend
npm install   # first run only
npm run dev
```

Open the local URL the dev server prints. The frontend defaults to a backend at `http://localhost:8080`; override with `NEXT_PUBLIC_BACKEND_URL` (origin only, e.g. `https://api.nbodysim.com`).

### Using it

1. Click **Sim setup** in the top bar (or the Configuration chip beside it) to open the setup drawer.
2. Pick celestial bodies from the catalog (Sun, 8 planets, 22 moons, and named dwarf planets and near-Earth asteroids), a date, an integrator (Euler / RK4 / Dormand–Prince 853), and a time-step unit.
3. Hit **Run simulation**. The 3D scene populates.
4. Use the bottom controls to play/pause and adjust speed (negative speeds rewind).
5. Click any body to track it with the camera. Click the background to release.
6. The bottom view-toggles: grid, trails, orbits, the scale preset (**Real** ↔ **Stylized**), per-body labels, and the reality-drift overlay.
7. Open **Map** below the frame compass on desktop. On mobile, look for **Map** in the playback bar or the selected body's details. The map compresses distances to keep the whole system visible as you zoom in. Pick a dot or choose a name to follow another body. **Reset view** restores the starting camera and keeps your place in time.

## How it works

```
┌──────────────────┐                                  ┌──────────────────────┐
│  Next.js + R3F   │  ◄── zstd-compressed binary ─────┤  Spring Boot + Orekit │
│  Redux + thunk   │  ──► POST /chunk {sessionID} ───►│  Chunk endpoint       │
│  3D scene        │                                  │  Sim session store    │
│                  │                                  │  N-body integrator    │
└──────────────────┘                                  └──────────────────────┘
```

- **Initial conditions** are sampled from JPL ephemerides via Orekit. Bodies outside Orekit's bundled data (dwarf planets, named asteroids, and the major moons) are sourced from JPL Horizons at submit time and cached.
- **N-body integration** advances all bodies together as a single 6N-dimensional state vector. Pluggable integrators (Euler, RK4, adaptive Dormand–Prince) trade accuracy for cost.
- **Wire format** is a custom little-endian binary layout: body names + µ in a one-time header, a single `(startMillis, gapMillis)` timestamp pair (emissions are uniformly spaced), a per-body float64 position reference, then per-step float32 position and velocity deltas. Both float32 planes are byte-plane-shuffled so zstd compresses their stable high-order bytes; the whole body is zstd-compressed. The client un-shuffles and prefix-sums the values in a Web Worker, transfers the decoded buffers without cloning, and bulk-copies them into the rolling playback buffer.
- **Transport** is plain HTTP/2: `POST /api/simulation/chunk` per live chunk. No persistent connection; stateful chunks are independently indexed and retryable. They are not currently CDN-cached.
- **Frontend** buffers chunks in flat typed arrays and tape-plays them via R3F's `useFrame`, interpolating between keyframes with cubic Hermite splines using the integrator-emitted velocities. When the buffer dips below a speed-aware threshold the next chunk is prefetched; old chunks are evicted at a byte-budgeted cap.
- **Two scale presets.** **Real** uses physical positions and radii (planets are tiny dots at solar-system distance, the honest reference); **Stylized** compresses radial distance with a log curve and enlarges bodies with a power law so the whole system fits one view, with a minimum-separation rule that keeps any moon visible next to its parent.

For a deeper architectural discussion, planned work, and known tradeoffs, see **[ARCHITECTURE.md](ARCHITECTURE.md)**.

## Tech stack

| Layer | Choice |
|---|---|
| Backend | Spring Boot 4.0, Java 21 |
| Astrodynamics | [Orekit](https://www.orekit.org/) 13 + [Hipparchus](https://hipparchus.org/) (JPL ephemerides, ICRF/GCRF reference frames) |
| Wire format | Custom binary over HTTP/2, zstd-compressed |
| Frontend | Next.js 16, React 19, [React Three Fiber](https://docs.pmnd.rs/react-three-fiber), Redux Toolkit, Tailwind v4, Radix |
| Hosting | Railway (backend) + Cloudflare Pages (frontend), behind Cloudflare |

## Status

Live and deployed at [nbodysim.com](https://nbodysim.com). The simulation runs end-to-end: three integrators, real JPL initial conditions, orbital trails, geocentric/heliocentric frame switching, Keplerian-element readouts, and the integrator-residual and reality-drift overlays. Planned work, known tradeoffs, and tech-choice rationale are tracked in [ARCHITECTURE.md](ARCHITECTURE.md).

## License and attribution

Unless a file or notice says otherwise, original source code authored for
nbodysim is licensed under the
[GNU Affero General Public License v3.0 only](LICENSE). The AGPL permits reuse,
including commercial reuse, but distribution and modified network deployments
must offer the corresponding source under the same license. The license text,
not this summary, controls.

Third-party textures, imagery, fonts, astronomy data, and dependencies are not
relicensed under the AGPL. Their sources, credits, changes, and terms are listed
in [ATTRIBUTIONS.md](ATTRIBUTIONS.md). The bundled skybox and several minor-body
textures are restricted to noncommercial use, so commercial redistributors must
replace them or obtain separate permission. Astrodynamics uses
[Orekit](https://www.orekit.org/) by CS GROUP / CNES, built on
[Hipparchus](https://hipparchus.org/).
