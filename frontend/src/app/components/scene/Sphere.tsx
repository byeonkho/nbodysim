import { modelBody } from "@/app/constants/GravityScenarios";
import { useFrame } from "@react-three/fiber";
import React, { useEffect, useMemo, useRef } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import { AppDispatch, RootState } from "@/app/store/Store";
import { bodyTextureLoader, useOptionalTexture } from "./OptionalTextureLoader";
import { BODY_COLOR, toBodyKey } from "@/app/constants/BodyVisuals";
import { RING_BODIES, HALO_BODIES } from "@/app/constants/BodyDecorations";
import { IRREGULAR_BODIES } from "@/app/constants/BodyShapes";
import { makeIrregularGeometry } from "@/app/utils/irregularGeometry";
import { PlanetRings } from "@/app/components/scene/PlanetRings";
import { AtmosphereHalo } from "@/app/components/scene/AtmosphereHalo";
import {
  CelestialBodyProperties,
  clearHoveredBody,
  selectCelestialBodyPropertiesList,
  setActiveBody,
  setHoveredBody,
  Vector3Simple,
} from "@/app/store/slices/SimulationSlice";
import type { ThreeEvent } from "@react-three/fiber";
import { readBodyPositionInto } from "@/app/store/chunkBuffer";
import { setBodyWorldPositionWithPreset } from "@/app/utils/coordinates";
import { writePivotInto } from "@/app/utils/framePivot";
import { worldRadius, worldDistanceFromParent } from "@/app/utils/scalePipeline";
import * as THREE from "three";

interface SphereProps {
  name: string;
  radius: number;
  textureUrl: string;
  rotationSpeed?: number;
  unlit?: boolean;
}

// Half-Lambert wrap shading: replaces `saturate(dot(N, L))` with
// `dot(N, L) * 0.5 + 0.5` in the standard physical fragment shader, so
// even surfaces facing away from the Sun get a fraction of irradiance.
// Defined at module scope so the function identity is stable across
// renders — otherwise R3F treats every render's new closure as a
// different material, forcing a recompile per frame.
const halfLambertOverride = (shader: { fragmentShader: string }) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "float dotNL = saturate( dot( geometryNormal, directLight.direction ) );",
    "float dotNL = dot( geometryNormal, directLight.direction ) * 0.5 + 0.5;",
  );
};

// Reuse the solar surface detail with the individual star's tint. Multiplying
// blue directly into the orange Sun texture would make a dim brown star.
const starSurface = (shader: { fragmentShader: string }) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    `#ifdef USE_MAP
       float brightness = texture2D(map, vMapUv).r;
       diffuseColor.rgb *= 0.3 + 0.85 * brightness;
       diffuseColor.rgb += vec3(0.12 * brightness * brightness);
     #endif`,
  );
};

// Subdivision for deformed bodies — enough vertices for the lumps to read.
// Round bodies keep the cheaper 32x32 sphere.
const IRREGULAR_SEGMENTS: [number, number] = [96, 64];

/**
 * Renders one celestial body. Position updates imperatively inside useFrame
 * by reading the live chunk buffer via store.getState() — never subscribes
 * per frame, so React reconciliation only fires on identity / scale changes
 * (texture, radius), not on every animation tick.
 *
 * When `unlit` is true (the Sun), a pointLight is rendered as a child mesh
 * so the light tracks the same imperative position update as the sphere.
 */
const Sphere: React.FC<SphereProps> = ({
  name,
  radius,
  textureUrl,
  rotationSpeed = 0.1,
  unlit = false,
}) => {
  const meshRef = useRef<THREE.Mesh>(null!);
  const posGroupRef = useRef<THREE.Group>(null!);
  const dispatch = useDispatch<AppDispatch>();
  const store = useStore<RootState>();
  const propsList = useSelector(selectCelestialBodyPropertiesList);

  const bodyKey = toBodyKey(name);
  const ring = bodyKey ? RING_BODIES[bodyKey] : undefined;
  const halo = bodyKey ? HALO_BODIES[bodyKey] : undefined;
  const tiltRad = ring?.tiltRad ?? 0;
  const shape = bodyKey ? IRREGULAR_BODIES[bodyKey] : undefined;

  // Deformed geometry for small rocky bodies; null for round bodies (which use
  // the declarative <sphereGeometry>). One-time build per (radius, shape) — the
  // only re-build trigger is a scale-preset change (rare), so this is not
  // per-frame work. Dispose the old geometry when it is replaced or unmounted.
  const irregularGeometry = useMemo(
    () => (shape ? makeIrregularGeometry(radius, IRREGULAR_SEGMENTS, shape) : null),
    [radius, shape],
  );
  useEffect(() => {
    return () => {
      irregularGeometry?.dispose();
    };
  }, [irregularGeometry]);

  const { orbitingBodyNameUpper, ownRadiusM } = useMemo(() => {
    const nameUpper = name.toUpperCase();
    const bodyProps: CelestialBodyProperties | undefined = propsList?.find(
      (bp: CelestialBodyProperties) => bp.name?.toUpperCase() === nameUpper,
    );
    return {
      orbitingBodyNameUpper: bodyProps?.orbitingBody?.toUpperCase(),
      ownRadiusM: bodyProps?.radius ?? 0,
    };
  }, [name, propsList]);

  const parentRadiusM = useMemo(() => {
    if (!orbitingBodyNameUpper) return 0;
    const parent = propsList?.find(
      (bp: CelestialBodyProperties) =>
        bp.name?.toUpperCase() === orbitingBodyNameUpper,
    );
    return parent?.radius ?? 0;
  }, [orbitingBodyNameUpper, propsList]);

  const texture = useOptionalTexture(bodyTextureLoader, textureUrl);
  const model = modelBody(name);
  const surfaceColor = model && (model.star || !texture)
    ? model.color
    : !texture && bodyKey ? BODY_COLOR[bodyKey] : "white";
  // Three compiles a different shader when a material gains its first map.
  const materialKey = texture ? "textured" : "solid";

  // Scratch Vector3s for per-frame reads — never reallocated. Body-index
  // refs are lazily resolved on the first valid buffer (backend guarantees
  // stable body order within a session).
  const posScratchVec = useRef(new THREE.Vector3());
  const orbitingScratchVec = useRef(new THREE.Vector3());
  const pivotScratch = useRef<Vector3Simple>({ x: 0, y: 0, z: 0 });
  const posSimple = useRef<Vector3Simple>({ x: 0, y: 0, z: 0 });
  const orbitingSimple = useRef<Vector3Simple>({ x: 0, y: 0, z: 0 });
  const parentWorldScratch = useRef(new THREE.Vector3());
  const childDeltaScratch = useRef<Vector3Simple>({ x: 0, y: 0, z: 0 });
  const bodyIdxRef = useRef<number>(-1);
  const orbitingIdxRef = useRef<number>(-1);
  // Buffer the cached indices were resolved against. A new simulation creates a
  // fresh ChunkBuffer with a body order that depends on the selected set, so a
  // reused Sphere (same name, no remount) must re-resolve its slot or it reads
  // the wrong body's position. Keyed on buffer identity, not bodyName, because
  // the name never changes for a reused component. Mirrors Camera.tsx.
  const resolvedBufferRef = useRef<object | null>(null);

  useFrame((_, delta) => {
    const state = store.getState();
    const buffer = state.simulation.chunkBuffer;
    const idx = state.simulation.timeState.currentTimeStepIndex;
    const simulationScale = state.simulation.simulationParameters.simulationScale;
    const displayFrame = state.simulation.simulationParameters.displayFrame;

    if (buffer && idx < buffer.totalTimesteps) {
      // Invalidate cached indices when the buffer changes (new simulation).
      if (resolvedBufferRef.current !== buffer) {
        bodyIdxRef.current = -1;
        orbitingIdxRef.current = -1;
        resolvedBufferRef.current = buffer;
      }
      // Lazy-resolve cached body indices. Match case-insensitively because
      // bodyProps name casing can differ from what the backend ships in the
      // chunk header (which feeds bodyNameToIndex).
      if (bodyIdxRef.current === -1) {
        const targetUpper = name.toUpperCase();
        for (const [bn, i] of buffer.bodyNameToIndex.entries()) {
          if (bn.toUpperCase() === targetUpper) {
            bodyIdxRef.current = i;
            break;
          }
        }
        if (orbitingBodyNameUpper && orbitingIdxRef.current === -1) {
          for (const [bn, i] of buffer.bodyNameToIndex.entries()) {
            if (bn.toUpperCase() === orbitingBodyNameUpper) {
              orbitingIdxRef.current = i;
              break;
            }
          }
        }
      }

      const bodyIdx = bodyIdxRef.current;
      if (bodyIdx >= 0) {
        readBodyPositionInto(posScratchVec.current, buffer, idx, bodyIdx);
        posSimple.current.x = posScratchVec.current.x;
        posSimple.current.y = posScratchVec.current.y;
        posSimple.current.z = posScratchVec.current.z;

        // Display-frame pivot. Helio writes zero, so no branch needed.
        writePivotInto(pivotScratch.current, buffer, idx, displayFrame);
        posSimple.current.x -= pivotScratch.current.x;
        posSimple.current.y -= pivotScratch.current.y;
        posSimple.current.z -= pivotScratch.current.z;

        if (orbitingBodyNameUpper && orbitingIdxRef.current >= 0) {
          // Body has a parent — apply the body-agnostic minimum-separation
          // rule. Generalizes the Moon ×15 hack to work for any future
          // small satellite (Phobos/Deimos, Europa, Titan, etc.) without
          // per-body hardcoding.
          readBodyPositionInto(
            orbitingScratchVec.current,
            buffer,
            idx,
            orbitingIdxRef.current,
          );
          orbitingSimple.current.x =
            orbitingScratchVec.current.x - pivotScratch.current.x;
          orbitingSimple.current.y =
            orbitingScratchVec.current.y - pivotScratch.current.y;
          orbitingSimple.current.z =
            orbitingScratchVec.current.z - pivotScratch.current.z;

          // Parent's world-unit position via the pipeline.
          setBodyWorldPositionWithPreset(
            parentWorldScratch.current,
            orbitingSimple.current,
            simulationScale.preset,
          );

          // Child world-relative-to-parent delta with min-separation rule.
          // Child + parent world radii derived from real metres via worldRadius.
          worldDistanceFromParent(
            posSimple.current,
            orbitingSimple.current,
            worldRadius(parentRadiusM, simulationScale.preset),
            worldRadius(ownRadiusM, simulationScale.preset),
            simulationScale.preset,
            childDeltaScratch.current,
            orbitingBodyNameUpper,
          );

          // worldDistanceFromParent returns the delta in input ICRF axes —
          // Y/Z swap NOT applied. The parent world position above came through
          // setBodyWorldPositionWithPreset which DID apply the swap. Apply the
          // swap to the delta (delta.y → world Z, delta.z → world Y) before
          // summing so both terms are in three.js world space.
          posGroupRef.current.position.set(
            parentWorldScratch.current.x + childDeltaScratch.current.x,
            parentWorldScratch.current.y + childDeltaScratch.current.z,
            parentWorldScratch.current.z + childDeltaScratch.current.y,
          );
        } else {
          // No parent — straight pipeline transform. setBodyWorldPositionWithPreset
          // applies the Y/Z swap internally.
          setBodyWorldPositionWithPreset(
            posGroupRef.current.position,
            posSimple.current,
            simulationScale.preset,
          );
        }
      }
    }

    meshRef.current.rotation.y += rotationSpeed * delta;
  });

  const handleClick = () => {
    dispatch(setActiveBody(name));
  };

  // Hover → drives the expanded ghost label. stopPropagation so only the
  // front-most body under the cursor counts; clearHoveredBody is name-guarded
  // in the reducer so an A→B slide doesn't wipe B's freshly-set hover.
  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    dispatch(setHoveredBody(name));
  };
  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    dispatch(clearHoveredBody(name));
  };

  return (
    <group ref={posGroupRef}>
      <group rotation={[tiltRad, 0, 0]}>
        <mesh
          ref={meshRef}
          onClick={handleClick}
          onPointerOver={handlePointerOver}
          onPointerOut={handlePointerOut}
          geometry={irregularGeometry ?? undefined}
        >
          {!irregularGeometry && <sphereGeometry args={[radius, 32, 32]} />}
          {unlit ? (
            <meshBasicMaterial
              key={materialKey}
              map={texture}
              color={surfaceColor}
              {...(model?.star ? { onBeforeCompile: starSurface } : {})}
            />
          ) : (
            <meshStandardMaterial
              key={materialKey}
              map={texture} color={surfaceColor}
              emissive={model?.color ?? "#000000"}
              emissiveIntensity={model ? 0.36 : 0}
              onBeforeCompile={halfLambertOverride}
            />
          )}
        </mesh>
        {ring && <PlanetRings planetRadius={radius} config={ring} />}
        {halo && <AtmosphereHalo planetRadius={radius} config={halo} />}
      </group>
      {/* decay=0 → no distance falloff, so every body gets equal direct
          light from the Sun regardless of scene-space distance. Real
          inverse-square would make outer planets pitch black or inner
          ones blown out at our scales; standard artistic license for
          solar-system viz. Light is a child of posGroup at local origin
          so it inherits the group's world position with no per-frame write. */}
      {unlit && (
        <pointLight color={0xffffff} intensity={1.5} decay={0} />
      )}
    </group>
  );
};

export default Sphere;
