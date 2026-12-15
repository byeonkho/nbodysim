import { expect } from "@playwright/test";
import { journey } from "../lib/kit";

journey(
  "Removing the frame lesson continues the tour with Jupiter",
  async (j) => {
    const { page } = j;
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await j.goto("/");
    await click("Take the tour");
    await click("Next");
    await click("Follow Earth");
    const tour = page.getByRole("dialog", { name: "Intro tour" });
    await expect(tour).toContainText("Change your point of view");
    await click("Sim setup");
    await click("Gas giants + moons");
    await click("Run simulation");
    await j.waitForRequest("GET", /clip-giants-v4-science3\.bin/, 200);
    await expect(tour).toContainText("Check the simulation");
    await expect(tour).toContainText("Jupiter");
    await j.screenshot("resumed");
    await click("Follow Jupiter");
    await expect(
      page.getByRole("button", { name: "Jupiter", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await click("Next");
    await expect(tour).toContainText("Build your own");
    j.expectNoRequest("POST", /\/api\/simulation\//);
    await j.expectCanvasPainted();
  },
  { viewports: ["desktop"] },
);

journey(
  "Landscape gesture lesson leaves the center free",
  async (j) => {
    const { page } = j;
    await j.goto("/");
    const tour = page.getByRole("dialog", { name: "Intro tour" });
    for (const step of ["Welcome", "Tip"]) {
      await expect(tour).toContainText(step);
      await tour.getByRole("button", { name: "Next" }).tap();
    }
    for (const [width, height] of [
      [640, 360],
      [568, 320],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(tour).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          page.evaluate(() =>
            [1 / 3, 1 / 2].every(
              (y) =>
                document.elementFromPoint(innerWidth / 2, innerHeight * y)
                  ?.tagName === "CANVAS",
            ),
          ),
        )
        .toBe(true);
      await j.screenshot("gestures-" + width);
    }
    await tour.getByRole("button", { name: "Next" }).tap();
    await expect(tour).toContainText("Build your own");
    await j.expectCanvasPainted();
  },
  { viewports: ["mobile"] },
);

journey(
  "Expanded mobile controls and Build stay clear of labels",
  async (j) => {
    const { page } = j;
    await j.goto("/");
    await page.getByRole("button", { name: "Skip", exact: true }).tap();
    await page.getByRole("button", { name: "Pause", exact: true }).tap();
    await page.getByRole("button", { name: "Expand controls" }).tap();
    for (const [width, height] of [
      [360, 640],
      [640, 360],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const fab = document
              .querySelector('[data-tour="mobile-build"]')!
              .getBoundingClientRect();
            const dock = document
              .querySelector(".mobile-dock")!
              .getBoundingClientRect();
            const labels = [
              ...document.querySelectorAll("[data-scene-label]"),
            ].filter((el) => getComputedStyle(el).visibility === "visible");
            return (
              dock.height > (innerWidth > innerHeight ? 150 : 265) &&
              labels.length > 0 &&
              labels.every((el) => {
                const r = el.getBoundingClientRect();
                return (
                  r.bottom <= dock.top &&
                  (r.right <= fab.left ||
                    r.left >= fab.right ||
                    r.bottom <= fab.top ||
                    r.top >= fab.bottom)
                );
              })
            );
          }),
        )
        .toBe(true);
      await j.screenshot("expanded-" + width);
    }
    await j.expectCanvasPainted();
  },
  { viewports: ["mobile"] },
);
