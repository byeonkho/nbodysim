import { expect, type Locator, type Page } from "@playwright/test";
import { journey, type Journey } from "../lib/kit";

async function start(j: Journey) {
  await j.goto("/");
  const { page } = j;
  await page
    .getByRole("dialog", { name: /intro tour/i })
    .getByRole("button", { name: /explore solo|^Skip$/i })
    .click();
  await j.waitForRequest("GET", /clip-default-v4-science3\.bin/, 200);
  const desktop = await page.getByTestId("open-sim-setup").isVisible();
  const press = (el: Locator) => (desktop ? el.click() : el.tap());
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const track = page.getByTestId(
    desktop ? "desktop-scrubber" : "mobile-scrubber",
  );
  const seek = async (ratio: number) => {
    const r = (await track.boundingBox())!;
    const options = { position: { x: Math.floor(r.width * ratio), y: 22 } };
    if (desktop) await track.click(options);
    else await track.tap(options);
  };
  await press(button("Pause"));
  await seek(0);
  const full = async () => {
    await press(
      desktop ? page.getByTestId("open-sim-setup") : button("Build simulation"),
    );
    await press(button("Full system"));
    await press(button("Run simulation"));
    await j.waitForRequest("GET", /clip-full-v4-science3\.bin/, 200);
    await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(40);
    await press(button("Pause"));
    await seek(0);
  };
  return { desktop, press, button, track, seek, full };
}

// The Html wrapper projects the body's center. Measure the bottom of the
// text relative to that moving point, including when two names overlap.
async function checkAnchors(frames: number) {
  const required =
    frames > 1
      ? ["SUN", "MERCURY", "VENUS", "EARTH", "MOON"]
      : ["EARTH", "MOON"];
  for (let i = 0; i < frames; i++) {
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    const missing = new Set(required);
    for (const label of document.querySelectorAll("[data-scene-label]")) {
      if (
        getComputedStyle(label).visibility !== "visible" ||
        !label.getClientRects().length
      )
        continue;
      const name = label.getAttribute("data-scene-label")!;
      missing.delete(name);
      const anchor = label.parentElement!.getBoundingClientRect();
      const rect = label.getBoundingClientRect();
      if (
        Math.abs(rect.left + rect.width / 2 - anchor.x) > 1 ||
        Math.abs(anchor.y - rect.bottom - 34) > 1
      )
        return name + " moved off anchor";
    }
    if (missing.size) return "missing " + [...missing].join(", ");
  }
  return "anchored";
}

async function checkLabels(page: Page) {
  await expect.poll(() => page.evaluate(checkAnchors, 1)).toBe("anchored");
}

journey("Body labels stay above their bodies during playback", async (j) => {
  const { page } = j;
  const { press, button, full } = await start(j);
  await full();
  await checkLabels(page);
  const index = () => page.evaluate(() => window.__playback!()!.index);
  const initial = await index();
  await press(button("Play"));
  expect(await page.evaluate(checkAnchors, 30)).toBe("anchored");
  expect(await index()).toBeGreaterThan(initial);
  await j.screenshot("moving");
  await j.expectCanvasPainted();
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

async function checkFocus(page: Page) {
  const ring = page.getByTestId("focus-reticle");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) =>
    Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(
      () => {},
    ),
  );
  await expect
    .poll(async () => {
      const r = await ring.boundingBox();
      const d = await sheet.boundingBox();
      const top = await page.locator(".mobile-rail").boundingBox();
      const dock = await page.locator(".mobile-dock").boundingBox();
      if (!r || !d || !top || !dock) return false;
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      return (
        y - 48 >= top.y + top.height &&
        y + 48 < dock.y &&
        (y + 48 < d.y || x + 48 < d.x) &&
        d.y + d.height <= dock.y
      );
    })
    .toBe(true);
}

journey("Body labels stay anchored and event choices stay separate", async (j) => {
  const { page } = j;
  const { desktop, button, press, seek, track, full } = await start(j);
  await j.expectCanvasPainted();
  await checkLabels(page);
  await j.screenshot("default");
  if (!desktop) {
    await expect(button("Earth")).toHaveText("Earth");
    await expect(button("Moon")).toHaveText("Moon");
    await expect(page.locator(".mobile-dock time")).toHaveText(
      "2024-06-05 UTC",
    );
  }
  await seek(0.6);
  const read = () => page.evaluate(() => window.__playback!()!);
  const position = await read();
  expect(position.index).toBeGreaterThan(3400);
  if (!desktop)
    await expect(page.locator(".mobile-dock time")).toHaveAttribute(
      "datetime",
      new Date(position.timestamp).toISOString().slice(0, 10),
    );
  await expect(
    page.getByRole("dialog", { name: "Choose an event" }),
  ).toHaveCount(0);
  await full();
  await checkLabels(page);
  await j.screenshot("full");
  const markers = track.getByRole("button");
  const boxes = await markers.evaluateAll((nodes) =>
    nodes.map((n) => n.getBoundingClientRect().toJSON()),
  );
  expect(boxes.length).toBeGreaterThan(1);
  for (let i = 0; i < boxes.length; i++) {
    expect(boxes[i].width).toBeGreaterThanOrEqual(desktop ? 29 : 43);
    if (i)
      expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 0.5);
  }
  const group = track.getByRole("button", { name: /^\d+ events/ }).first();
  await press(group);
  const choices = page.getByRole("dialog", { name: "Choose an event" });
  const rows = choices
    .getByRole("button")
    .filter({ has: page.locator("time") });
  await expect(rows.nth(1)).toBeVisible();
  await j.screenshot("choices");
  const date = await rows.nth(1).locator("time").getAttribute("datetime");
  await press(rows.nth(1));
  await expect(choices).toBeHidden();
  expect((await read()).timestamp).toBe(Date.parse(date!));
  if (!desktop) {
    await expect(page.locator(".mobile-dock time")).toHaveAttribute(
      "datetime",
      date!.slice(0, 10),
    );
    const single = track
      .getByRole("button")
      .filter({ hasNot: page.locator("span:not(:empty)") })
      .first();
    await press(single);
    await expect(choices).toHaveCount(0);
    expect((await read()).timestamp).not.toBe(Date.parse(date!));
  }
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

journey(
  "Phone rotation keeps the inspected body clear of controls",
  async (j) => {
    const { page } = j;
    const { button, full, seek } = await start(j);
    await page.addStyleTag({
      content: `
    :root { --safe-top: 42px; --safe-bottom: 32px; }
    @media (orientation: landscape) {
      :root { --safe-top: 0px; --safe-left: 44px; --safe-right: 44px; --safe-bottom: 21px; }
    }`,
    });
    await button("Earth").tap();
    await checkFocus(page);
    await j.screenshot("portrait-focus");
    await page.setViewportSize({ width: 844, height: 390 });
    await checkFocus(page);
    await j.screenshot("landscape-focus");
    await button("Close body details").tap();
    await expect(page.getByRole("dialog")).toBeHidden();
    await checkLabels(page);
    const dock = (await page.locator(".mobile-dock").boundingBox())!;
    expect(dock.height).toBeLessThan(120);
    await j.screenshot("landscape-default");
    await expect(
      page.getByRole("dialog", { name: "Choose an event" }),
    ).toHaveCount(0);
    await full();
    await checkLabels(page);
    await j.screenshot("landscape-full");
    await seek(0.4);
    await button("Charon").tap();
    await checkFocus(page);
    const close = (await button("Close body details").boundingBox())!;
    expect(close.x + close.width).toBeLessThanOrEqual(800);
    await j.screenshot("landscape-charon");
    await page.setViewportSize({ width: 390, height: 844 });
    await checkFocus(page);
    await expect(
      page.locator('.mobile-rail button[aria-pressed="true"]'),
    ).toBeInViewport({ ratio: 0.99 });
    await j.screenshot("portrait-charon");
  },
  { viewports: ["mobile"] },
);

journey(
  "Compact phone keeps the comparison scrollable and the controls reachable",
  async (j) => {
    const { page } = j;
    const { button } = await start(j);
    await page.setViewportSize({ width: 640, height: 360 });
    await button("Expand controls").tap();
    await button("Drift").tap();
    await expect(button("Collapse controls")).toBeInViewport();
    await j.screenshot("expanded");
    await button("Moon").tap();
    await checkFocus(page);
    const message = page.getByText(/No reference data for Moon/);
    await message.scrollIntoViewIfNeeded();
    await expect(message).toBeInViewport({ ratio: 0.95 });
    await expect(button("Close body details")).toBeInViewport({ ratio: 0.98 });
    await j.screenshot("comparison-landscape");
    await page.setViewportSize({ width: 360, height: 640 });
    await checkFocus(page);
    await message.scrollIntoViewIfNeeded();
    await expect(message).toBeInViewport({ ratio: 0.95 });
    await expect(button("Close body details")).toBeInViewport({ ratio: 0.98 });
    await j.screenshot("comparison-portrait");
    await button("Close body details").tap();
    await expect(page.getByRole("dialog")).toBeHidden();
    await button("Play").tap();
    await expect(button("Pause")).toBeVisible();
  },
  { viewports: ["mobile"] },
);
