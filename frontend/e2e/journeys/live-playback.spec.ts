import { expect } from "@playwright/test";
import { journey } from "../lib/kit";

journey(
  "Mobile full system preserves the chosen start and paused time across live chunks",
  async (j) => {
    const { page } = j;
    await j.goto("/");
    const tour = page.getByRole("dialog", { name: /intro tour/i });
    await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
    const button = (name: string | RegExp) =>
      page.getByRole("button", { name });
    await button("Build simulation").click();
    await button("Full system").click();
    await page.locator('select[id$="-integrator"]').selectOption("dp853");
    await page.getByRole("radio", { name: "High", exact: true }).click();
    const init = page.waitForResponse(/\/initialize$/);
    await button("Run simulation").click();
    const response = await init;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toMatchObject({
      integrator: "dp853",
      fidelityBucket: "medHigh",
      maxChunkSamples: 3243,
    });
    const gap =
      ((await response.json()).simulationMetaData.effectiveStepSeconds *
        10000 *
        1000) /
      9999;
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(40);
    await button(/^pause$/i).click();
    const read = () => page.evaluate(() => window.__playback!()!);
    const epoch = Date.parse("2024-06-05T00:00:00Z");
    let state = await read();
    expect(state).toMatchObject({
      chunks: 1,
      first: epoch,
      start: 0,
      capacity: 6486,
    });
    const track = page.getByTestId("mobile-scrubber");
    const box = (await track.boundingBox())!;
    await track.click({ position: { x: 0, y: 28 } });
    expect((await read()).timestamp).toBe(epoch);
    await j.screenshot("chosen-epoch");
    // Snapshot the actual pointer-selected sample before the network can
    // deliver the response. Browser coordinates may round to a nearby pixel.
    let selected = state;
    await page.route("**/chunk", async (route) => {
      if (route.request().method() === "POST") selected = await read();
      await route.continue();
    });
    for (let chunks = 2; chunks <= 4; chunks++) {
      const target = state.start + state.total - 1;
      await track.click({ position: { x: box.width - 0.1, y: 28 } });
      await expect.poll(async () => (await read()).chunks).toBe(chunks);
      state = await read();
      expect(selected.chunks).toBe(chunks - 1);
      expect(Math.abs(selected.index - target)).toBeLessThan(25);
      expect(state.index).toBe(selected.index);
      expect(state.timestamp).toBe(selected.timestamp);
      expect(
        Math.abs(state.timestamp - (epoch + state.index * gap)),
      ).toBeLessThan(2);
      expect(
        Math.abs(state.last - (epoch + (state.start + state.total - 1) * gap)),
      ).toBeLessThan(2);
      expect(state.total).toBeLessThanOrEqual(state.capacity);
    }
    expect(state.start).toBeGreaterThan(0);
    await button(/^play$/i).click();
    await expect
      .poll(async () => (await read()).index)
      .toBeGreaterThan(state.index + 30);
    await button(/^pause$/i).click();
    const resumed = await read();
    expect(
      Math.abs(resumed.timestamp - (epoch + resumed.index * gap)),
    ).toBeLessThan(2);
    await j.expectCanvasPainted();
    await j.screenshot("after-eviction");
  },
  { viewports: ["mobile"] },
);
