"use client";

import { Canvas, type CanvasProps } from "@react-three/fiber";
import { useCallback, useRef, useState } from "react";

// R3F configures its renderer asynchronously after its container has a size.
// Check the actual canvas before then, so context denial can be handled in React.
export function WebGLCanvas({
  onAvailability,
  preserveDrawingBuffer = false,
  style,
  ...props
}: Omit<CanvasProps, "gl" | "ref"> & {
  onAvailability: (available: boolean) => void;
  preserveDrawingBuffer?: boolean;
}) {
  const checked = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const checkContext = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas || checked.current === canvas) return;
      checked.current = canvas;
      let available = false;
      try {
        available = !!canvas.getContext("webgl2", {
          alpha: true,
          antialias: true,
          powerPreference: "high-performance",
          preserveDrawingBuffer,
        });
      } catch {
        // Some browser policies throw instead of returning a null context.
      }
      setReady(available);
      onAvailability(available);
    },
    [onAvailability, preserveDrawingBuffer],
  );

  return (
    <Canvas
      {...props}
      ref={checkContext}
      gl={{ alpha: true, preserveDrawingBuffer }}
      style={ready ? style : { ...style, width: 0, height: 0 }}
    />
  );
}
