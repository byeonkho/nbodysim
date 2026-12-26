"use client";

import { modelBody } from "@/app/constants/GravityScenarios";
import { useMemo, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronDown, RotateCcw, X } from "lucide-react";
import { useDispatch, useSelector, useStore } from "react-redux";
import {
  BODY_COLOR,
  BODY_DISPLAY,
  toBodyKey,
} from "@/app/constants/BodyVisuals";
import { MOON_PARENT_OF, PLANET_KEYS } from "@/app/constants/BodyCatalog";
import type { RootState } from "@/app/store/Store";
import type { ChunkBuffer } from "@/app/store/chunkBuffer";
import {
  resetCamera,
  selectActiveBodyName,
  selectChunkBuffer,
  selectCelestialBodyPropertiesList,
  selectDisplayFrame,
  selectIsBodyActive,
  setActiveBody,
  type DisplayFrame,
} from "@/app/store/slices/SimulationSlice";
import {
  createMapProjection,
  MAP_RADIUS,
  mapViewport,
  nearbyBodies,
} from "@/app/utils/systemMap";

function nameOf(name: string) {
  const key = toBodyKey(name);
  return key ? BODY_DISPLAY[key] : name;
}

function colorOf(name: string) {
  const key = toBodyKey(name);
  return key ? BODY_COLOR[key] : modelBody(name)?.color ?? "#ddd";
}

export function SystemMap() {
  const buffer = useSelector(selectChunkBuffer);
  const frame = useSelector(selectDisplayFrame);
  const roster = useSelector(selectCelestialBodyPropertiesList);
  const names = useMemo(() => {
    if (!buffer || buffer.bodyCount === roster.length) return buffer?.bodyNames ?? [];
    const visible = new Set(roster.map(b => b.name?.toUpperCase()));
    return buffer.bodyNames.filter(name => visible.has(name.toUpperCase()));
  }, [buffer, roster]);
  if (!buffer?.totalTimesteps)
    return <p className="p-3 text-xs text-dim">Waiting for positions…</p>;

  return (
    <MapPanel
      key={frame + names.join(",")}
      names={names}
      frame={frame}
      buffer={buffer}
    />
  );
}

function MapPanel({
  names,
  buffer,
  frame,
}: {
  names: string[];
  buffer: ChunkBuffer;
  frame: DisplayFrame;
}) {
  const store = useStore<RootState>();
  const dispatch = useDispatch();
  const activeName = useSelector(selectActiveBodyName);
  const following = useSelector(selectIsBodyActive);
  const included = new Set(names.map((name) => name.trim().toUpperCase()));
  const active = following
    ? names.findIndex(
        (name) => name.toUpperCase() === activeName?.toUpperCase(),
      )
    : -1;
  const [hovered, setHovered] = useState(-1);
  const chart = useRef<SVGSVGElement>(null);
  const markers = useRef<SVGGElement>(null);
  const labels = useRef<SVGGElement>(null);
  const locator = useRef<SVGGElement>(null);
  const projection = useRef<ReturnType<typeof createMapProjection> | null>(
    null,
  );
  const [choices, setChoices] = useState<number[]>([]);
  const picker = useRef<HTMLSelectElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const center =
    frame === "geo"
      ? "Earth-centered"
      : frame === "helio"
        ? "Sun-centered"
        : "Original frame";
  const choosing = choices.length > 0;

  // Leave space at the edges once per resize. Playback only translates
  // each name by the exact same amount as its marker, even in a crowd.
  useLayoutEffect(() => {
    const svg = chart.current!;
    const container = svg.parentElement!;
    const resize = () => {
      const { viewBox, scale } = mapViewport(
        container.clientWidth,
        container.clientHeight,
      );
      svg.setAttribute("viewBox", viewBox);
      svg.style.setProperty("--map-text-scale", String(1 / scale));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Keep static SVG and keyboard controls out of playback reconciliation.
  // One projection per visible map at 10 Hz, no work while paused between seeks.
  useLayoutEffect(() => {
    const map = createMapProjection(buffer, names);
    projection.current = map;
    let lastIndex = -1;
    const draw = () => {
      if (!markers.current || !labels.current || document.hidden || choosing)
        return;
      const simulation = store.getState().simulation;
      const index = simulation.timeState.currentTimeStepIndex;
      if (buffer !== simulation.chunkBuffer || index === lastIndex) return;
      lastIndex = index;
      map.update(index, frame);
      const nodes = markers.current.children;
      for (let i = 0; i < map.points.length; i++) {
        const { x, y } = map.points[i];
        const position = `translate(${x} ${y})`;
        nodes[i].setAttribute("transform", position);
        labels.current.children[i].setAttribute("transform", position);
      }
      if (locator.current && active >= 0) {
        const { x, y } = map.points[active];
        locator.current.setAttribute("transform", `translate(${x} ${y})`);
      }
    };
    draw();
    const id = window.setInterval(draw, 100);
    return () => window.clearInterval(id);
  }, [store, buffer, frame, active, choosing, names]);

  useLayoutEffect(() => {
    if (choices.length) close.current?.focus({ preventScroll: true });
  }, [choices]);

  const dismiss = () => {
    setChoices([]);
    requestAnimationFrame(() => picker.current?.focus({ preventScroll: true }));
  };
  const follow = (index: number) => {
    if (choices.length) dismiss();
    dispatch(setActiveBody(nameOf(names[index])));
  };

  // Use the last painted coordinates, even if the playhead has since moved.
  // Convert the hit area to SVG units so a small phone still has large targets.
  const pick = (event: MouseEvent<SVGSVGElement>) => {
    const matrix = event.currentTarget.getScreenCTM();
    const map = projection.current;
    if (!matrix || !map) return;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
    const radius = window.matchMedia("(pointer: coarse)").matches ? 22 : 10;
    const hits = nearbyBodies(map.points, x, y, radius / matrix.a);
    if (hits.length === 1) follow(hits[0]);
    else if (hits.length > 1) setChoices(hits);
  };

  return (
    <section
      aria-label="System map"
      className="system-map relative flex min-h-0 flex-1 flex-col"
    >
      <div className="map-chart relative min-h-0 flex-1" inert={choosing}>
        <svg
          role="img"
          aria-label={`${center} map from above. Distances are compressed.`}
          ref={chart}
          className="h-full w-full touch-manipulation select-none"
          onClick={pick}
        >
          <circle r={MAP_RADIUS} fill="#080d1b" fillOpacity=".45" />
          <g stroke="#a4a8ff" fill="none" strokeOpacity=".18">
            <path d="M-100 0h200 M0 -100v200" strokeDasharray="2 4" />
            <circle r="33" />
            <circle r="66" />
            <circle r={MAP_RADIUS} strokeOpacity=".35" />
            {Array.from({ length: 48 }, (_, n) => (
              <path
                key={n}
                transform={`rotate(${n * 7.5})`}
                d={n % 4 === 0 ? "M0 -103v-6" : "M0 -103v-2"}
                strokeOpacity={n % 4 === 0 ? ".6" : ".25"}
              />
            ))}
          </g>
          <g ref={markers}>
            {names.map((name, i) => {
              const key = toBodyKey(name);
              const parent = key && MOON_PARENT_OF[key];
              const satellite = parent && included.has(parent);
              const r = satellite
                ? 2
                : key === "SUN"
                  ? 6
                  : key === "JUPITER" || key === "SATURN"
                    ? 5
                    : 4;
              return (
                <g
                  key={name}
                  data-map-body={name}
                  className="group cursor-pointer"
                  onPointerEnter={(event) => {
                    if (event.pointerType !== "touch") setHovered(i);
                  }}
                  onPointerLeave={() => setHovered(-1)}
                >
                  <circle r="10" fill="transparent" />
                  <circle r={r * 2.1} fill={colorOf(name)} fillOpacity=".14" />
                  <circle
                    r={r}
                    fill={colorOf(name)}
                    stroke="#fff"
                    strokeOpacity=".4"
                    className="group-hover:stroke-white group-hover:stroke-2"
                  />
                  {key === "SATURN" && (
                    <ellipse
                      rx="9"
                      ry="2"
                      transform="rotate(-30)"
                      stroke={colorOf(name)}
                      fill="none"
                    />
                  )}
                </g>
              );
            })}
          </g>
          {active >= 0 && (
            <g
              ref={locator}
              className="pointer-events-none"
              fill="none"
              stroke="#ebecff"
            >
              <circle r="4" fill={colorOf(names[active])} stroke="none" />
              <circle r="10" strokeWidth="1.5" />
              <path d="M-15 0h5 M10 0h5 M0 -15v5 M0 10v5" strokeWidth="1.5" />
            </g>
          )}
          <g
            ref={labels}
            className="pointer-events-none"
            fontSize="11"
            fontWeight="500"
            textAnchor="middle"
            stroke="#0c0f19"
            strokeWidth="0.28em"
            paintOrder="stroke"
          >
            {names.map((name, i) => {
              const key = toBodyKey(name);
              const planet = key ? key !== "SUN" && PLANET_KEYS.includes(key) : !!modelBody(name);
              const highlighted = i === active || i === hovered;
              return (
                <g key={name} data-map-label={name}>
                  {(planet || highlighted) && (
                    <text
                      dominantBaseline="central"
                      y={planet ? -16 : 16}
                      style={{ transform: "scale(var(--map-text-scale))" }}
                      fill={highlighted ? "#fff" : "#d8dbe9"}
                    >
                      {nameOf(name)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
        <span className="pointer-events-none absolute top-0 left-0 text-[10px] text-[#afb3c6]">
          {center}
        </span>
        <span className="pointer-events-none absolute right-0 bottom-0 text-[10px] text-[#afb3c6]">
          Not to scale
        </span>
      </div>
      <div
        inert={choosing}
        className="map-actions flex shrink-0 items-center justify-between gap-1 text-xs"
      >
        <label className="relative flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-white/5 px-2 text-hi hover:bg-white/10 focus-within:ring-1 focus-within:ring-accent">
          {active >= 0 && (
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ background: colorOf(names[active]) }}
            />
          )}
          <select
            ref={picker}
            className="h-9 min-w-0 flex-1 cursor-pointer appearance-none bg-transparent pr-4 outline-none scheme-dark max-xl:h-11"
            aria-label="Follow a body on the map"
            value={active}
            onChange={(e) => follow(Number(e.target.value))}
          >
            <option disabled value={-1}>
              Follow…
            </option>
            {names.map((name, i) => (
              <option key={name} value={i}>
                {nameOf(name)}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden
            size={13}
            className="pointer-events-none absolute right-2 text-accent"
          />
        </label>
        <button
          type="button"
          className="flex min-h-9 items-center gap-1 rounded-lg px-1.5 text-accent hover:bg-white/5 max-xl:min-h-11"
          onClick={() => dispatch(resetCamera())}
        >
          <RotateCcw aria-hidden size={13} /> Reset view
        </button>
      </div>
      {choosing && (
        <div
          className="absolute inset-0 flex flex-col rounded-lg bg-[#10121b] p-1"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              dismiss();
            }
          }}
        >
          <div className="flex shrink-0 items-center justify-between pl-2 text-xs text-text">
            Choose a body
            <button
              ref={close}
              type="button"
              aria-label="Back to map"
              onClick={dismiss}
              className="grid size-10 place-items-center"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
          <div className="overflow-y-auto overscroll-contain">
            {choices.map((i) => (
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-sm text-hi hover:bg-white/10"
                key={names[i]}
                onClick={() => follow(i)}
              >
                <span
                  className="size-2.5 rounded-full"
                  style={{ background: colorOf(names[i]) }}
                />
                {nameOf(names[i])}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
