import { expect } from "@playwright/test";
import { journey } from "../lib/kit";

// Notable events: the precomputed default clip autoruns with NO backend call,
// its decode triggers the client-side event scanner, and detected events render
// as clickable marker pips on the timeline scrubber. This journey verifies the
// DOM integration the unit tests cannot see: that markers actually render as
// positioned, clickable elements on the real scrubber, and that clicking one is
// accepted (pointer-events layering is correct). Detection math, narration, and
// dedup are covered by the vitest suites.

// Marker pips are buttons whose aria-label carries the plain-English event
// phrase ("X is closest to Y", "X is nearest the Sun", "X is farthest from ...").
const MARKER_SEL =
  'button[aria-label*="closest to"], button[aria-label*="nearest the Sun"], button[aria-label*="farthest from"]';

journey(
  "notable events: scrubber markers render and are clickable",
  async (j) => {
    await j.goto("/");
    await j.waitForCanvas();

    // Dismiss the first-load intro tour so it does not intercept chrome clicks.
    const tour = j.page.getByRole("dialog", { name: /intro tour/i });
    try {
      await tour.waitFor({ state: "visible", timeout: 6000 });
      const solo = tour.getByRole("button", { name: /explore solo/i });
      if (await solo.isVisible()) await solo.click();
      else await tour.getByRole("button", { name: /skip/i }).click();
    } catch {
      // Tour may be absent on this run; continue.
    }

    // Autorun loads the static clip; wait for it, then let the off-main-thread
    // decode + the event scan run before querying for markers.
    await j.waitForRequest("GET", /clip-default-v4-science3\.bin/, 200);
    await j.page.waitForTimeout(3000);

    const markers = j.page.locator(MARKER_SEL);
    const count = await markers.count();
    console.log(`[notable-events] scrubber marker count = ${count}`);
    await j.screenshot("markers-on-scrubber");

    expect(
      count,
      "the default clip should surface at least one notable-event marker on the scrubber",
    ).toBeGreaterThan(0);

    // The pips sit in a pointer-events-none overlay but are themselves
    // pointer-events-auto, so they must be clickable. Clicking one seeks the
    // scrubber; confirm the click is accepted against the first marker.
    await markers.first().click();
    await j.page.waitForTimeout(500);
    await j.screenshot("after-marker-click");
  },
  { viewports: ["desktop"] },
);

journey(
  "Dense seeks retain 200 clickable events without repeating them on rewind",
  async (j) => {
    const { page } = j;
    await j.goto("/");
    const tour = page.getByRole("dialog", { name: /intro tour/i });
    await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
    await page.getByTestId("open-sim-setup").click();
    await page.getByRole("button", { name: "Gas giants + moons" }).click();
    await page.getByTestId("run-sim").click();
    await j.waitForRequest("GET", /clip-giants-v4-science3\.bin/, 200);
    await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(23);
    await page.getByRole("button", { name: /^pause$/i }).click();
    const expand = page.getByRole("button", { name: "Expand event log" });
    if (await expand.isVisible()) await expand.click();
    await page.getByRole("button", { name: "SIM", exact: true }).click();
    const track = page.locator("div.touch-none.select-none").filter({
      has: page.locator('svg[height="32"]'),
    });
    const box = (await track.boundingBox())!;
    const seek = (fraction: number) =>
      page.mouse.click(box.x + box.width * fraction, box.y + 16);
    await seek(0.99);
    const rows = page.getByTitle("Jump to this moment");
    await expect(rows).toHaveCount(200);
    const logged = await rows.allTextContents();
    await seek(0.01);
    await seek(0.99);
    expect(await rows.allTextContents()).toEqual(logged);
    const position = () => page.evaluate(() => window.__playback!()!.index);
    const before = await position();
    await expect(
      page
        .getByRole("group", { name: "Event history" })
        .locator('button[tabindex="0"]'),
    ).toHaveCount(1);
    await page.getByRole("button", { name: "USR", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: "Decrease speed" }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(position).toBeLessThan(before);
    const earlier = await position();
    await page.keyboard.press("Home");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(position).toBeGreaterThan(earlier);
    await expect(page.getByText(/view all|last 60m/i)).toHaveCount(0);
    await expect(page.getByText(/Keeps up to 200 entries/)).toBeVisible();
    await rows.first().click();
    await j.expectCanvasPainted();
    await j.screenshot("batched-log");
    j.expectNoRequest("POST", /\/api\/simulation\//);
  },
  { viewports: ["desktop"] },
);
