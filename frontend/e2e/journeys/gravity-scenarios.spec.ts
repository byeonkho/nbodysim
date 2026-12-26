import { expect, type Locator } from "@playwright/test";
import { journey, type Journey } from "../lib/kit";

async function setup(j: Journey) {
  const { page } = j;
  await j.goto("/");
  await page.getByRole("button", { name: /explore solo|^Skip$/i }).click();
  await j.waitForRequest("GET", /clip-default-v4-science3\.bin/, 200);
  const desktop = await page.getByTestId("open-sim-setup").isVisible();
  const press = (el: Locator) => (desktop ? el.click() : el.tap());
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const builder = page.getByRole("dialog", { name: "Configure simulation" });
  const system = builder.getByRole("combobox", { name: "System preset" });
  const open = async () => {
    await press(button(desktop ? "Sim setup" : "Build simulation"));
    await expect(system).toBeVisible();
    await builder.evaluate(async (node) => {
      await Promise.allSettled(node.getAnimations().map((a) => a.finished));
    });
  };
  const run = async () => {
    await press(button("Run simulation"));
    await expect(builder).toBeHidden();
    await expect(button("Pause")).toBeVisible();
  };
  const read = () => page.evaluate(() => window.__playback!()!);
  return { press, button, desktop, builder, system, open, run, read };
}

journey("Gravity presets in the main scene", async (j) => {
  const { page } = j;
  const { press, button, desktop, builder, system, open, run, read } =
    await setup(j);
  for (const [id, count, name] of [
    ["figure-eight", 3, "Star C"],
    ["binary-suns", 3, "Planet"],
    ["three-body", 3, "Star B"],
    ["trojans", 4, "Trojan B"],
    ["hot-jupiter", 2, "Hot Jupiter"],
  ] as const) {
    await open();
    await system.selectOption(id);
    await expect(
      builder.getByLabel("Reference frame", { exact: true }),
    ).toBeDisabled();
    if (id === "figure-eight") await j.screenshot("setup");
    if (id === "hot-jupiter")
      await expect(builder.getByText("100 s", { exact: true })).toBeVisible();
    await run();
    await j.waitForRequest(
      "GET",
      new RegExp("clip-" + id + "-v4-science3.bin"),
      200,
    );
    await expect(button(name)).toBeVisible();
    if (desktop) await expect(button("Drift")).toHaveCount(0);
    await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(count);
    await expect.poll(async () => (await read()).index).toBeGreaterThan(5);
    await press(button("Pause"));
    const track = page.getByTestId(
      desktop ? "desktop-scrubber" : "mobile-scrubber",
    );
    const position = {
      x: Math.floor((await track.boundingBox())!.width * 0.37),
      y: 23,
    };
    if (desktop) await track.click({ position });
    else await track.tap({ position });
    await expect.poll(async () => (await read()).index).toBeGreaterThan(950);
    await j.expectCanvasPainted();
    await j.screenshot(id);
  }
  if (desktop) {
    const scale = page.getByRole("button", { name: /^Scale/i });
    await press(scale);
    await expect(scale).toContainText("Real");
    await j.expectCanvasPainted();
    await j.screenshot("real-scale");
    await press(scale);
    await expect(scale).toContainText("Stylized");
  }
  await press(button("Hot Jupiter"));
  await expect(page.getByTestId("focus-reticle")).toBeVisible();
  await j.screenshot("focused");
  await press(button("Open system map"));
  const map = page.getByRole("region", { name: "System map" });
  await expect(map.locator("[data-map-body]")).toHaveCount(2);
  await expect(map.locator("[data-map-label] text")).toHaveCount(2);
  await j.screenshot("map");
  await press(button("Close system map"));
  if (!desktop) await press(button("Close body details"));
  await open();
  await expect(system).toHaveValue("hot-jupiter");
  await system.selectOption("");
  await run();
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(10);
  await expect(button("Earth")).toBeVisible();
  if (desktop) await expect(button("Drift")).toBeVisible();
  j.expectNoRequest("POST", /\/api\/simulation\//);
});

journey("Customized gravity presets use live simulation chunks", async (j) => {
  const { button, builder, system, open, run, read } = await setup(j);
  await open();
  await system.selectOption("binary-suns");
  await builder.getByLabel("Integrator", { exact: true }).selectOption("rk4");
  await run();
  await j.waitForRequest("POST", /\/initialize$/, 200);
  await j.waitForRequest("POST", /\/chunk$/, 200);
  await expect(button("Planet")).toBeVisible();
  await expect.poll(async () => (await read()).index).toBeGreaterThan(0);
  await j.expectCanvasPainted();
  await j.screenshot("binary-live");
  j.expectNoRequest("GET", /clip-binary-suns/);
});

journey("Merge on contact follows the timeline", async (j) => {
  const { page } = j;
  const { press, button, desktop, builder, system, open, run, read } =
    await setup(j);
  const toggle = builder.getByRole("switch", { name: "Merge on contact" });
  await open();
  await system.selectOption("three-body");
  await expect(toggle).not.toBeChecked();
  await press(toggle);
  await expect(toggle).toBeChecked();
  await j.screenshot("enabled");
  await run();
  await j.waitForRequest("POST", /\/initialize$/, 200);
  await j.waitForRequest("POST", /\/chunk$/, 200);
  await press(button("Pause"));
  await expect.poll(async () => (await read()).total).toBe(577);
  const track = page.getByTestId(
    desktop ? "desktop-scrubber" : "mobile-scrubber",
  );
  const seek = async (fraction: number) => {
    const position = {
      x: Math.floor((await track.boundingBox())!.width * fraction),
      y: 23,
    };
    if (desktop) await track.click({ position });
    else await track.tap({ position });
  };
  await seek(0.42);
  await expect(button("Star B")).toBeVisible();
  await j.screenshot("before");
  if (desktop) await press(button("Star B"));
  await seek(0.8);
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(2);
  await expect(button("Star B")).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "Star B merged into Star C" }),
  ).toBeVisible();
  if (desktop) {
    await expect(button("Star C")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("9 Suns", { exact: true })).toBeVisible();
  }
  await j.expectCanvasPainted();
  await j.screenshot("merged");
  await press(button("Open system map"));
  await expect(page.locator("[data-map-body]")).toHaveCount(2);
  await j.screenshot("map");
  await press(button("Close system map"));
  await press(button("Play"));
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(1);
  await expect(
    page.getByRole("status").filter({ hasText: "Star A merged into Star C" }),
  ).toBeVisible();
  if (desktop)
    await expect(page.getByText("12 Suns", { exact: true })).toBeVisible();
  await j.screenshot("complete");
  await seek(0.25);
  await expect.poll(async () => (await j.sceneStats()).bodyCount).toBe(3);
  await expect(button("Star B")).toBeVisible();
  if (desktop)
    await expect(page.getByText("5 Suns", { exact: true })).toBeVisible();
  await open();
  await expect(toggle).toBeChecked();
  await press(toggle);
  await run();
  await j.waitForRequest("GET", /clip-three-body-v4-science3.bin/, 200);
  await expect.poll(async () => (await read()).total).toBe(3000);
  await expect(button("Star B")).toBeVisible();
});

journey("Solar systems can enable mergers", async (j) => {
  const { press, button, builder, open, run, read } = await setup(j);
  await open();
  await press(builder.getByRole("switch", { name: "Merge on contact" }));
  await run();
  await j.waitForRequest("POST", /\/initialize$/, 200);
  await j.waitForRequest("POST", /\/chunk$/, 200);
  await expect(button("Earth")).toBeVisible();
  await expect.poll(async () => (await read()).index).toBeGreaterThan(2);
  await j.screenshot("solar");
});
