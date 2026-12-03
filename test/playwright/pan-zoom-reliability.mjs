import { expect } from "@playwright/test";

function createErrorCollectors(page) {
  const pageErrors = [];
  const consoleErrors = [];
  const onPageError = (error) => pageErrors.push(error.message);
  const onConsole = (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  };
  page.on("pageerror", onPageError);
  page.on("console", onConsole);
  return {
    pageErrors,
    consoleErrors,
    detach: () => {
      page.off("pageerror", onPageError);
      page.off("console", onConsole);
    },
  };
}

async function dragMapCanvas(page, box, dragDelta) {
  const startX = box.x + box.width * 0.5;
  const startY = box.y + box.height * 0.5;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dragDelta.x, startY + dragDelta.y, { steps: 8 });
  await page.mouse.up();
}

async function waitAnimationFrames(page, frames = 2) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let remaining = count;
        const step = () => {
          remaining -= 1;
          if (remaining <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    frames,
  );
}

function cameraMoved(before, after) {
  return (
    Math.abs(after.lng - before.lng) > 1e-5 ||
    Math.abs(after.lat - before.lat) > 1e-5 ||
    Math.abs(after.zoom - before.zoom) > 1e-4
  );
}

async function wheelZoomMapCanvas(page, box) {
  const centerX = box.x + box.width * 0.5;
  const centerY = box.y + box.height * 0.5;
  await page.mouse.move(centerX, centerY);
  await page.mouse.wheel(0, -180);
  await waitAnimationFrames(page, 4);
  await page.mouse.wheel(0, 120);
  await waitAnimationFrames(page, 4);
}

async function waitForCameraSettlement(page, { getCamera, beforeCamera, message }) {
  if (getCamera && beforeCamera) {
    await expect.poll(async () => cameraMoved(beforeCamera, await getCamera(page)), message ? { message } : undefined).toBe(true);
    return;
  }
  await waitAnimationFrames(page, 4);
}

/**
 * Exercise real mouse drag + wheel zoom on a MapLibre canvas and verify
 * camera movement, non-empty canvas bounds, zero runtime errors, and post-pan state.
 */
export async function assertPanZoomReliability(page, options = {}) {
  const canvasSelector = options.canvasSelector ?? ".maplibregl-canvas";
  const dragDelta = options.dragDelta ?? { x: -70, y: 45 };
  const canvas = page.locator(canvasSelector).first();
  await canvas.scrollIntoViewIfNeeded();
  await expect(canvas).toBeVisible();

  const box = await canvas.boundingBox();
  expect(box, `Expected visible bounding box for ${canvasSelector}`).not.toBeNull();
  expect(box.width).toBeGreaterThan(100);
  expect(box.height).toBeGreaterThan(100);

  const errors = createErrorCollectors(page);
  try {
    const beforeCamera = options.getCamera ? await options.getCamera(page) : undefined;
    await dragMapCanvas(page, box, dragDelta);
    await waitForCameraSettlement(page, { getCamera: options.getCamera, beforeCamera });
    await wheelZoomMapCanvas(page, box);
    if (options.getCamera && beforeCamera) {
      await waitForCameraSettlement(page, { getCamera: options.getCamera, beforeCamera, message: "Expected real mouse drag/wheel to move map camera" });
    }
    if (options.assertPostPan) await options.assertPostPan(page);
    expect(errors.pageErrors, "Expected zero page errors during pan/zoom").toEqual([]);
    expect(errors.consoleErrors, "Expected zero console errors during pan/zoom").toEqual([]);
  } finally {
    errors.detach();
  }
}
