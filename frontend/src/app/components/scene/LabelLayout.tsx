"use client";

import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { Vector3, type Camera } from "three";
import type { CelestialBodyProperties } from "@/app/store/slices/SimulationSlice";
import {
  labelTransforms,
  placeLabels,
  type LabelBox,
  type SceneBounds,
} from "@/app/utils/labelLayout";

export class SceneLabel implements LabelBox {
  position = new Vector3();
  x = 0;
  y = 0;
  width = 0;
  height = 0;
  left = 0;
  top = 0;
  hovered = false;
  placement = -1;
  applied: number | null = null;
  node: HTMLDivElement | null = null;

  track(position: Vector3, hovered: boolean) {
    this.position.copy(position);
    this.hovered = hovered;
  }

  project(camera: Camera, width: number, height: number, projected: Vector3) {
    if (!this.node) return;
    projected.copy(this.position).project(camera);
    this.x =
      Math.abs(projected.z) > 1 ? -Infinity : ((1 + projected.x) * width) / 2;
    this.y = ((1 - projected.y) * height) / 2;
  }

  apply() {
    if (!this.node || this.applied === this.placement) return;
    this.applied = this.placement;
    this.node.style.visibility = this.placement < 0 ? "hidden" : "visible";
    if (this.placement >= 0)
      this.node.style.transform = labelTransforms[this.placement];
  }

  // Html mounts its own DOM tree. Observe the actual text block, including
  // changes from the distance row, hover statistics and font loading.
  attach = (node: HTMLDivElement | null) => {
    if (!node) return;
    this.node = node;
    // A reused node may still be visible from its previous layout.
    this.applied = null;
    const observer = new ResizeObserver(([entry]) => {
      this.width = Math.ceil(entry.contentRect.width);
      this.height = Math.ceil(entry.contentRect.height);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      this.node = null;
      this.width = this.height = 0;
    };
  };
}

function priority(name: string) {
  return name === "EARTH" ? 0 : name === "MOON" ? 1 : 2;
}

export function createLabels(bodies: CelestialBodyProperties[]) {
  const byName = new Map<string, SceneLabel>();
  for (const body of bodies) {
    if (body.name) byName.set(body.name.toUpperCase(), new SceneLabel());
  }
  const ordered = [...byName.keys()]
    .sort((a, b) => priority(a) - priority(b))
    .map((name) => byName.get(name)!);
  return { byName, ordered };
}

export function LabelLayout({
  labels,
  bounds,
  focused,
}: {
  labels: SceneLabel[];
  bounds: SceneBounds | null;
  focused: boolean;
}) {
  const projected = useRef(new Vector3());
  const desktopBounds = useRef({ left: 0, top: 120, right: 0, bottom: 0 });
  const cardBounds = useRef({ left: 0, right: 0, top: 144, bottom: 0 });
  const reticleBounds = useRef({ left: 0, top: 0, right: 0, bottom: 0 });
  // Run after the camera and body positions, before drei projects Html.
  useFrame(({ camera, size }) => {
    const desktop = desktopBounds.current;
    const reticle = reticleBounds.current;
    const card = cardBounds.current;
    card.left = size.width - 344;
    card.right = size.width;
    card.bottom = focused ? size.height - 120 : 202;
    desktop.right = size.width;
    desktop.bottom = size.height - 120;
    const visible = bounds ?? desktop;
    if (focused) {
      const cx = (visible.left + visible.right) / 2;
      const cy = (visible.top + visible.bottom) / 2;
      reticle.left = cx - (bounds ? 52 : 270);
      reticle.right = cx + 52;
      reticle.top = cy - 58;
      reticle.bottom = cy + 52;
    }
    camera.updateMatrixWorld();
    for (let i = 0; i < labels.length; i++) {
      labels[i].project(camera, size.width, size.height, projected.current);
    }
    placeLabels(
      labels,
      visible,
      focused ? reticle : null,
      bounds ? bounds.buildButton : card,
    );
    for (let i = 0; i < labels.length; i++) labels[i].apply();
  }, -0.1);
  return null;
}
