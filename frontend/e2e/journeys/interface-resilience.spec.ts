import { expect, type Page } from "@playwright/test";
import { journey } from "../lib/kit";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

for (const failure of ["blocked", "full"] as const) {
  journey(
    "Preferences remain optional when storage is " + failure,
    async (j) => {
      const { page } = j;
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript((mode) => {
        if (mode === "blocked") {
          Object.defineProperty(window, "localStorage", {
            get() {
              throw new DOMException("Storage blocked", "SecurityError");
            },
          });
        } else {
          Storage.prototype.setItem = () => {
            throw new DOMException("Storage full", "QuotaExceededError");
          };
        }
      }, failure);
      await j.goto("/");
      const tour = page.getByRole("dialog", { name: "Intro tour" });
      await tour.getByRole("button", { name: /explore solo|^Skip$/i }).click();
      await expect(tour).toHaveCount(0);
      await button(page, "Pause").click();
      if (await button(page, "Expand controls").isVisible()) {
        await button(page, "Expand controls").tap();
      } else {
        const camera = page.getByRole("button", { name: /^Camera/i });
        await camera.click();
        await expect(camera).toContainText(/Free/i);
      }
      const frame = page.getByRole("button", { name: /Cycle display frame/ });
      await frame.click();
      await expect(frame).toContainText("Geocentric");
      await j.expectCanvasPainted();
      expect(errors).toEqual([]);
      await j.screenshot("usable");
    },
  );
}

journey(
  "Crossing the mobile breakpoint preserves the desktop camera",
  async (j) => {
    const { page } = j;
    await page.setViewportSize({ width: 1280, height: 800 });
    await j.goto("/");
    await button(page, "I'll explore solo").click();
    await button(page, "Pause").click();
    const camera = page.getByRole("button", { name: /^Camera/i });
    await camera.click();
    await camera.click();
    await expect(camera).toContainText(/Top/i);
    await page.setViewportSize({ width: 1279, height: 800 });
    await button(page, "Skip").click();
    await expect(button(page, "Expand controls")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(camera).toContainText(/Top/i);
    await expect(button(page, "Play")).toBeVisible();
    await page.reload();
    await expect(camera).toContainText(/Top/i);
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10000 });
    expect(
      await page.evaluate(() => localStorage.getItem("spacesim.cameraPreset")),
    ).toBe("top-down");
    await j.screenshot("restored");
  },
  { viewports: ["desktop"] },
);

journey(
  "Expanded history leaves Frame accessible on short screens",
  async (j) => {
    const { page } = j;
    await j.goto("/");
    for (const name of [
      "Take the tour",
      "Next",
      "Follow Earth",
      "Expand event log",
    ])
      await button(page, name).click();
    const frame = page.locator('[data-tour="frame-compass"]');
    const log = button(page, "Collapse event log");
    for (const height of [600, 540, 720]) {
      await page.setViewportSize({ width: 1280, height });
      await expect
        .poll(() =>
          frame.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [0.25, 0.5, 0.9].every((f) =>
              el.contains(
                document.elementFromPoint(
                  r.left + r.width / 2,
                  r.top + r.height * f,
                ),
              ),
            );
          }),
        )
        .toBe(true);
      await expect(
        page.getByRole("dialog", { name: "Intro tour" }),
      ).toContainText("Change your point of view");
      await log.click({ trial: true });
      await frame.click();
      await j.screenshot("frame-" + height);
    }
    await expect(frame).toContainText("Geocentric");
    await button(page, "Skip").click();
    await page.setViewportSize({ width: 1280, height: 540 });
    await frame.click();
    await expect(frame).toContainText("Heliocentric");
    await j.expectCanvasPainted();
    await j.screenshot("playback");
  },
  { viewports: ["desktop"] },
);

journey(
  "Expanded controls leave the gesture lesson usable on a small phone",
  async (j) => {
    const { page } = j;
    await page.setViewportSize({ width: 568, height: 320 });
    await j.goto("/");
    await button(page, "Next").tap();
    await button(page, "Next").tap();
    const tour = page.getByRole("dialog", { name: "Intro tour" });
    await expect(tour).toContainText("Move around");
    await button(page, "Expand controls").tap();
    await button(page, "Drift").tap();
    await page.addStyleTag({
      content: `@media (orientation: landscape) and (min-width: 640px) {
        :root { --safe-left: 44px; --safe-right: 44px; --safe-bottom: 21px; }
      }`,
    });
    for (const [width, height] of [
      [568, 320],
      [640, 360],
      [320, 568],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() =>
          tour.evaluate((card) => {
            const dock = document
              .querySelector(".mobile-dock")!
              .getBoundingClientRect();
            const rect = card.getBoundingClientRect();
            return (
              rect.bottom <= dock.top &&
              rect.top >=
                document.querySelector(".mobile-rail")!.getBoundingClientRect()
                  .bottom &&
              dock.height > 140 &&
              document.elementFromPoint(innerWidth / 2, innerHeight / 2)
                ?.tagName === "CANVAS"
            );
          }),
        )
        .toBe(true);
      // The DOM can resize a frame before the WebGL drawing buffer.
      await expect(() => j.expectCanvasPainted()).toPass({ timeout: 5000 });
      await j.screenshot("expanded-" + width);
    }
    await button(page, "Collapse controls").tap();
    await button(page, "Next").tap();
    await expect(tour).toContainText("Build your own");
    await j.expectCanvasPainted();
  },
  { viewports: ["mobile"] },
);

journey(
  "Timeline explains the day count at the first snapshot",
  async (j) => {
    const { page } = j;
    await j.goto("/");
    await button(page, "I'll explore solo").click();
    await button(page, "Pause").click();
    await page
      .getByTestId("desktop-scrubber")
      .click({ position: { x: 0, y: 24 } });
    await expect(page.getByText(/EPOCH J2000.*T\+8\s?921/i)).toBeVisible();
    await button(page, "What does the elapsed time mean?").hover();
    await expect(page.getByRole("tooltip")).toContainText("January 1, 2000");
    await j.screenshot("day-count");
    await j.expectCanvasPainted();
  },
  { viewports: ["desktop"] },
);
