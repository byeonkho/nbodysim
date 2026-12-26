import { expect, type Locator } from "@playwright/test";
import { journey } from "../lib/kit";

async function expectPlanetLabels(map: Locator) {
  const labels = map.locator("[data-map-label] text");
  const planets = [
    "Earth",
    "Jupiter",
    "Mars",
    "Mercury",
    "Neptune",
    "Saturn",
    "Uranus",
    "Venus",
  ];
  await expect
    .poll(async () =>
      labels.evaluateAll((nodes) => {
        const chart = nodes[0]?.closest("svg")?.getBoundingClientRect();
        if (!chart) return [];

        return nodes
          .filter((el) => {
            const box = el.getBoundingClientRect();
            const name = el.parentElement!.dataset.mapLabel;
            const marker = el
              .closest("svg")!
              .querySelector(`[data-map-body="${name}"] circle`)!
              .getBoundingClientRect();
            // Names stay directly above their own markers, even in a crowd.
            return (
              getComputedStyle(el).visibility === "visible" &&
              box.height >= 9 &&
              box.width > 0 &&
              box.left >= chart.left &&
              box.right <= chart.right &&
              box.top >= chart.top &&
              box.bottom <= chart.bottom &&
              Math.abs(
                (box.left + box.right) / 2 - marker.x - marker.width / 2,
              ) < 1 &&
              Math.abs(
                (box.top + box.bottom) / 2 - marker.y - marker.height / 2 + 16,
              ) < 2
            );
          })
          .map((el) => el.textContent)
          .sort();
      }),
    )
    .toEqual(expect.arrayContaining(planets));
}

journey("System map follows playback and moves the camera", async (j) => {
  const { page } = j;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await j.goto("/");
  await page.getByRole("button", { name: /explore solo|^Skip$/i }).click();
  await j.waitForRequest("GET", /clip-default-v4-science3\.bin/, 200);
  const desktop = await page.getByTestId("open-sim-setup").isVisible();
  const press = (el: Locator) => (desktop ? el.click() : el.tap());
  await press(button("Pause"));
  const track = page.getByTestId(
    desktop ? "desktop-scrubber" : "mobile-scrubber",
  );
  const seek = async (ratio: number) => {
    const position = {
      x: Math.floor((await track.boundingBox())!.width * ratio),
      y: 23,
    };
    if (desktop) await track.click({ position });
    else await track.tap({ position });
  };
  await seek(0);
  await press(button("Mars"));
  await expect(page.getByTestId("focus-reticle")).toBeVisible();
  await press(button("Open system map"));
  const map = page.getByRole("region", { name: "System map" });
  const picker = map.getByRole("combobox");
  const marker = (name: string) => map.locator(`[data-map-body="${name}"]`);
  await expect(map.locator("[data-map-body]")).toHaveCount(10);
  await expect(picker.locator("option:checked")).toHaveText("Mars");
  await expect(marker("SUN")).toHaveAttribute("transform", "translate(0 0)");
  await expect(map).toBeInViewport({ ratio: 0.99 });
  await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10000 });
  // Finish the camera's 250ms flight before sending a close-up zoom.
  await page.waitForTimeout(300);
  await page
    .locator("canvas")
    .first()
    .evaluate(
      (canvas, steps) => {
        for (let i = 0; i < steps; i++)
          canvas.dispatchEvent(
            new WheelEvent("wheel", { deltaY: -100, bubbles: true }),
          );
      },
      desktop ? 88 : 67,
    );
  await expect(page.locator('[data-scene-label="SUN"]')).toBeHidden();
  await j.screenshot("following");
  await expectPlanetLabels(map);
  const moonLabel = map.locator('[data-map-label="MOON"] text');
  if (desktop) {
    await expect(moonLabel).toBeHidden();
    await marker("MOON").hover();
    await expect(moonLabel).toBeVisible();
    await picker.hover();
    await expect(moonLabel).toBeHidden();
  }
  const initial = await marker("MARS").getAttribute("transform");
  await seek(0.6);
  await expect(marker("MARS")).not.toHaveAttribute("transform", initial!);
  await expectPlanetLabels(map);
  await seek(0);
  await expect(marker("MARS")).toHaveAttribute("transform", initial!);
  const hit = async (name: string) => {
    const box = (await marker(name).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (desktop) await page.mouse.click(x, y);
    else await page.touchscreen.tap(x, y);
  };
  await hit("EARTH");
  await expect(map.getByText("Choose a body")).toBeVisible();
  await j.screenshot("crowded");
  await press(map.getByRole("button", { name: "Moon", exact: true }));
  await expect(picker.locator("option:checked")).toHaveText("Moon");
  await expect(page.getByTestId("focus-reticle")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(moonLabel).toBeVisible();
  await expectPlanetLabels(map);
  await j.screenshot("moon");
  await picker.selectOption({ label: "Neptune" });
  await expect(button("Neptune")).toHaveAttribute("aria-pressed", "true");
  if (desktop) {
    await press(page.getByRole("button", { name: /Cycle display frame/ }));
    await expect(marker("EARTH")).toHaveAttribute(
      "transform",
      "translate(0 0)",
    );
    await expect(marker("SUN")).not.toHaveAttribute(
      "transform",
      "translate(0 0)",
    );
    await page.waitForTimeout(300);
    await expectPlanetLabels(map);
    await j.screenshot("geocentric");
    await page.setViewportSize({ width: 1280, height: 600 });
    await press(button("Expand event log"));
    await expect(button("Reset view")).toBeInViewport();
    await expectPlanetLabels(map);
    await j.screenshot("short-desktop");
  } else {
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(map).toBeInViewport({ ratio: 0.99 });
    await page.waitForTimeout(300);
    await expectPlanetLabels(map);
    await j.screenshot("landscape");
  }
  await press(button("Reset view"));
  await expect(page.getByTestId("focus-reticle")).toBeHidden();
  await expect(picker).toHaveValue("-1");
  if (desktop)
    await expect(page.locator('[data-scene-label="SUN"]')).toBeVisible();
  await expect(button("Play")).toBeVisible();
  await press(button("Close system map"));
  await expect(map).toBeHidden();
  await press(button("Open system map"));
  await expect(map).toBeVisible();
  await press(button("Close system map"));
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

journey(
  "System map replaces all markers on a new run",
  async (j) => {
    const { page } = j;
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await j.goto("/");
    await page.getByRole("button", { name: /explore solo/i }).click();
    await click("Pause");
    await click("Open system map");
    const map = page.getByRole("region", { name: "System map" });
    const picker = map.getByRole("combobox");
    await expect(map.locator("[data-map-body]")).toHaveCount(10);
    await picker.selectOption({ label: "Mars" });
    await click("Sim setup");
    await click("Full system");
    await click("Run simulation");
    await j.waitForRequest("GET", /clip-full-v4-science3\.bin/, 200);
    await expect(map.locator("[data-map-body]")).toHaveCount(40);
    await expect(picker).toHaveValue("-1");
    await click("Pause");
    await picker.selectOption({ label: "Charon" });
    await expect(page.getByTestId("focus-reticle")).toBeVisible();
    const charon = map.locator('[data-map-body="CHARON"]');
    await expect(charon).toHaveAttribute("transform", /translate/);
    const start = await charon.getAttribute("transform");
    await click("Play");
    await expect(charon).not.toHaveAttribute("transform", start!);
    await click("Pause");
    await expect(() => j.expectCanvasPainted()).toPass({ timeout: 10000 });
    await expectPlanetLabels(map);
    await j.screenshot("full-system");
    j.expectNoRequest("POST", /\/api\/simulation\//);
  },
  { viewports: ["desktop"] },
);
