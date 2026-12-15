import { expect } from "@playwright/test";
import { journey, type Journey } from "../lib/kit";

async function openBuilder(j: Journey) {
  const { page } = j;
  await j.goto("/");
  const tour = page.getByRole("dialog", { name: "Intro tour" });
  await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(10);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const desktop = await page.getByTestId("open-sim-setup").isVisible();
  await button(desktop ? "Sim setup" : "Build simulation").click();
  const builder = page.getByRole("dialog", { name: "Configure simulation" });
  return { button, builder };
}

journey("Restoring the preset epoch keeps the run offline", async (j) => {
  const { button, builder } = await openBuilder(j);
  const epoch = builder.getByLabel("Epoch", { exact: true });
  await epoch.fill("2024-06-06T00:00");
  await epoch.fill("2024-06-05T00:00");
  await button("Gas giants + moons").click();
  await button("Run simulation").click();
  await j.waitForRequest("GET", /clip-giants-v4-science3\.bin/, 200);
  await expect(builder).toBeHidden();
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(23);
  await j.expectCanvasPainted();
  await j.screenshot("restored-epoch");
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

journey(
  "Cancelled edits and layout changes preserve the committed setup",
  async (j) => {
    const { button, builder } = await openBuilder(j);
    const { page } = j;
    await button("Gas giants + moons").click();
    await button("Run simulation").click();
    await expect(builder).toBeHidden();
    await button("Pause").click();
    await button("Sim setup").click();
    await button("Clear").click();
    await builder
      .getByLabel("Integrator", { exact: true })
      .selectOption("euler");
    await page.keyboard.press("Escape");
    await expect(builder).toBeHidden();
    await button("Sim setup").click();
    await expect(builder).toContainText("23 bodies");
    await expect(builder.getByLabel("Integrator", { exact: true })).toHaveValue(
      "rk4",
    );
    await button("Close").click();
    await expect(builder).toBeHidden();
    await page.setViewportSize({ width: 1279, height: 800 });
    await button("Skip").click();
    await button("Build simulation").click();
    await expect(builder).toContainText("23 bodies");
    await expect(button("Run simulation")).toBeInViewport({ ratio: 1 });
    await j.screenshot("restored-selection");
    await button("Run simulation").click();
    await expect(builder).toBeHidden();
    await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(23);
    await j.expectCanvasPainted();
    j.expectNoRequest("POST", /\/api\/simulation\//);
  },
  { viewports: ["desktop"] },
);

journey(
  "A preset carries the previous live session into the next launch",
  async (j) => {
    const { button, builder } = await openBuilder(j);
    const { page } = j;
    const quality = (name: string) =>
      builder.getByRole("radio", { name, exact: true });
    const launch = async () => {
      await quality("High").click();
      const response = page.waitForResponse(
        (r) =>
          r.url().endsWith("/initialize") &&
          r.request().method() === "POST" &&
          r.ok(),
      );
      await button("Run simulation").click();
      await expect(builder).toBeHidden();
      return response;
    };
    const first = await launch();
    const {
      simulationMetaData: { sessionID },
    } = await first.json();
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await button("Sim setup").click();
    await expect(quality("High")).toBeChecked();
    await button("Reset to defaults").click();
    await expect(quality("Medium")).toBeChecked();
    await button("Run simulation").click();
    await expect(builder).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => window.__playback?.()?.total))
      .toBe(6001);
    await button("Sim setup").click();
    const second = await launch();
    expect(second.request().postDataJSON().previousSessionID).toBe(sessionID);
    await j.expectLog(/Released prior session .* on resubmit/);
    const old = await page.request.post(new URL("chunk", first.url()).href, {
      data: { sessionID, expectedChunkIndex: 0 },
    });
    expect(old.status()).toBe(410);
    await expect
      .poll(() => page.evaluate(() => window.__playback?.()?.total))
      .toBe(5001);
    await j.expectCanvasPainted();
    await j.screenshot("replacement");
  },
  { viewports: ["desktop"] },
);
