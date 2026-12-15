"use client";

import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { Vector3, type Camera } from "three";
import type { CelestialBodyProperties } from "@/app/store/slices/SimulationSlice";
import { labelFits, type SceneBounds } from "@/app/utils/labelLayout";

export class SceneLabel {
  position = new Vector3();
  width = 0;
  height = 0;
  visible: boolean | null = null;
  node: HTMLDivElement | null = null;

  update(
    camera: Camera,
    width: number,
    height: number,
    projected: Vector3,
    bounds: SceneBounds,
    focus: SceneBounds | null,
    obstacle?: SceneBounds,
  ) {
    if (!this.node) return;
    projected.copy(this.position).project(camera);
    const visible =
      Math.abs(projected.z) <= 1 &&
      labelFits(
        ((1 + projected.x) * width) / 2,
        ((1 - projected.y) * height) / 2,
        this.width,
        this.height,
        bounds,
        focus,
        obstacle,
      );
    if (this.visible === visible) return;
    this.visible = visible;
    this.node.style.visibility = visible ? "visible" : "hidden";
  }

  // Html mounts its own DOM tree. Observe the actual text block, including
  // changes from the distance row, hover statistics and font loading.
  attach = (node: HTMLDivElement | null) => {
    if (!node) return;
    this.node = node;
    // A reused node may still be visible from its previous layout.
    this.visible = null;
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

export function createLabels(bodies: CelestialBodyProperties[]) {
  const byName = new Map<string, SceneLabel>();
  for (const body of bodies) {
    if (body.name) byName.set(body.name.trim().toUpperCase(), new SceneLabel());
  }
  return { byName, all: [...byName.values()] };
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
      labels[i].update(
        camera,
        size.width,
        size.height,
        projected.current,
        visible,
        focused ? reticle : null,
        bounds ? bounds.buildButton : card,
      );
    }
  }, -0.1);
  return null;
}
