import { expect } from "@playwright/test";
import { journey, type Journey } from "../lib/kit";

async function open(j: Journey) {
  const { page } = j;
  await j.goto("/");
  const tour = page.getByRole("dialog", { name: /intro tour/i });
  await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const desktop = await page.getByTestId("open-sim-setup").isVisible();
  await j.waitForRequest("GET", /clip-default-v4-science3\.bin/, 200);
  await expect(button("Pause")).toBeVisible();
  const track = page.getByTestId(
    desktop ? "desktop-scrubber" : "mobile-scrubber",
  );
  const seek = async (ratio: number) => {
    const box = (await track.boundingBox())!;
    await track.click({ position: { x: box.width * ratio, y: 23 } });
  };
  const setup = () =>
    desktop
      ? page.getByTestId("open-sim-setup").click()
      : button("Build simulation").click();
  const read = () => page.evaluate(() => window.__playback!()!);
  const settlePanel = async () => {
    if (desktop) return;
    const panel = page
      .getByRole("dialog")
      .or(page.getByRole("region", { name: /controls/i }))
      .last();
    await panel.evaluate(async (element) => {
      await Promise.allSettled(
        element
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      );
    });
  };
  return { button, desktop, seek, setup, read, settlePanel };
}

journey("Preset completion replay and reverse stop", async (j) => {
  const { button, desktop, seek, read } = await open(j);
  await seek(0.995);
  await expect(button("Replay")).toBeVisible();
  await expect(j.page.getByText("Playback complete")).toBeVisible();
  expect((await read()).index).toBe(6000);
  await j.expectCanvasPainted();
  await j.screenshot("complete");
  await button("Replay").click();
  await expect(button("Pause")).toBeVisible();
  await expect.poll(async () => (await read()).index).toBeLessThan(1000);
  await expect.poll(async () => (await read()).index).toBeGreaterThan(0);
  await button(desktop ? "Decrease speed" : "slow down").click();
  await expect(button("Play forward")).toBeVisible();
  await expect(j.page.getByText("Start reached")).toBeVisible();
  expect((await read()).index).toBe(0);
  await j.screenshot("reverse-stop");
  await button("Play forward").click();
  await expect.poll(async () => (await read()).index).toBeGreaterThan(0);
  expect(
    j
      .requests()
      .filter(({ url }) => url.includes("clip-default-v4-science3.bin")),
  ).toHaveLength(1);
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

journey("Live playback waits at a delayed chunk then resumes", async (j) => {
  const { button, seek, setup, read } = await open(j);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await j.page.route("**/chunk", async (route) => {
    const request = route.request();
    if (
      request.method() === "POST" &&
      request.postDataJSON().expectedChunkIndex === 1
    )
      await held;
    await route.continue();
  });
  try {
    await setup();
    await j.page.getByRole("radio", { name: "High", exact: true }).click();
    await button("Run simulation").click();
    await j.waitForRequest("POST", /\/chunk$/, 200);
    await expect.poll(async () => (await read())?.total).toBe(5001);
    await seek(0.995);
    await expect(j.page.getByText("Buffering…")).toBeVisible();
    await expect(button("Pause")).toBeVisible();
    expect((await read()).index).toBe(5000);
    await j.screenshot("buffering");
    release();
    await expect.poll(async () => (await read()).index).toBeGreaterThan(5000);
    await expect(j.page.getByText("Buffering…")).toBeHidden();
    await expect(button("Pause")).toBeVisible();
  } finally {
    release();
  }
});

journey("Display frame follows the available bodies across runs", async (j) => {
  const { button, desktop, setup, settlePanel } = await open(j);
  const frame = button(/Cycle display frame/);
  if (!desktop) await button("Expand controls").click();
  await frame.click();
  await expect(frame).toContainText("Geocentric");
  if (!desktop) await button("Collapse controls").click();
  await setup();
  await button("Gas giants + moons").click();
  await button("Run simulation").click();
  await j.waitForRequest("GET", /clip-giants-v4-science3\.bin/, 200);
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(23);
  if (!desktop) await button("Expand controls").click();
  await expect(frame).toBeDisabled();
  await expect(frame).toContainText("Heliocentric");
  await settlePanel();
  if (!desktop) await j.screenshot("fixed-view");
  await button("Jupiter").click();
  const range = j.page.getByText("Range to Sun", { exact: true }).locator("..");
  await expect(range).toContainText(/\d+\.\d+ AU/);
  await settlePanel();
  await j.screenshot("jupiter-range");
  if (!desktop) await button("Close body details").click();
  await setup();
  await button("Inner system").click();
  await button("Run simulation").click();
  await j.waitForRequest("GET", /clip-inner-v4-science3\.bin/, 200);
  if (!desktop) await button("Expand controls").click();
  await expect(frame).toBeEnabled();
  await expect(frame).toContainText("Geocentric");
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

journey(
  "Energy and position comparison distinguish unsupported moons",
  async (j) => {
    const { page } = j;
    const { button, desktop, settlePanel, seek } = await open(j);
    await button("Pause").click();
    await seek(0.15);
    if (!desktop) await button("Expand controls").click();
    await button("Drift").click();
    if (desktop) await button(/Moons 1/).click();
    await button("Moon").click();
    if (desktop) await page.keyboard.press("Escape");
    const unavailable = page.getByText(/No reference data for Moon/);
    await expect(unavailable).toBeVisible();
    await expect(
      page.getByText("System energy drift", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Accuracy", { exact: true })).toHaveCount(0);
    await settlePanel();
    await unavailable.scrollIntoViewIfNeeded();
    await j.screenshot("moon-unavailable");
    j.expectNoRequest("POST", /\/ground-truth$/);
    if (!desktop) await button("Close body details").click();
    await button("Mercury").click();
    await j.waitForRequest("POST", /\/ground-truth$/, 200);
    const offset = page.getByText("Off by", { exact: true }).locator("..");
    await expect(offset).toContainText(/km/);
    await expect(unavailable).toHaveCount(0);
    await settlePanel();
    const angle = page.getByText("Angle off", { exact: true }).locator("..");
    await expect(angle).toContainText("°");
    await angle.scrollIntoViewIfNeeded();
    await j.expectCanvasPainted();
    await expect(page.getByText(/Loading real-world positions/)).toBeHidden();
    await j.screenshot("mercury-comparison");
  },
);
