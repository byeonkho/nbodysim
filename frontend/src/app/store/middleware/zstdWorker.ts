/// <reference lib="webworker" />

import {
  decodeChunk,
  initializeDecoder,
  type ChunkPayload,
} from "./decodeChunk";

export type DecodeResponse =
  | { state: "ready" | "unavailable" }
  | { id: number; payload: ChunkPayload }
  | { id: number; error: string };

self.onmessage = async ({
  data,
}: MessageEvent<{ id: number; buffer: ArrayBuffer }>) => {
  try {
    const payload = await decodeChunk(data.buffer);
    self.postMessage({ id: data.id, payload } satisfies DecodeResponse, [
      payload.positions.buffer,
      payload.timestamps.buffer,
      payload.referenceEpochs.buffer,
      payload.deltaERelative.buffer,
    ]);
  } catch (error) {
    self.postMessage({
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
    } satisfies DecodeResponse);
  }
};

void initializeDecoder().then(
  () => self.postMessage({ state: "ready" } satisfies DecodeResponse),
  () => self.postMessage({ state: "unavailable" } satisfies DecodeResponse),
);
