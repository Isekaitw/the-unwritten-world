"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const pagesBasePath = "/the-unwritten-world/";
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function createServer() {
  return http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
    const relative = pathname === pagesBasePath || pathname === pagesBasePath.slice(0, -1) || pathname === "/"
      ? "index.html"
      : pathname.startsWith(pagesBasePath)
        ? pathname.slice(pagesBasePath.length)
        : pathname.replace(/^\/+/, "");
    const file = path.resolve(root, relative);
    if (file !== root && !file.startsWith(root + path.sep)) {
      response.writeHead(403).end("Forbidden");
      return;
    }
    fs.readFile(file, (error, content) => {
      if (error) {
        response.writeHead(error.code === "ENOENT" ? 404 : 500).end("Not found");
        return;
      }
      response.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream" });
      response.end(content);
    });
  });
}

async function waitForCoordinateChange(page, before) {
  await page.waitForFunction((previous) => {
    const current = document.querySelector("#coordinates")?.textContent;
    return current && current !== previous;
  }, before, { timeout: 3000 });
}

async function holdUntil(page, key, predicate, timeout = 5000, argument = null) {
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(predicate, argument, { timeout });
  } finally {
    await page.keyboard.up(key);
  }
}

(async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });

  try {
    await page.goto(`http://127.0.0.1:${address.port}${pagesBasePath}`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => {
      const button = document.querySelector("#start-button");
      return button && !button.disabled;
    }, null, { timeout: 10000 });

    await page.locator("#start-button").click();
    await page.waitForFunction(() => !document.querySelector("#game-screen").hidden);

    // Isolated L-shaped wall regression: its concave notch stays traversable,
    // the top arm blocks entry, and tangent movement remains possible.
    const lWallPage = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1
    });
    const lWallErrors = [];
    lWallPage.on("pageerror", (error) => lWallErrors.push(error.message));
    lWallPage.on("console", (message) => {
      if (message.type() === "error") lWallErrors.push(message.text());
    });
    await lWallPage.goto(`http://127.0.0.1:${address.port}${pagesBasePath}`, { waitUntil: "networkidle" });
    await lWallPage.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await lWallPage.locator("#start-button").click();
    await lWallPage.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await lWallPage.waitForFunction(() => document.querySelector("#scene-canvas").width > 0);

    const sampleSceneAlpha = (page, x, y) => page.evaluate(({ worldX, worldY }) => {
      const canvas = document.querySelector("#scene-canvas");
      const ctx = canvas.getContext("2d");
      const px = Math.min(canvas.width - 1, Math.floor(worldX * canvas.width / 1600));
      const py = Math.min(canvas.height - 1, Math.floor(worldY * canvas.height / 1000));
      return ctx.getImageData(px, py, 1, 1).data[3];
    }, { worldX: x, worldY: y });
    const sampleVisionAlpha = (page, x, y) => page.evaluate(({ worldX, worldY }) => {
      const canvas = document.querySelector("#vision-canvas");
      const ctx = canvas.getContext("2d");
      const px = Math.min(canvas.width - 1, Math.floor(worldX * canvas.width / 1600));
      const py = Math.min(canvas.height - 1, Math.floor(worldY * canvas.height / 1000));
      return ctx.getImageData(px, py, 1, 1).data[3];
    }, { worldX: x, worldY: y });
    assert.ok(await sampleSceneAlpha(lWallPage, 900, 380) > 0,
      "L-wall upper arm is present in the rendered scene canvas");
    assert.equal(await sampleSceneAlpha(lWallPage, 930, 500), 0,
      "L-wall concave notch remains visually open in the rendered scene canvas");

    const readCoordinate = (axis) => lWallPage.evaluate((key) => {
      const parts = document.querySelector("#coordinates").textContent.split("·");
      return Number(parts[key === "x" ? 0 : 1]?.replace(/[XY]/g, "").trim());
    }, axis);
    // Approach from the south: the upper arm blocks upward travel, while
    // the concave notch remains open and the vertical arm blocks westward entry.
    await holdUntil(lWallPage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) > 840;
    }, 5000);
    await holdUntil(lWallPage, "ArrowRight", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) > 970;
    }, 5000);
    const southViewBlocked = await sampleVisionAlpha(lWallPage, 900, 300);
    const southViewOpen = await sampleVisionAlpha(lWallPage, 1200, 800);
    assert.ok(southViewBlocked > 200,
      `L-wall horizontal arm occludes the far side from the south (alpha=${southViewBlocked})`);
    assert.ok(southViewOpen < 40,
      `vision remains open on the unobstructed south-east side of the wall (alpha=${southViewOpen})`);
    await holdUntil(lWallPage, "ArrowUp", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) < 450;
    }, 3000);
    await lWallPage.keyboard.down("ArrowUp");
    await lWallPage.waitForTimeout(1000);
    await lWallPage.keyboard.up("ArrowUp");
    const lWallTopStop = await readCoordinate("y");
    assert.ok(lWallTopStop > 360 && lWallTopStop < 410,
      `L-wall upper arm blocks upward movement from the south (y=${lWallTopStop})`);

    await holdUntil(lWallPage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) > 450;
    }, 2000);
    await holdUntil(lWallPage, "ArrowLeft", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) < 920;
    }, 1500);
    await lWallPage.keyboard.down("ArrowLeft");
    await lWallPage.waitForTimeout(650);
    await lWallPage.keyboard.up("ArrowLeft");
    const lWallNotchStop = await readCoordinate("x");
    assert.ok(lWallNotchStop > 880 && lWallNotchStop < 910,
      `L-wall vertical arm blocks entry while preserving its concave notch (x=${lWallNotchStop})`);
    await holdUntil(lWallPage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) > 500;
    }, 1500);
    const notchViewBlocked = await sampleVisionAlpha(lWallPage, 780, 500);
    const notchViewOpen = await sampleVisionAlpha(lWallPage, 950, 500);
    assert.ok(notchViewBlocked > 200,
      `L-wall vertical arm occludes vision across the concave corner (alpha=${notchViewBlocked})`);
    assert.ok(notchViewOpen < 40,
      `L-wall concave notch preserves direct visibility (alpha=${notchViewOpen})`);
    const lWallSlide = await lWallPage.locator("#coordinates").textContent();
    assert.ok(Number(lWallSlide.split("·")[1].replace("Y", "").trim()) > 500,
      `player can travel down the open notch beside the L-wall: ${lWallSlide}`);
    assert.deepEqual(lWallErrors, [], "L-shaped wall regression runs without browser errors");
    await lWallPage.close();

    // Verify the documented F-only interaction contract and marker persistence.
    const markerPage = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1
    });
    const markerErrors = [];
    markerPage.on("pageerror", (error) => markerErrors.push(error.message));
    markerPage.on("console", (message) => {
      if (message.type() === "error") markerErrors.push(message.text());
    });
    await markerPage.goto(`http://127.0.0.1:${address.port}${pagesBasePath}`, { waitUntil: "networkidle" });
    await markerPage.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await markerPage.locator("#start-button").click();
    await markerPage.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await holdUntil(markerPage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) > 420;
    });
    await holdUntil(markerPage, "ArrowRight", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) > 230;
    });
    await markerPage.keyboard.press("Enter");
    await markerPage.waitForTimeout(120);
    assert.ok(await markerPage.locator("#dialogue-panel").evaluate((panel) => panel.hidden),
      "Enter does not trigger a scene interaction");
    await markerPage.keyboard.press("f");
    await markerPage.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    assert.equal(await markerPage.locator("#dialogue-title").textContent(), "潮痕標記",
      "F triggers the nearby marker interaction");
    const markerSave = await markerPage.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(markerSave.markerInspected, true, "marker inspection persists in the local save");
    assert.ok(markerSave.inventory.includes("tide_imprint"),
      "marker interaction adds its test item to inventory");
    await markerPage.keyboard.press("f");
    await markerPage.waitForFunction(() => document.querySelector("#dialogue-panel").hidden);
    assert.deepEqual(markerErrors, [], "marker interaction regression runs without browser errors");
    await markerPage.close();

    // Traverse the cave mouth and verify the one-time secret is persisted once.
    const secretPage = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1
    });
    const secretErrors = [];
    secretPage.on("pageerror", (error) => secretErrors.push(error.message));
    secretPage.on("console", (message) => {
      if (message.type() === "error") secretErrors.push(message.text());
    });
    await secretPage.goto(`http://127.0.0.1:${address.port}${pagesBasePath}`, { waitUntil: "networkidle" });
    await secretPage.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await secretPage.locator("#start-button").click();
    await secretPage.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await holdUntil(secretPage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) > 840;
    }, 5000);
    await holdUntil(secretPage, "ArrowRight", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) > 1100;
    }, 6000);
    await holdUntil(secretPage, "ArrowUp", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) < 500;
    }, 3000);
    await holdUntil(secretPage, "ArrowRight", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) > 1310;
    }, 2000);
    await secretPage.keyboard.press("f");
    await secretPage.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    assert.equal(await secretPage.locator("#dialogue-title").textContent(), "發現一次性秘密",
      "the cave's hidden echo can be discovered through the F interaction");
    const secretSave = await secretPage.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(secretSave.secretFound, true, "one-time secret discovery persists");
    assert.ok(secretSave.inventory.includes("echo_fragment"),
      "secret discovery grants its corresponding inventory item");
    await secretPage.keyboard.press("f");
    await secretPage.waitForFunction(() => document.querySelector("#dialogue-panel").hidden);
    await secretPage.keyboard.press("f");
    await secretPage.waitForTimeout(120);
    assert.ok(await secretPage.locator("#dialogue-panel").evaluate((panel) => panel.hidden),
      "the same secret cannot be discovered a second time");
    const repeatedSecretSave = await secretPage.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(repeatedSecretSave.inventory.filter((id) => id === "echo_fragment").length, 1,
      "one-time secret item is not duplicated");
    assert.deepEqual(secretErrors, [], "secret discovery regression runs without browser errors");
    await secretPage.close();

    // Isolated gate lifecycle regression: open, close, verify collision, then stop.
    const gatePage = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1
    });
    const gateErrors = [];
    gatePage.on("pageerror", (error) => gateErrors.push(error.message));
    gatePage.on("console", (message) => {
      if (message.type() === "error") gateErrors.push(message.text());
    });
    await gatePage.goto(`http://127.0.0.1:${address.port}${pagesBasePath}`, { waitUntil: "networkidle" });
    await gatePage.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await gatePage.locator("#start-button").click();
    await gatePage.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await holdUntil(gatePage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) > 840;
    }, 5000);
    await holdUntil(gatePage, "ArrowRight", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) > 830;
    }, 5000);
    await holdUntil(gatePage, "ArrowUp", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) < 770;
    }, 1000);
    await gatePage.keyboard.press("f");
    await gatePage.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    const openGateSave = await gatePage.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(openGateSave.gateOpen, true, "isolated switch interaction opens the gate");
    const openGateAlpha = await gatePage.evaluate(() => {
      const canvas = document.querySelector("#scene-canvas");
      const px = Math.floor(830 * canvas.width / 1600);
      const py = Math.floor(620 * canvas.height / 1000);
      return canvas.getContext("2d").getImageData(px, py, 1, 1).data[3];
    });
    assert.equal(openGateAlpha, 0, "open gate is removed from the static scene layer");
    await gatePage.keyboard.press("f");
    await gatePage.waitForFunction(() => document.querySelector("#dialogue-panel").hidden);

    await gatePage.keyboard.press("f");
    await gatePage.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    const closedGateSave = await gatePage.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(closedGateSave.gateOpen, false, "second switch interaction closes and persists the gate");
    const closedGateAlpha = await gatePage.evaluate(() => {
      const canvas = document.querySelector("#scene-canvas");
      const px = Math.floor(830 * canvas.width / 1600);
      const py = Math.floor(620 * canvas.height / 1000);
      return canvas.getContext("2d").getImageData(px, py, 1, 1).data[3];
    });
    assert.ok(closedGateAlpha > 0, "closed gate is redrawn into the static scene layer");
    await gatePage.keyboard.press("f");
    await gatePage.waitForFunction(() => document.querySelector("#dialogue-panel").hidden);
    await gatePage.keyboard.down("ArrowUp");
    await gatePage.waitForTimeout(1300);
    await gatePage.keyboard.up("ArrowUp");
    const closedGateStop = await gatePage.locator("#coordinates").textContent();
    const closedGateY = Number(closedGateStop.split("·")[1].replace("Y", "").trim());
    assert.ok(closedGateY > 600 && closedGateY < 650,
      `closed gate blocks movement through its collision contour (y=${closedGateY})`);
    assert.deepEqual(gateErrors, [], "gate lifecycle regression runs without browser errors");
    await gatePage.close();

    // Camera tracking and world-boundary regression in a separate clean session.
    const cameraPage = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1
    });
    const cameraErrors = [];
    cameraPage.on("pageerror", (error) => cameraErrors.push(error.message));
    cameraPage.on("console", (message) => {
      if (message.type() === "error") cameraErrors.push(message.text());
    });
    await cameraPage.goto(`http://127.0.0.1:${address.port}${pagesBasePath}`, { waitUntil: "networkidle" });
    await cameraPage.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await cameraPage.locator("#start-button").click();
    await cameraPage.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await holdUntil(cameraPage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) > 840;
    });
    await holdUntil(cameraPage, "ArrowRight", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) > 800;
    });
    const cameraFollow = await cameraPage.evaluate(() => {
      const sceneRect = document.querySelector("#scene").getBoundingClientRect();
      const playerRect = document.querySelector("#player").getBoundingClientRect();
      return {
        offsetX: playerRect.left + playerRect.width / 2 - sceneRect.left,
        viewportCenterX: sceneRect.width / 2
      };
    });
    assert.ok(Math.abs(cameraFollow.offsetX - cameraFollow.viewportCenterX) < 60,
      `camera keeps the player near the viewport center during world traversal: ${JSON.stringify(cameraFollow)}`);

    await holdUntil(cameraPage, "ArrowRight", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[0]?.replace("X", "").trim()) >= 1585;
    }, 6000);
    const eastEdge = await cameraPage.locator("#coordinates").textContent();
    const eastX = Number(eastEdge.split("·")[0].replace("X", "").trim());
    assert.ok(eastX > 1540 && eastX <= 1585, `player reaches but does not exceed the east world boundary (x=${eastX})`);
    await cameraPage.keyboard.down("ArrowRight");
    await cameraPage.waitForTimeout(600);
    await cameraPage.keyboard.up("ArrowRight");
    const eastEdgeStable = await cameraPage.locator("#coordinates").textContent();
    assert.equal(eastEdgeStable, eastEdge, "east world boundary prevents further movement");

    await holdUntil(cameraPage, "ArrowDown", () => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      return Number(value.split("·")[1]?.replace("Y", "").trim()) >= 958;
    }, 2000);
    const southEdge = await cameraPage.locator("#coordinates").textContent();
    const southY = Number(southEdge.split("·")[1].replace("Y", "").trim());
    assert.ok(southY > 940 && southY <= 958, `player reaches but does not exceed the south world boundary (y=${southY})`);
    await cameraPage.keyboard.down("ArrowDown");
    await cameraPage.waitForTimeout(600);
    await cameraPage.keyboard.up("ArrowDown");
    assert.equal(await cameraPage.locator("#coordinates").textContent(), southEdge,
      "south world boundary prevents further movement");
    const edgeVisibility = await cameraPage.evaluate(() => {
      const sceneRect = document.querySelector("#scene").getBoundingClientRect();
      const playerRect = document.querySelector("#player").getBoundingClientRect();
      return playerRect.right <= sceneRect.right + 2 && playerRect.bottom <= sceneRect.bottom + 2;
    });
    assert.ok(edgeVisibility, "camera keeps the player visible at the east and south world edges");
    assert.deepEqual(cameraErrors, [], "camera and world-boundary regression runs without browser errors");
    await cameraPage.close();

    // Resize across desktop viewports without changing world coordinates.
    const initialWorldPosition = await page.locator("#coordinates").textContent();
    for (const size of [{ width: 1920, height: 1080 }, { width: 800, height: 600 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(size);
      await page.waitForFunction(() => {
        const viewport = document.querySelector("#scene");
        const scale = Math.min(2, devicePixelRatio * Math.max(1, viewport.clientWidth / 1200));
        const sceneCanvas = document.querySelector("#scene-canvas");
        const visionCanvas = document.querySelector("#vision-canvas");
        return sceneCanvas.width === Math.round(1600 * scale) &&
          sceneCanvas.height === Math.round(1000 * scale) &&
          visionCanvas.width === Math.round(1600 * devicePixelRatio) &&
          visionCanvas.height === Math.round(1000 * devicePixelRatio);
      });
      const resizeMetrics = await page.evaluate(() => {
        const viewport = document.querySelector("#scene").getBoundingClientRect();
        const player = document.querySelector("#player").getBoundingClientRect();
        return {
          coordinates: document.querySelector("#coordinates").textContent,
          playerVisible: player.right > viewport.left && player.left < viewport.right &&
            player.bottom > viewport.top && player.top < viewport.bottom,
          sceneWidth: document.querySelector("#scene-canvas").width,
          visionWidth: document.querySelector("#vision-canvas").width
        };
      });
      assert.equal(resizeMetrics.coordinates, initialWorldPosition, "resizing preserves world coordinates");
      assert.ok(resizeMetrics.playerVisible, "player remains visible after viewport resize");
      assert.ok(resizeMetrics.sceneWidth > 0 && resizeMetrics.visionWidth > 0, "render canvases retain valid backing sizes");
      const [playerX, playerY] = initialWorldPosition.split("·").map((part) =>
        Number(part.replace(/[XY]/g, "").trim()));
      const playerLightAlpha = await sampleVisionAlpha(page, playerX, playerY + 36);
      assert.ok(playerLightAlpha < 40,
        `player light remains transparent after viewport resize at ${size.width}x${size.height} (alpha=${playerLightAlpha})`);
    }

    // Verify canvas backing stores at a high-DPI device scale factor.
    const highDprContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 2
    });
    const highDprPage = await highDprContext.newPage();
    highDprPage.on("pageerror", (error) => pageErrors.push(error.message));
    highDprPage.on("console", (message) => {
      if (message.type() === "error") pageErrors.push(message.text());
    });
    await highDprPage.goto(`http://127.0.0.1:${address.port}${pagesBasePath}`, { waitUntil: "networkidle" });
    await highDprPage.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await highDprPage.locator("#start-button").click();
    await highDprPage.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await highDprPage.waitForFunction(() => {
      const sceneCanvas = document.querySelector("#scene-canvas");
      const visionCanvas = document.querySelector("#vision-canvas");
      return sceneCanvas.width === 3200 && visionCanvas.width === 3200;
    }, null, { timeout: 3000 });
    const highDprMetrics = await highDprPage.evaluate(() => ({
      dpr: devicePixelRatio,
      sceneWidth: document.querySelector("#scene-canvas").width,
      visionWidth: document.querySelector("#vision-canvas").width
    }));
    assert.equal(highDprMetrics.dpr, 2, "high-DPI browser context uses DPR 2");
    assert.equal(highDprMetrics.sceneWidth, 3200, "scene canvas scales correctly at DPR 2");
    assert.equal(highDprMetrics.visionWidth, 3200, "vision canvas scales correctly at DPR 2");
    const highDprLightAlpha = await sampleVisionAlpha(highDprPage, 180, 216);
    assert.ok(highDprLightAlpha < 40,
      `player light remains transparent with DPR 2 (alpha=${highDprLightAlpha})`);
    await highDprContext.close();

    const initial = await page.locator("#coordinates").textContent();
    assert.match(initial, /X 180 · Y 180/, "new game starts at the expected position");

    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(450);
    await page.keyboard.up("ArrowRight");
    await waitForCoordinateChange(page, initial);

    await page.keyboard.press("t");
    await page.waitForFunction(() => !document.querySelector("#quest-panel").hidden);
    await page.keyboard.press("t");
    await page.waitForFunction(() => document.querySelector("#quest-panel").hidden);

    await page.keyboard.press("e");
    await page.waitForFunction(() => !document.querySelector("#inventory-panel").hidden);
    await page.keyboard.press("e");
    await page.waitForFunction(() => document.querySelector("#inventory-panel").hidden);

    // Verify that a solid wall blocks movement while its tangent remains traversable.
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(1500);
    await page.keyboard.up("ArrowDown");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(2500);
    await page.keyboard.up("ArrowRight");
    const wallStop = await page.locator("#coordinates").textContent();
    const wallX = Number(wallStop.split("·")[0].replace("X", "").trim());
    assert.ok(wallX > 550 && wallX < 610, `vertical wall blocks movement at its boundary (x=${wallX})`);
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(400);
    await page.keyboard.up("ArrowDown");
    const wallSlide = await page.locator("#coordinates").textContent();
    const slideY = Number(wallSlide.split("·")[1].replace("Y", "").trim());
    assert.ok(slideY > 475, "movement can slide along the wall without sticking");
    // Reset to a clean test run so the checkpoint test has a deterministic start.
    await page.locator("#back-to-title").click();
    await page.waitForFunction(() => !document.querySelector("#title-screen").hidden);
    await page.reload({ waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("unwritten-world-exploration-save-v2"));
    await page.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await page.locator("#start-button").click();
    await page.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(500);
    await page.keyboard.up("ArrowDown");
    await page.evaluate(() => {
      window.__originalStorageSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function () { throw new Error("simulated storage quota failure"); };
    });
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    assert.ok(await page.evaluate(() => localStorage.getItem("unwritten-world-exploration-checkpoint-v1") === null),
      "failed checkpoint writes do not create a checkpoint");
    assert.ok(await page.locator("#checkpoint").evaluate((node) => !node.classList.contains("is-active")),
      "failed checkpoint writes do not falsely activate the checkpoint");
    await page.evaluate(() => { Storage.prototype.setItem = window.__originalStorageSetItem; delete window.__originalStorageSetItem; });
    await page.keyboard.press("f");
    await page.waitForFunction(() => document.querySelector("#dialogue-panel").hidden);
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    const checkpoint = await page.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-checkpoint-v1") || "null"
    ));
    assert.ok(checkpoint && checkpoint.checkpointActive, "checkpoint interaction persists a checkpoint snapshot");

    await page.keyboard.press("f");
    await page.evaluate(() => {
      const key = "unwritten-world-exploration-checkpoint-v1";
      const savedCheckpoint = JSON.parse(localStorage.getItem(key));
      savedCheckpoint.stats = { health: 100, oxygen: 100 };
      localStorage.setItem(key, JSON.stringify(savedCheckpoint));
      window.setPlayerStat("hunger", 25);
    });
    await page.keyboard.press("e");
    await page.waitForFunction(() => !document.querySelector("#inventory-panel").hidden);
    await page.evaluate(() => window.setPlayerStat("health", 0));
    await page.waitForFunction(() => !document.querySelector("#death-panel").hidden);
    assert.ok(await page.locator("#inventory-panel").evaluate((panel) => panel.hidden),
      "death closes full-screen inventory so the game-over controls remain accessible");
    await page.locator("#respawn-button").click();
    await page.waitForFunction(() => document.querySelector("#death-panel").hidden);
    await page.keyboard.press("e");
    await page.waitForFunction(() => !document.querySelector("#inventory-panel").hidden);
    assert.equal(await page.locator("#stat-hunger-value").textContent(), "100 / 100",
      "missing stats in an older checkpoint default safely instead of retaining stale hunger");
    await page.keyboard.press("e");
    await page.waitForFunction(() => document.querySelector("#inventory-panel").hidden);
    await page.waitForFunction((checkpointY) => {
      const match = document.querySelector("#coordinates")?.textContent?.match(/Y (\d+)/);
      return match && Math.abs(Number(match[1]) - checkpointY) <= 2;
    }, Math.round(checkpoint.y), { timeout: 3000 });

    await page.locator("#back-to-title").click();
    await page.waitForFunction(() => !document.querySelector("#title-screen").hidden);
    await page.evaluate(() => {
      const key = "unwritten-world-exploration-save-v2";
      const save = JSON.parse(localStorage.getItem(key));
      save.inventoryOpen = true;
      localStorage.setItem(key, JSON.stringify(save));
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await page.locator("#start-button").click();
    await page.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await page.waitForFunction((checkpointY) => {
      const match = document.querySelector("#coordinates")?.textContent?.match(/Y (\d+)/);
      return match && Math.abs(Number(match[1]) - checkpointY) <= 2;
    }, Math.round(checkpoint.y), { timeout: 3000 });
    assert.ok(await page.locator("#inventory-panel").evaluate((panel) => panel.hidden),
      "session-only inventory overlay does not reopen after loading a save");

    await page.evaluate(() => {
      window.setPlayerStat("health", 50);
      window.setPlayerStat("oxygen", 40);
    });
    await page.locator("#back-to-title").click();
    await page.waitForFunction(() => !document.querySelector("#title-screen").hidden);
    await page.reload({ waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("unwritten-world-exploration-save-v2"));
    await page.waitForFunction(() => !document.querySelector("#start-button").disabled);
    await page.locator("#start-button").click();
    await page.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    assert.ok(await page.evaluate(() => localStorage.getItem("unwritten-world-exploration-checkpoint-v1") === null),
      "starting a fresh game clears a stale checkpoint");
    await page.keyboard.press("e");
    await page.waitForFunction(() => !document.querySelector("#inventory-panel").hidden);
    const resetStats = await page.evaluate(() => ({
      health: document.querySelector("#stat-health-value").textContent,
      oxygen: document.querySelector("#stat-oxygen-value").textContent,
      wallet: document.querySelector("#inventory-wallet-balance").textContent
    }));
    assert.equal(resetStats.health, "100 / 100", "fresh game resets health");
    assert.equal(resetStats.oxygen, "100.0 / 100", "fresh game resets oxygen");
    assert.equal(resetStats.wallet, "$100", "fresh game resets wallet");

    // Merchant purchase, wallet deduction, inventory stacking, and persistence.
    await page.keyboard.press("e");
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(3100);
    await page.keyboard.up("ArrowDown");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(1450);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.querySelector("#market-panel").hidden);
    await page.locator(".market-buy-button").first().click();
    await page.locator(".market-buy-button").first().click();
    await page.waitForFunction(() => document.querySelector("#market-balance").textContent === "$70");
    const purchaseSave = await page.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(purchaseSave.walletBalance, 70, "market purchases deduct the correct total");
    assert.equal(purchaseSave.inventoryQuantities.market_ration, 2, "purchased items stack in inventory");
    await page.keyboard.press("f");
    await page.waitForFunction(() => document.querySelector("#market-panel").hidden);
    await page.keyboard.press("e");
    await page.waitForFunction(() => !document.querySelector("#inventory-panel").hidden);
    await page.locator('[data-inventory-filter="food"]').click();
    const rationSlot = page.locator("#inventory-grid .inventory-slot").filter({ hasText: "旅行乾糧" });
    assert.equal(await rationSlot.count(), 1, "purchased food appears in the correct inventory category");
    assert.match(await rationSlot.textContent(), /×2/, "inventory displays the stacked quantity");
    await page.keyboard.press("e");

    // Measurement switch opens the gate; crossing the gate advances the quest.
    await page.keyboard.down("ArrowUp");
    await page.waitForTimeout(900);
    await page.keyboard.up("ArrowUp");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(1450);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(900);
    await page.keyboard.up("ArrowDown");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(720);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.querySelector("#dialogue-panel").hidden);
    const gateSave = await page.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(gateSave.gateOpen, true, "measurement switch opens the gate");
    await page.keyboard.press("f");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(400);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.down("ArrowUp");
    await page.waitForTimeout(1400);
    await page.keyboard.up("ArrowUp");
    await page.waitForFunction(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    )?.gateCrossed === true);
    const crossedSave = await page.evaluate(() => JSON.parse(
      localStorage.getItem("unwritten-world-exploration-save-v2")
    ));
    assert.equal(crossedSave.gateCrossed, true, "crossing the open gate advances and saves the quest");

    // Keep the main cave traversal independent of the separate closed-gate test.
    // Enter the C-shaped cave through its open mouth and test inner-arc sliding.
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(600);
    await page.keyboard.up("ArrowDown");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(1250);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.down("ArrowUp");
    await page.waitForTimeout(720);
    await page.keyboard.up("ArrowUp");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(1600);
    await page.keyboard.up("ArrowRight");
    const caveStop = await page.locator("#coordinates").textContent();
    const caveX = Number(caveStop.split("·")[0].replace("X", "").trim());
    const caveStopY = Number(caveStop.split("·")[1].replace("Y", "").trim());
    assert.ok(caveX > 1350 && caveX < 1425, `curved cave wall blocks entry into solid rock (x=${caveX})`);
    try {
      await holdUntil(page, "ArrowDown", (previousY) => {
        const value = document.querySelector("#coordinates")?.textContent || "";
        const currentY = Number(value.split("·")[1]?.replace("Y", "").trim());
        return Number.isFinite(currentY) && currentY > previousY + 10;
      }, 1500, caveStopY);
    } catch (error) {
      const position = await page.locator("#coordinates").textContent();
      throw new Error(`cave inner-arc slide made no downward progress from ${caveStop}; current=${position}; ${error.message}`);
    }
    const caveSlide = await page.locator("#coordinates").textContent();
    const caveSlideX = Number(caveSlide.split("·")[0].replace("X", "").trim());
    const caveSlideY = Number(caveSlide.split("·")[1].replace("Y", "").trim());
    assert.ok(caveSlideY > caveStopY + 10 && caveSlideX < 1425,
      `character slides along cave inner arc: before=${caveStop}, after=${caveSlide}`);

    // Sustain movement along the inner arc, then reverse direction along the
    // same boundary. This catches short one-step passes that still stick later.
    try {
      await holdUntil(page, "ArrowDown", (previousY) => {
        const value = document.querySelector("#coordinates")?.textContent || "";
        const currentY = Number(value.split("·")[1]?.replace("Y", "").trim());
        return Number.isFinite(currentY) && currentY > previousY + 35;
      }, 3000, caveSlideY);
    } catch (error) {
      const position = await page.locator("#coordinates").textContent();
      throw new Error(`cave inner-arc sustained slide stalled: start=Y ${caveSlideY}; current=${position}; ${error.message}`);
    }
    const caveLongSlide = await page.locator("#coordinates").textContent();
    const caveLongX = Number(caveLongSlide.split("·")[0].replace("X", "").trim());
    const caveLongY = Number(caveLongSlide.split("·")[1].replace("Y", "").trim());
    assert.ok(caveLongY > caveSlideY + 35 && caveLongX < 1425,
      `character sustains movement along the curved inner wall: ${caveSlide} -> ${caveLongSlide}`);

    // At the lower bend, the wall turns almost horizontal. Downward input
    // should stop at the rock boundary; leftward input should then follow the
    // curve instead of treating the bend as a dead end.
    await page.keyboard.down("ArrowDown");
    await page.waitForTimeout(500);
    await page.keyboard.up("ArrowDown");
    const caveBendStart = await page.locator("#coordinates").textContent();
    const caveBendStartX = Number(caveBendStart.split("·")[0].replace("X", "").trim());
    try {
      await holdUntil(page, "ArrowLeft", (previousX) => {
        const value = document.querySelector("#coordinates")?.textContent || "";
        const currentX = Number(value.split("·")[0]?.replace("X", "").trim());
        return Number.isFinite(currentX) && currentX < previousX - 20;
      }, 2500, caveBendStartX);
    } catch (error) {
      const position = await page.locator("#coordinates").textContent();
      throw new Error(`cave lower-bend tangent slide stalled: start=${caveBendStart}; current=${position}; ${error.message}`);
    }
    const caveBendSlide = await page.locator("#coordinates").textContent();
    const caveBendX = Number(caveBendSlide.split("·")[0].replace("X", "").trim());
    assert.ok(caveBendX < caveBendStartX - 20,
      `character follows the lower cave bend: ${caveBendStart} -> ${caveBendSlide}`);
    try {
      await holdUntil(page, "ArrowUp", (previousY) => {
        const value = document.querySelector("#coordinates")?.textContent || "";
        const currentY = Number(value.split("·")[1]?.replace("Y", "").trim());
        return Number.isFinite(currentY) && currentY < previousY - 35;
      }, 3000, caveLongY);
    } catch (error) {
      const position = await page.locator("#coordinates").textContent();
      throw new Error(`cave inner-arc reverse slide stalled: start=Y ${caveLongY}; current=${position}; ${error.message}`);
    }
    const caveReverse = await page.locator("#coordinates").textContent();
    const caveReverseX = Number(caveReverse.split("·")[0].replace("X", "").trim());
    const caveReverseY = Number(caveReverse.split("·")[1].replace("Y", "").trim());
    assert.ok(caveReverseY < caveLongY - 35 && caveReverseX < 1425,
      `character reverses direction without sticking to the curved inner wall: ${caveLongSlide} -> ${caveReverse}`);
    await page.keyboard.down("ArrowUp");
    await page.waitForTimeout(250);
    await page.keyboard.up("ArrowUp");
    await page.keyboard.down("ArrowLeft");
    await page.waitForTimeout(1600);
    await page.keyboard.up("ArrowLeft");
    // Follow the cave's lower-left curve diagonally through the west-facing mouth.
    await page.keyboard.down("ArrowDown");
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(100);
    await page.keyboard.up("ArrowDown");
    await page.keyboard.up("ArrowRight");
    await page.keyboard.down("ArrowDown");
    await page.keyboard.down("ArrowLeft");
    await page.waitForTimeout(350);
    await page.keyboard.up("ArrowDown");
    await page.keyboard.up("ArrowLeft");
    await page.keyboard.down("ArrowDown");
    await page.keyboard.down("ArrowLeft");
    await page.waitForFunction(() => {
      const value = document.querySelector("#coordinates")?.textContent || "";
      const x = Number(value.split("·")[0]?.replace("X", "").trim());
      const y = Number(value.split("·")[1]?.replace("Y", "").trim());
      return Number.isFinite(x) && Number.isFinite(y) && x < 1090 && y > 480;
    }, null, { timeout: 2500 });
    await page.keyboard.up("ArrowDown");
    await page.keyboard.up("ArrowLeft");
    const caveExit = await page.locator("#coordinates").textContent();
    const caveExitX = Number(caveExit.split("·")[0].replace("X", "").trim());
    const caveExitY = Number(caveExit.split("·")[1].replace("Y", "").trim());
    assert.ok(caveExitX < 1090 && caveExitY > 480,
      `character can leave through the curved cave mouth: ${caveExit}`);
    // Enter the actual water polygon; do not infer diving from the oxygen bar alone.
    await page.keyboard.down("ArrowDown");
    let enteredWater = false;
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(250);
      const status = await page.locator("#status-message").textContent();
      if (status.includes("已進入測試水域")) { enteredWater = true; break; }
    }
    await page.keyboard.up("ArrowDown");
    const waterEntryDiagnostics = await page.evaluate(() => ({
      coordinates: document.querySelector("#coordinates").textContent,
      status: document.querySelector("#status-message").textContent
    }));
    assert.ok(enteredWater, `player should enter the water polygon: ${JSON.stringify(waterEntryDiagnostics)}`);

    // Underwater oxygen drains continuously and begins recovering after leaving water.
    await page.evaluate(() => window.setPlayerStat("oxygen", 50));
    await page.waitForTimeout(1200);
    const underwaterValue = Number.parseFloat(await page.locator("#stat-oxygen-value").textContent());
    assert.ok(underwaterValue < 50, `oxygen should drain underwater: value=${underwaterValue}`);

    await page.keyboard.down("ArrowUp");
    let leftWater = false;
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(250);
      const status = await page.locator("#status-message").textContent();
      if (status.includes("已離開測試水域")) { leftWater = true; break; }
    }
    await page.keyboard.up("ArrowUp");
    const oxygenExitDiagnostics = await page.evaluate(() => ({
      coordinates: document.querySelector("#coordinates").textContent,
      status: document.querySelector("#status-message").textContent
    }));
    assert.ok(leftWater, `player should leave the water polygon: ${JSON.stringify(oxygenExitDiagnostics)}`);
    await page.waitForTimeout(1000);
    const landOxygen = Number.parseFloat(await page.locator("#stat-oxygen-value").textContent());
    assert.ok(landOxygen > underwaterValue,
      `oxygen should recover on land: underwater=${underwaterValue}, land=${landOxygen}, state=${JSON.stringify(oxygenExitDiagnostics)}`);

    // Re-enter the water with critically low oxygen and verify oxygen depletion
    // triggers the same death/respawn flow as other lethal test conditions.
    await page.keyboard.down("ArrowDown");
    await page.waitForFunction(() =>
      document.querySelector("#status-message")?.textContent.includes("已進入測試水域"),
      null, { timeout: 4000 });
    await page.keyboard.up("ArrowDown");
    await page.evaluate(() => window.setPlayerStat("oxygen", 1));
    await page.waitForFunction(() => !document.querySelector("#death-panel").hidden,
      null, { timeout: 2500 });
    assert.ok(await page.locator("#death-panel").isVisible(),
      "oxygen depletion underwater triggers the death overlay");
    await page.locator("#respawn-button").click();
    await page.waitForFunction(() => document.querySelector("#death-panel").hidden);
    assert.equal(await page.locator("#stat-oxygen-value").textContent(), "100.0 / 100",
      "respawning after oxygen depletion restores oxygen");

    assert.equal(await page.evaluate(() => Boolean(window.__gamePerf)), false,
      "performance instrumentation remains disabled during normal play");

    // Opt-in diagnostics must expose phase-level vision/shadow timings without
    // changing the normal gameplay path or producing browser errors.
    const perfPage = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    const perfPageErrors = [];
    perfPage.on("pageerror", (error) => perfPageErrors.push(error.message));
    perfPage.on("console", (message) => {
      if (message.type() === "error") perfPageErrors.push(message.text());
    });
    await perfPage.goto(`http://127.0.0.1:${address.port}${pagesBasePath}?perf=1`, { waitUntil: "networkidle" });
    await perfPage.waitForFunction(() => {
      const button = document.querySelector("#start-button");
      return button && !button.disabled && Boolean(window.__gamePerf?.enabled);
    }, null, { timeout: 10000 });
    await perfPage.locator("#start-button").click();
    await perfPage.waitForFunction(() => !document.querySelector("#game-screen").hidden);
    await perfPage.keyboard.down("ArrowRight");
    await perfPage.waitForFunction(() => {
      const monitor = document.querySelector("#game-performance-monitor")?.textContent || "";
      return monitor.includes("Vision phases (avg / max ms)") && /raycast: \d/.test(monitor);
    }, null, { timeout: 3000 });
    const perfDiagnostics = await perfPage.evaluate(() => ({
      monitor: document.querySelector("#game-performance-monitor")?.textContent || "",
      snapshot: window.__gamePerf?.snapshot()
    }));
    assert.ok(perfDiagnostics.snapshot?.frames?.length >= 10,
      "opt-in recorder keeps individual frame records in its rolling buffer");
    const latestFrame = perfDiagnostics.snapshot.frames[perfDiagnostics.snapshot.frames.length - 1];
    assert.ok(Number.isFinite(latestFrame.frameWorkMs) && latestFrame.frameWorkMs >= 0,
      "each frame record includes JavaScript frame work time");
    assert.ok(Number.isFinite(latestFrame.frameIntervalMs) && latestFrame.frameIntervalMs > 0,
      "each frame record includes the interval between animation frames");
    assert.ok(Number.isFinite(latestFrame.timings.drawVision) && latestFrame.timings.drawVision > 0,
      "each moving frame captures drawVision timing");
    assert.ok(perfDiagnostics.snapshot.inputEvents.some((event) =>
      event.type === "keydown" && event.key === "ArrowRight" && event.accepted === true),
    "input history records accepted keyboard input with timestamps");
    assert.equal(perfDiagnostics.snapshot.recording.windowMs, 120000,
      "the rolling frame recorder is configured for a 120-second window");
    assert.ok(perfDiagnostics.monitor.includes("Vision phases (avg / max ms)"),
      "opt-in monitor displays phase-level vision timings");
    assert.ok(!perfDiagnostics.monitor.includes("raycast: --"),
      "phase timings are sampled during active movement, not an idle window");
    assert.ok(!perfDiagnostics.monitor.includes("FPS(avg): --"),
      "frame interval sampling warms up before the first performance report");
    const frameSampleLine = perfDiagnostics.monitor.split("\n")
      .find((line) => line.startsWith("Frame samples: "));
    const frameSampleCount = Number(frameSampleLine?.slice("Frame samples: ".length));
    assert.ok(Number.isInteger(frameSampleCount) && frameSampleCount > 0,
      "performance monitor reports the number of frame samples behind its averages");
    const frameStats = perfDiagnostics.snapshot?.frameStats;
    assert.ok(frameStats?.sampleCount >= 10,
      `frame statistics include a useful warm-up sample (count=${frameStats?.sampleCount})`);
    assert.ok(Number.isFinite(frameStats.averageMs) && frameStats.averageMs > 0,
      "frame average is a finite positive duration");
    assert.ok(Number.isFinite(frameStats.p95Ms) && frameStats.p95Ms >= frameStats.averageMs * 0.5,
      "P95 frame duration is finite and based on the nearest-rank percentile");
    assert.ok(frameStats.maxMs >= frameStats.p95Ms,
      "maximum frame duration is not below the P95 duration");
    await perfPage.keyboard.up("ArrowRight");
    for (const phase of ["geometry", "raycast", "mask-feather", "shadow-projection", "shadow-composite"]) {
      assert.ok(perfDiagnostics.monitor.includes(phase), `performance monitor includes ${phase} timing`);
    }
    assert.ok(perfDiagnostics.snapshot?.counters?.lastRayCount > 0,
      "performance snapshot records the vision ray count");
    assert.ok(perfDiagnostics.snapshot?.counters?.lastObstacleCount > 0,
      "performance snapshot records active occluders");
    assert.equal(
      perfDiagnostics.snapshot?.counters?.visionGeometryBuilds,
      perfDiagnostics.snapshot?.counters?.lastObstacleCount,
      "static vision geometry is built once per loaded occluder"
    );
    assert.ok(perfDiagnostics.snapshot?.counters?.visionGeometryCacheHits > 0,
      "player movement reuses cached vision rings and vertices instead of rebuilding them");
    assert.ok(perfDiagnostics.snapshot?.counters?.lastRayPolygonChecks > 0,
      "performance snapshot records exact polygon ray checks");
    assert.ok(perfDiagnostics.snapshot?.counters?.lastShadowPolygonCount > 0,
      "performance snapshot records projected shadow polygons");
    assert.equal(
      perfDiagnostics.snapshot?.counters?.lastShadowPolygonCount,
      perfDiagnostics.snapshot?.counters?.lastVertexCount,
      "every active occluder vertex contributes one projected shadow polygon"
    );
    assert.ok(perfDiagnostics.snapshot?.visionPhases?.raycast?.averageMs > 0,
      "performance snapshot preserves the latest completed raycast sample");
    assert.ok(perfDiagnostics.snapshot?.timings?.drawVision?.averageMs > 0,
      "performance snapshot preserves the latest drawVision sample");
    const downloadPromise = perfPage.waitForEvent("download");
    await perfPage.locator("#game-performance-export").click();
    const performanceDownload = await downloadPromise;
    assert.match(performanceDownload.suggestedFilename(), /^game-performance-.*\.json$/,
      "performance toolbar exports a timestamped JSON file");
    const performanceDownloadPath = await performanceDownload.path();
    const exportedPerformance = JSON.parse(fs.readFileSync(performanceDownloadPath, "utf8"));
    assert.equal(exportedPerformance.format, "the-unwritten-world-performance-log",
      "export contains the documented performance log format");
    assert.ok(exportedPerformance.frames.length >= 10,
      "exported JSON contains the rolling per-frame records");
    assert.ok(exportedPerformance.inputEvents.some((event) =>
      event.type === "keydown" && event.key === "ArrowRight"),
    "exported JSON includes input event history");

    let uploadedPerformanceLog = null;
    await perfPage.route("https://github.com/login/oauth/authorize**", async (route) => {
      const authorization = new URL(route.request().url());
      const callback = new URL(authorization.searchParams.get("redirect_uri"));
      callback.searchParams.set("code", "mock-github-authorization-code");
      callback.searchParams.set("state", authorization.searchParams.get("state"));
      await route.fulfill({ status: 302, headers: { location: callback.toString() } });
    });
    await perfPage.route("https://github.com/login/oauth/access_token", async (route) => {
      const requestBody = new URLSearchParams(route.request().postData() || "");
      if (requestBody.get("code") !== "mock-github-authorization-code" ||
          !requestBody.get("code_verifier") || !requestBody.get("client_id")) {
        await route.fulfill({ status: 400, contentType: "application/json",
          body: JSON.stringify({ error: "invalid_request" }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        access_token: "mock-github-app-user-token", refresh_token: "mock-github-refresh-token",
        expires_in: 28800, refresh_token_expires_in: 15897600, token_type: "bearer"
      }) });
    });
    await perfPage.route("https://api.github.com/repos/Isekaitw/the-unwritten-world/contents/performance-logs/**",
      async (route) => {
        const request = route.request();
        assert.equal(request.method(), "PUT", "performance logs are created with a non-overwriting PUT");
        assert.equal(request.headers()["authorization"], "Bearer mock-github-app-user-token",
          "upload uses the authorized GitHub App user token");
        const body = request.postDataJSON();
        uploadedPerformanceLog = JSON.parse(Buffer.from(body.content, "base64").toString("utf8"));
        assert.equal(body.branch, "main", "performance log uploads target the main branch");
        await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({
          content: { path: request.url().split("/contents/")[1], html_url: "https://github.com/Isekaitw/the-unwritten-world/blob/main/performance-logs/mock.json" },
          commit: { sha: "mock-upload-commit" }
        }) });
      });
    await perfPage.locator("#game-performance-github-client-id").fill("Iv1.mock-client-id");
    await perfPage.locator("#game-performance-github-connect").click();
    await perfPage.waitForFunction(() =>
      localStorage.getItem("uw-perf-github-access-token") === "mock-github-app-user-token" &&
      document.querySelector("#game-performance-github-status")?.textContent.includes("已授權"),
      null, { timeout: 5000 });
    await perfPage.locator("#game-performance-github-upload").click();
    await perfPage.waitForFunction(() =>
      document.querySelector("#game-performance-github-status")?.textContent.includes("上傳成功"),
      null, { timeout: 5000 });
    assert.ok(uploadedPerformanceLog?.frames?.length >= 10,
      "GitHub upload contains the rolling per-frame JSON records");
    assert.ok(uploadedPerformanceLog?.inputEvents?.some((event) =>
      event.type === "keydown" && event.key === "ArrowRight"),
    "GitHub upload preserves input event history");
    assert.ok(await perfPage.locator("#game-performance-github-file-link").isVisible(),
      "successful upload exposes the exact GitHub file link");
    assert.deepEqual(perfPageErrors, [], "opt-in performance diagnostics run without browser errors");
    console.log("Opt-in performance diagnostics (headless CI only):\\n" + perfDiagnostics.monitor);
    await perfPage.close();

    assert.deepEqual(pageErrors, [], "the game runs without uncaught browser or console errors");
    console.log("Browser smoke regression: PASS");
    console.log(JSON.stringify({
      start: "PASS",
      keyboardMovement: "PASS",
      questAndInventory: "PASS",
      checkpointPersistence: "PASS",
      deathAndRespawn: "PASS",
      saveReload: "PASS",
      browserErrors: pageErrors.length
    }, null, 2));
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
