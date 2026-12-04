import { useLoader } from "@react-three/fiber";
import { useSyncExternalStore } from "react";
import { Loader, Texture, TextureLoader } from "three";
import { currentLaunchSignal } from "@/app/store/launchEpoch";

// R3F shares this entry between the scene and portraits. Consumers keep
// rendering their fallback while a missing image reloads in the background.
class TextureEntry {
  private readonly listeners = new Set<() => void>();

  constructor(private texture: Texture | null) {}

  getSnapshot = () => this.texture;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  restore(texture: Texture) {
    this.texture = texture;
    this.listeners.forEach((listener) => listener());
  }
}

function waitForTextureRetry(): Promise<void> {
  const launch = currentLaunchSignal();
  return new Promise((resolve) => {
    const retry = () => {
      window.removeEventListener("online", retry);
      launch.removeEventListener("abort", retry);
      resolve();
    };
    window.addEventListener("online", retry);
    launch.addEventListener("abort", retry);
  });
}

export class OptionalTextureLoader extends Loader<TextureEntry> {
  constructor(private readonly configure?: (texture: Texture) => void) {
    super();
  }

  override async load(url: string, onLoad: (entry: TextureEntry) => void) {
    const images = new TextureLoader(this.manager);
    const loadImage = async () => {
      const texture = await images.loadAsync(url).catch(() => null);
      if (texture) this.configure?.(texture);
      return texture;
    };
    let texture = (await loadImage()) ?? (await loadImage());
    const entry = new TextureEntry(texture);
    onLoad(entry);
    if (texture) return;

    console.warn("Texture unavailable after retry", url);
    while (!texture) {
      await waitForTextureRetry();
      texture = await loadImage();
    }
    entry.restore(texture);
  }
}

export function useOptionalTexture(loader: OptionalTextureLoader, url: string) {
  const entry = useLoader(loader, url);
  return useSyncExternalStore(entry.subscribe, entry.getSnapshot, entry.getSnapshot);
}

export const bodyTextureLoader = new OptionalTextureLoader();
