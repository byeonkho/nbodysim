"use client";

import { useLoader } from "@react-three/fiber";
import { OptionalTextureLoader } from "./OptionalTextureLoader";
import {
  EquirectangularReflectionMapping,
  SRGBColorSpace,
} from "three";

// Deep-space skybox — equirectangular star map mounted directly on
// scene.background. Replaces drei <Stars/>: that produced visible
// twinkle on camera rotation because its size-attenuation formula
// (gl_PointSize = size * 30 / -mvPosition.z) collapses to sub-pixel
// values at our scene scale (radius 100k wu), and the GPU clamps to
// 1 px minimum — so every star rasterized at exactly 1 px and
// flickered between adjacent pixels as the projected center crossed
// pixel boundaries during orbit.
//
// The texture: NASA SVS Deep Star Maps 2020, built from Hipparcos-2,
// Tycho-2, and Gaia DR2. The 8K EXR was tone-mapped from linear to
// sRGB, downsampled to 4096×2048, and JPEG-encoded at quality 85.
// Gaia's noncommercial terms and the full credits are documented in
// the root ATTRIBUTIONS.md.
//
// Mapped via EquirectangularReflectionMapping (three.js's plate-carrée
// reader), tagged sRGB so the renderer linearises on sample then re-
// encodes on output. With Canvas tone-mapping disabled (flat prop on
// the parent), this preserves the source colors 1:1.

// Version suffix in the filename lets _headers cache this immutably the
// same way the preset clips are: bump to -v2 when the texture is replaced.
const SKYBOX_PATH = "/textures/skybox/skybox-full-v1.jpg";

const skyboxLoader = new OptionalTextureLoader((texture) => {
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
});

export function Skybox() {
  const texture = useLoader(skyboxLoader, SKYBOX_PATH);
  return texture ? <primitive attach="background" object={texture} /> : null;
}
