import { expect, type Locator } from "@playwright/test";
import { journey, type Journey } from "../lib/kit";

function controls({ page }: Journey) {
  const tour = page.getByRole("dialog", { name: "Intro tour" });
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const action = (name: string) =>
    tour.getByRole("button", { name, exact: true }).click();
  const spotlight = async (target: Locator) => {
    await expect(target).toBeEnabled();
    await expect
      .poll(() =>
        target.evaluate((el) => {
          const ring = document
            .querySelector('[data-testid="tour-spotlight"]')
            ?.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(
            r.x + r.width / 2,
            r.y + r.height / 2,
          );
          return (
            !!ring &&
            el.contains(hit) &&
            ring.left <= r.left &&
            ring.right >= r.right &&
            ring.top <= r.top &&
            ring.bottom >= r.bottom &&
            ring.width < r.width + 24 &&
            ring.height < r.height + 24
          );
        }),
      )
      .toBe(true);
  };
  return { tour, button, action, spotlight };
}

journey(
  "Desktop tour follows Earth through a custom run",
  async (j) => {
    const { page } = j;
    const { tour, button, action, spotlight } = controls(j);
    await j.goto("/");
    await j.waitForRequest("GET", /clip-default-v4-science3\.bin/, 200);
    // The first chunk can arrive before WebGL draws the first visible frame.
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10000 });
    await expect(tour).toContainText("Welcome");
    await j.screenshot("welcome");
    await action("Take the tour");
    const bar = page.getByTestId("desktop-scrubber");
    await spotlight(bar);
    await bar.click({
      position: { x: (await bar.boundingBox())!.width * 0.3, y: 23 },
    });
    await expect
      .poll(() => page.evaluate(() => window.__playback!()!.index))
      .toBeGreaterThan(1000);
    await j.screenshot("timeline");
    await action("Next");
    const earth = button("Earth");
    await spotlight(earth);
    await j.screenshot("earth");
    await earth.click();
    await expect(earth).toHaveAttribute("aria-pressed", "true");
    await action("Next");
    const frame = button(/Cycle display frame/);
    await spotlight(frame);
    await frame.click();
    await expect(frame).toContainText("Geocentric");
    await j.screenshot("frame");
    await action("Next");
    await spotlight(button("Drift"));
    await button("Mars").click();
    await spotlight(earth);
    await expect(tour).toBeInViewport({ ratio: 1 });
    await action("Follow Earth");
    await spotlight(button("Drift"));
    j.expectNoRequest("POST", /\/ground-truth$/);
    await button("Drift").click();
    await j.waitForRequest("POST", /\/ground-truth$/, 200);
    const offset = page.getByText("Off by", { exact: true }).locator("..");
    await expect(offset).toContainText("km");
    await expect(offset).toBeInViewport({ ratio: 0.95 });
    await j.screenshot("comparison");
    await action("Next");
    await spotlight(button("Sim setup"));
    await j.screenshot("setup");
    await button("Sim setup").click();
    await expect(tour).toBeHidden();
    await expect(button("Run simulation")).toBeVisible();
    await page.keyboard.press("Escape");
    await spotlight(button("Sim setup"));
    await action("Open setup");
    await page.getByRole("radio", { name: "High", exact: true }).click();
    await button("Run simulation").click();
    await j.waitForRequest("POST", /\/api\/simulation\/initialize/, 200);
    await j.waitForRequest("POST", /\/api\/simulation\/chunk/, 200);
    await j.expectLog(/Simulation completed for/);
    await expect(button("Run simulation")).toBeHidden();
    await expect(tour).toBeHidden();
    await j.expectCanvasPainted();
    await page.reload();
    await expect(button("Pause")).toBeVisible();
    await expect(tour).toBeHidden();
  },
  { viewports: ["desktop"] },
);

journey(
  "Desktop tour stays put during load and replays on a fixed frame",
  async (j) => {
    const { page } = j;
    const { tour, button, action, spotlight } = controls(j);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      /clip-default-v4-science3\.bin/,
      async (route) => {
        await hold;
        await route.continue();
      },
      { times: 1 },
    );
    await j.goto("/");
    await action("Take the tour");
    await expect(tour).toContainText("loading");
    await expect(page.getByTestId("tour-spotlight")).toHaveCount(0);
    release();
    await spotlight(page.getByTestId("desktop-scrubber"));
    await page.keyboard.press("ArrowLeft");
    await action("I'll explore solo");
    await page.reload();
    await expect(button("Pause")).toBeVisible();
    await expect(tour).toBeHidden();
    await button("Sim setup").click();
    await button("Gas giants + moons").click();
    await button("Run simulation").click();
    await j.waitForRequest("GET", /clip-giants-v4-science3\.bin/, 200);
    await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(23);
    await button("Replay the intro tour").click();
    await action("Take the tour");
    await action("Next");
    await spotlight(button("Jupiter"));
    await action("Follow Jupiter");
    await expect(button(/Cycle display frame/)).toBeDisabled();
    await spotlight(button("Drift"));
    await expect(tour).toContainText("Jupiter");
    await j.screenshot("jupiter");
    await action("Back");
    await spotlight(button("Jupiter"));
    await action("Skip");
    await expect(tour).toBeHidden();
    await button("Replay the intro tour").click();
    await expect(tour).toContainText("Welcome");
    await page.keyboard.press("Escape");
    await expect(tour).toBeHidden();
    await j.expectCanvasPainted();
    j.expectNoRequest("POST", /\/api\/simulation\//);
  },
  { viewports: ["desktop"] },
);

journey(
  "Timeline lesson resumes after dismissing or choosing a grouped event",
  async (j) => {
    const { page } = j;
    const { tour, button, action, spotlight } = controls(j);
    await j.goto("/");
    await action("Take the tour");
    const bar = page.getByTestId("desktop-scrubber");
    await spotlight(bar);
    await button("Pause").click();
    const start = await page.evaluate(() => window.__playback!()!.index);
    const group = bar.getByRole("button", { name: /^\d+ events/ }).nth(6);
    const picker = page.getByRole("dialog", { name: "Choose an event" });
    await group.click();
    await expect(picker).toBeVisible();
    await expect(tour).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(tour).toContainText("Travel through time");
    await group.click();
    await expect(picker).toBeVisible();
    await expect(tour).toBeHidden();
    await j.screenshot("tour-picker");
    await picker
      .getByRole("button", { name: /Snapshot/ })
      .last()
      .click();
    await expect(tour).toContainText("Travel through time");
    await spotlight(bar);
    const end = await page.evaluate(() => window.__playback!()!.index);
    expect(end).not.toBe(start);
    await j.expectCanvasPainted();
    j.expectNoRequest("POST", /\/api\/simulation\//);
  },
  { viewports: ["desktop"] },
);
