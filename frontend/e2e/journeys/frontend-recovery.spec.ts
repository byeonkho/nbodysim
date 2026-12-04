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
    await j.page.route(
      /(skybox-full|moon_texture|sun_texture).*\.jpg/,
      (route) => {
        const url = route.request().url();
        attempts.set(url, (attempts.get(url) ?? 0) + 1);
        if (url.includes("moon_texture") && attempts.get(url) === 2)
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
            sessionStorage.setItem("failed-test-worker", "1");
            const blob = new Blob(
              ['throw new Error("Missing worker bootstrap config")'],
              { type: "text/javascript" },
            );
            super(URL.createObjectURL(blob), options);
          } else {
            super(url, options);
          }
        }
      };
    });
    await j.goto("/");
    await expect
      .poll(() =>
        j.page.evaluate(() => sessionStorage.getItem("failed-test-worker")),
      )
      .toBe("1");
    await expect
      .poll(() => j.sceneStats().then((scene) => scene.painted))
      .toBe(true);
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10_000 });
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
