import { expect, type Page } from "@playwright/test";
import { journey } from "../lib/kit";

async function dismissTour(page: Page) {
  const tour = page.getByRole("dialog", { name: /intro tour/i });
  await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
}

async function openBuilder(page: Page) {
  const opener = page.getByTestId("open-sim-setup");
  if (await opener.isVisible()) await opener.click();
  else await page.getByRole("button", { name: "Build simulation" }).click();
  return page.getByRole("dialog", { name: "Configure simulation" });
}

journey(
  "WebGL denial explains how to recover and allows a retry",
  async (j) => {
    const errors: Error[] = [];
    j.page.on("pageerror", (error) => errors.push(error));
    await j.page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...args: unknown[]
      ) {
        if (type === "webgl2" && !sessionStorage.getItem("allow-test-webgl"))
          return null;
        return Reflect.apply(original, this, [type, ...args]);
      } as typeof original;
    });
    await j.goto("/");
    await expect(
      j.page.getByRole("heading", { name: "3D graphics unavailable" }),
    ).toBeVisible();
    await j.screenshot("graphics-unavailable");
    j.expectNoRequest("POST", /\/initialize$/);
    await j.page.evaluate(() =>
      sessionStorage.setItem("allow-test-webgl", "1"),
    );
    await j.page.getByRole("button", { name: "Try again" }).click();
    await expect
      .poll(() => j.sceneStats().then((scene) => scene.painted))
      .toBe(true);
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10_000 });
    expect(errors).toHaveLength(0);
  },
);

journey(
  "missing sky and body images leave the simulation usable",
  async (j) => {
    const errors: Error[] = [];
    j.page.on("pageerror", (error) => errors.push(error));
    const attempts = new Map<string, number>();
    let sunAvailable = false;
    let skyAvailable = false;
    await j.page.route(
      /(skybox-full|moon_texture|sun_texture).*\.jpg/,
      (route) => {
        const url = route.request().url();
        attempts.set(url, (attempts.get(url) ?? 0) + 1);
        if ((url.includes("moon_texture") && attempts.get(url) === 2) ||
            (url.includes("sun_texture") && sunAvailable) ||
            (url.includes("skybox-full") && skyAvailable))
          return route.continue();
        return route.fulfill({
          contentType: "image/jpeg",
          body: "invalid JPEG",
        });
      },
    );
    await j.goto("/");
    await dismissTour(j.page);
    await expect
      .poll(() => [...attempts.values()].filter((count) => count === 2).length)
      .toBe(3);
    await expect
      .poll(() => j.sceneStats().then((scene) => scene.painted))
      .toBe(true);
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10_000 });
    await expect(j.page.getByText("Something went wrong")).toHaveCount(0);
    await j.screenshot("texture-fallbacks");

    const count = (name: string) =>
      [...attempts].find(([url]) => url.includes(name))?.[1] ?? 0;
    sunAvailable = true;
    const sunLoaded = j.page.waitForResponse((r) => r.url().includes("sun_texture") && r.ok());
    await j.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await sunLoaded;
    // The Sun starts centered in the visible scene. On phones the rail and
    // dock are different heights. Sample between them in WebGL coordinates
    // (bottom origin). A restored texture varies even in this tiny patch.
    await expect.poll(() => j.page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const gl = canvas?.getContext("webgl2");
      if (!canvas || !gl) return 0;
      const rect = canvas.getBoundingClientRect();
      const top = document.querySelector(".mobile-rail")?.getBoundingClientRect().bottom ?? rect.top;
      const bottom = document.querySelector(".mobile-dock")?.getBoundingClientRect().top ?? rect.bottom;
      const y = (rect.bottom - (top + bottom) / 2) / rect.height;
      const pixels = new Uint8Array(8 * 8 * 4);
      gl.readPixels(Math.floor(gl.drawingBufferWidth / 2) - 4,
        Math.floor(gl.drawingBufferHeight * y) - 4, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const colors = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > pixels[i + 2]) colors.add(pixels[i + 1]);
      }
      return colors.size;
    })).toBeGreaterThan(1);
    await expect.poll(() => count("skybox-full")).toBe(3);
    const builder = await openBuilder(j.page);
    skyAvailable = true;
    const skyLoaded = j.page.waitForResponse((r) => r.url().includes("skybox-full") && r.ok());
    await builder.getByRole("button", { name: "Run simulation", exact: true }).click();
    await skyLoaded;
    await expect(builder).toBeHidden();
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10_000 });
    expect(count("sun_texture")).toBe(3);
    expect(count("moon_texture")).toBe(2);
    await j.screenshot("textures-restored");
    expect(errors).toHaveLength(0);
  },
);

journey(
  "a worker bootstrap error still allows bundled and live playback",
  async (j) => {
    const errors: Error[] = [];
    j.page.on("pageerror", (error) => errors.push(error));
    await j.page.addInitScript(() => {
      const OriginalWorker = window.Worker;
      window.Worker = class extends OriginalWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          if (
            String(url).includes("turbopack-worker") ||
            String(url).includes("zstdWorker")
          ) {
            const attempts = Number(sessionStorage.getItem("decoder-attempts")) + 1;
            sessionStorage.setItem("decoder-attempts", String(attempts));
            if (attempts === 1) {
              const blob = new Blob(['throw new Error("Missing worker bootstrap config")'],
                { type: "text/javascript" });
              const script = URL.createObjectURL(blob);
              super(script, options);
              this.addEventListener("error", () => URL.revokeObjectURL(script), { once: true });
              return;
            }
            super(url, options);
            this.addEventListener("message", ({ data }) => {
              if (data.payload?.timestepCount > 0) sessionStorage.setItem("worker-decoded", "1");
            });
          } else {
            super(url, options);
          }
        }
      };
    });
    await j.goto("/");
    await expect
      .poll(() =>
        j.page.evaluate(() => sessionStorage.getItem("decoder-attempts")),
      )
      .toBe("1");
    await expect
      .poll(() => j.sceneStats().then((scene) => scene.painted))
      .toBe(true);
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10_000 });
    expect(await j.page.evaluate(() => sessionStorage.getItem("decoder-attempts"))).toBe("1");
    j.expectNoRequest("POST", /\/initialize$/);
    await dismissTour(j.page);
    const builder = await openBuilder(j.page);
    await builder
      .getByLabel("Integrator", { exact: true })
      .selectOption("euler");
    await builder
      .getByRole("button", { name: "Run simulation", exact: true })
      .click();
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await expect.poll(() => j.page.evaluate(() => sessionStorage.getItem("worker-decoded"))).toBe("1");
    expect(await j.page.evaluate(() => sessionStorage.getItem("decoder-attempts"))).toBe("2");
    await expect
      .poll(() => j.sceneStats().then((scene) => scene.painted))
      .toBe(true);
    expect(errors).toHaveLength(0);
  },
);

journey("Run survives a translated button label", async (j) => {
  const errors: Error[] = [];
  j.page.on("pageerror", (error) => errors.push(error));
  await j.goto("/");
  await dismissTour(j.page);
  const builder = await openBuilder(j.page);
  await builder
    .getByLabel("Reference frame", { exact: true })
    .selectOption("Geocentric");
  const run = builder.getByRole("button", {
    name: "Run simulation",
    exact: true,
  });
  // Browser translation replaces a text node with an element holding the translation.
  await run.evaluate((button) => {
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      if (text.textContent?.trim() === "Run simulation") {
        const translated = document.createElement("font");
        translated.textContent = "Lancer la simulation";
        text.replaceWith(translated);
        return;
      }
    }
    throw new Error("Run label missing");
  });
  await builder.getByRole("button", { name: "Lancer la simulation" }).click();
  await j.waitForRequest("POST", /\/initialize$/, 200);
  await expect(builder).toBeHidden();
  await expect(j.page.getByText("Something went wrong")).toHaveCount(0);
  expect(errors).toHaveLength(0);
});
