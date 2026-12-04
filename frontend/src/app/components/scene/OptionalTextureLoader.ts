import { Loader, Texture, TextureLoader } from "three";

// The R3F cache shares this result across meshes and portraits. Retry a failed
// image once, then let the caller paint its untextured material or background.
export class OptionalTextureLoader extends Loader<Texture | null> {
  constructor(private readonly configure?: (texture: Texture) => void) {
    super();
  }

  override load(url: string, onLoad: (texture: Texture | null) => void) {
    const images = new TextureLoader(this.manager);
    const loaded = (texture: Texture) => {
      this.configure?.(texture);
      onLoad(texture);
    };
    images.load(url, loaded, undefined, () => {
      // Three evicts a failed image after invoking its error callback.
      queueMicrotask(() =>
        images.load(url, loaded, undefined, () => {
          console.warn("Texture unavailable after retry", url);
          onLoad(null);
        }),
      );
    });
  }
}

export const bodyTextureLoader = new OptionalTextureLoader();
