import { ZSTDDecoder } from "zstddec";
import { parseBinaryChunkToTypedArrays } from "./parseBinaryChunk";

let initialization: Promise<ZSTDDecoder> | undefined;

export function initializeDecoder(): Promise<ZSTDDecoder> {
  if (!initialization) {
    const decoder = new ZSTDDecoder();
    initialization = decoder
      .init()
      .then(() => decoder)
      .catch((error) => {
        initialization = undefined;
        throw error;
      });
  }
  return initialization;
}

export async function decodeChunk(buffer: ArrayBuffer) {
  const decoder = await initializeDecoder();
  const uncompressedSize = new DataView(buffer).getUint32(0, true);
  const compressed = new Uint8Array(buffer, 4);
  const t0 = performance.now();
  const decompressed = decoder.decode(compressed, uncompressedSize);
  const t1 = performance.now();
  const parsed = parseBinaryChunkToTypedArrays(decompressed);
  const t2 = performance.now();
  console.log(
    `[zstd] zstd=${(t1 - t0) | 0}ms binary=${(t2 - t1) | 0}ms total=${(t2 - t0) | 0}ms (${(uncompressedSize / 1024) | 0}KB)`,
  );
  return { messageType: "SIM_DATA", ...parsed };
}

export type ChunkPayload = Awaited<ReturnType<typeof decodeChunk>>;
