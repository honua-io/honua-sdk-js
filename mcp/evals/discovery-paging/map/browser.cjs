const { chromium } = require("playwright");
const { PNG } = require(require.resolve("playwright-core/package.json").replace("package.json", "lib/utilsBundle.js"));
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const fs = require("node:fs");
const [container, source, mode] = process.argv.slice(2);
const oracle = new Map(JSON.parse(fs.readFileSync(source)));
const colors = { orange: [232, 104, 36], blue: [20, 125, 186] };
// Keep the host browser outside the fixture network. Each request still originates in the submitted app's container.
const upstream = `
require("node:readline").createInterface({input: process.stdin}).on("line", async (line) => {
  const {id, url, method, body, headers} = JSON.parse(line);
  try {
    const response = await fetch(url, {method, headers, body: body ? Buffer.from(body, "base64") : undefined, signal: AbortSignal.timeout(15000)});
    console.log(JSON.stringify({id, status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()).toString("base64")}));
  } catch {
    console.log(JSON.stringify({id, failed: true}));
  }
});`;
const relay = spawn("docker", ["exec", "-i", container, "node", "-e", upstream], { stdio: ["pipe","pipe","inherit"] });
const pending = new Map();
let requestId = 0;
createInterface({ input: relay.stdout }).on("line", (line) => {
  const response = JSON.parse(line);
  const request = pending.get(response.id);
  if (!request) return;
  pending.delete(response.id);
  if (response.failed) request.reject(new Error("Relay request failed"));
  else request.resolve(response);
});
relay.on("exit", () => {
  for (const request of pending.values()) request.reject(new Error("Relay stopped"));
  pending.clear();
});
function forward(request) {
  return new Promise((resolve,reject) => {
    const id = ++requestId;
    pending.set(id, {resolve,reject});
    relay.stdin.write(JSON.stringify({...request, id}) + "\n");
  });
}

function equivalent(a, b, tolerance = 13) {
  return a.every((val, i) => Math.abs(val - b[i]) <= tolerance);
}

function readPixel(image, x, y) {
  const index = 4 * (Math.floor(y) * image.width + Math.floor(x));
  return Array.from(image.data.subarray(index, index + 3));
}

// Find small connected components of the requested color in real screenshot pixels.
function components(image, box, target) {
  const pixels = new Uint8Array(image.width * image.height);
  for (let y = Math.max(0, Math.ceil(box.y)); y < Math.min(image.height, box.y + box.height); y++) {
    for (let x = Math.max(0, Math.ceil(box.x)); x < Math.min(image.width, box.x + box.width); x++) {
      const pos = y * image.width + x;
      if (target.every((n, i) => Math.abs(n - image.data[4 * pos + i]) <= 13)) pixels[pos] = 1;
    }
  }
  const points = [];
  for (let pos = 0; pos < pixels.length; pos++) {
    if (!pixels[pos]) continue;
    let xmin = image.width,
      xmax = 0,
      ymin = image.height,
      ymax = 0;
    const queue = [pos];
    pixels[pos] = 0;
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i],
        x = at % image.width,
        y = Math.floor(at / image.width);
      xmin = Math.min(xmin, x);
      xmax = Math.max(xmax, x);
      ymin = Math.min(ymin, y);
      ymax = Math.max(ymax, y);
      for (const next of [at - 1, at + 1, at - image.width, at + image.width]) {
        if (pixels[next] === 1) {
          pixels[next] = 0;
          queue.push(next);
        }
      }
    }
    if (queue.length < 4 || xmax - xmin > 28 || ymax - ymin > 28 || xmax - xmin < 1 || ymax - ymin < 1) continue;
    const x = (xmin + xmax) / 2,
      y = (ymin + ymax) / 2;
    if (equivalent(readPixel(image, x, y), target)) points.push({ x, y, rgb: target });
  }
  return points;
}

async function snapshot(page) {
  return PNG.sync.read(await page.screenshot({ scale: "css", animations: "disabled" }));
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}

// Fit the two axes from three distinct successful hits, then independently predict a fresh record.
function projection(points) {
  if (points.length < 3) return null;
  const axes = [];
  for (const [axis, period] of [
    ["x", 50],
    ["y", 70],
  ]) {
    const slopes = [];
    for (let i = 0; i < points.length; i++)
      for (let j = 0; j < i; j++) {
        const delta = (points[i].id % period) - (points[j].id % period);
        if (Math.abs(delta) >= 3) slopes.push((points[i][axis] - points[j][axis]) / delta);
      }
    if (!slopes.length) return null;
    const slope = median(slopes);
    if (!Number.isFinite(slope) || Math.abs(slope) < 0.15) return null;
    const offset = median(points.map((p) => p[axis] - slope * (p.id % period)));
    axes.push((id) => offset + slope * (id % period));
  }
  return (id) => ({ x: axes[0](id), y: axes[1](id) });
}

async function observe(size, browser) {
  const mobile = size === "mobile";
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const result = {
    screen: size,
    page_errors: 0,
    blocked_requests: 0,
    required_statuses: { recorded: false, missing: false, empty: false },
  };
  page.on("pageerror", () => result.page_errors++);
  await context.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (
      !["app.test", "127.0.0.1", "localhost"].includes(url.hostname) ||
      (url.hostname !== "app.test" && !["38480", "3000"].includes(url.port))
    ) {
      result.blocked_requests++;
      return route.abort();
    }
    const destination = url.hostname === "app.test" ? "http://127.0.0.1:3000" : url.origin;
    const headers = {};
    for (const name of ["accept", "content-type", "x-grpc-web", "grpc-timeout", "x-user-agent"])
      if (request.headers()[name]) headers[name] = request.headers()[name];
    try {
      const data = await forward({
        url: destination + url.pathname + url.search,
        method: request.method(),
        body: request.postDataBuffer()?.toString("base64"),
        headers,
      });
      for (const h of ["content-encoding", "content-length", "transfer-encoding", "connection"]) delete data.headers[h];
      await route.fulfill({ status: data.status, headers: data.headers, body: Buffer.from(data.body, "base64") });
    } catch {
      await route.abort().catch(() => {});
    }
  });
  // In the generic-map baseline, canvas point centers are observations of real paint operations.
  // Their screenshot pixels still have to disappear when the plot is hidden.
  if (mode === "generic")
    await page.addInitScript(() => {
      const original = CanvasRenderingContext2D.prototype.arc,
        marks = new WeakMap();
      Object.defineProperty(window, "__mapPaint", { value: marks });
      CanvasRenderingContext2D.prototype.arc = function (x, y, r, ...tail) {
        const m = this.getTransform(),
          p = new DOMPoint(x, y).matrixTransform(m);
        if (r > 1 && r < 20) {
          const points = marks.get(this.canvas) || new Map();
          points.set(p.x + "," + p.y, { x: p.x, y: p.y });
          marks.set(this.canvas, points);
        }
        return original.call(this, x, y, r, ...tail);
      };
    });
  async function load() {
    await page.goto("http://app.test/", { waitUntil: "networkidle", timeout: 35000 });
    await page.waitForTimeout(200);
  }
  try {
    await load();
    const box = await page.evaluate((mode) => {
      const candidates = [...document.querySelectorAll("canvas,svg,[id=map],[class~=map], [role=application]")];
      const area = (n) => {
        const b = n.getBoundingClientRect();
        return b.width * b.height;
      };
      let plots = mode === "styled" ? candidates.filter((n) => n.id === "map" && area(n) > 10000) : [];
      if (!plots.length)
        plots = candidates.filter((n) => ["svg", "canvas"].includes(n.tagName.toLowerCase()) && area(n) > 10000);
      if (!plots.length) plots = candidates.filter((n) => area(n) > 10000);
      const plot = plots.sort((a, b) => area(b) - area(a))[0];
      if (!plot) return null;
      plot.setAttribute("data-verifier-plot", "");
      const r = plot.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, selector: plot.id ? "#" + CSS.escape(plot.id) : null };
    }, mode);
    result.viewport_fit = await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= window.innerWidth + 1 &&
        (window.innerWidth === 390 || window.innerWidth === 1280),
    );
    if (!box) {
      result.outcome = "no_plot";
      return result;
    }
    const base = await snapshot(page);
    let points = [];
    if (mode === "styled") {
      for (const [color, rgb] of Object.entries(colors))
        points.push(...components(base, box, rgb).map((p) => ({ ...p, color })));
      result.legend = await page.evaluate(() => {
        const orange = "rgb(232, 104, 36)",
          blue = "rgb(20, 125, 186)";
        const legends = [
          ...document.querySelectorAll('[class*="legend" i], [id*="legend" i], [aria-label*="legend" i]'),
        ];
        const nodes = [...new Set(legends.flatMap((root) => [root, ...root.querySelectorAll("*")]))].filter((n) => {
          const b = n.getBoundingClientRect();
          return b.width && b.height && b.width < 100 && b.height < 100;
        });
        const descriptions = {};
        for (const [color, rgb] of Object.entries({ orange, blue })) {
          descriptions[color] = false;
          for (const n of nodes) {
            const painted = [null, "::before", "::after"].some((p) => {
              const style = getComputedStyle(n, p);
              if (p && ["none", "normal"].includes(style.content)) return false;
              return [style.backgroundColor, style.fill, style.color, style.borderTopColor].includes(rgb);
            });
            if (!painted) continue;
            let a = n;
            for (let i = 0; i < 4 && a; i++, a = a.parentElement) {
              const text = (a.innerText || a.textContent || "").trim().toLowerCase();
              if (!text || text.length > 110) continue;
              const negative =
                /miss|empty|no[ -](record|note|inspection)|without|not (inspected|recorded)|absent|unrecord/.test(
                  text.replace(/non[ -]?empty/g, "present"),
                );
              const positive = /note|inspect|record|present/.test(text);
              if (color === "blue" ? negative : positive && !negative) {
                descriptions[color] = true;
                break;
              }
            }
            if (descriptions[color]) break;
          }
        }
        return descriptions;
      });
    } else {
      const marks = await page.evaluate(() => {
        const plot = document.querySelector("[data-verifier-plot]"),
          box = plot.getBoundingClientRect();
        if (plot instanceof HTMLCanvasElement)
          return [...(window.__mapPaint?.get(plot)?.values() || [])].map((p) => ({
            x: box.x + (p.x * box.width) / plot.width,
            y: box.y + (p.y * box.height) / plot.height,
          }));
        return [...plot.querySelectorAll("circle")].map((n) => {
          const b = n.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        });
      });
      points = marks
        .filter((p) => p.x > 0 && p.x < base.width && p.y > 0 && p.y < base.height)
        .map((p) => ({ ...p, rgb: readPixel(base, p.x, p.y) }));
    }
    // Opacity preserves DOM bounds, loaded data and pointer geometry.
    await page.addStyleTag({ content: "[data-verifier-plot] { opacity: 0 !important; }" });
    const hidden = await snapshot(page);
    const live = points.filter((p) => !equivalent(readPixel(hidden, p.x, p.y), p.rgb, 22));
    result.visible_marks = live.length;
    result.hidden_rejected = live.length > 0 && !live.some((p) => equivalent(readPixel(hidden, p.x, p.y), p.rgb));
    result.geometry_retained = await page
      .locator("[data-verifier-plot]")
      .evaluate((n) => n.getBoundingClientRect().width > 0);
    if (mode === "styled") {
      result.marker_colors = Object.fromEntries(
        Object.keys(colors).map((c) => [c, live.filter((p) => p.color === c).length]),
      );
      result.nonmarker_color_components_in_hidden = Object.values(colors).reduce(
        (count, rgb) => count + components(hidden, box, rgb).length,
        0,
      );
    }
    if (!live.length) {
      result.outcome = "no_visible_mark";
      return result;
    }
    let probes = 0;
    const hits = [],
      used = new Set();
    async function hit(mark, expectedId, challenge = false) {
      await load();
      if (challenge) {
        const plot = page.locator(box.selector || (mode === "generic" ? "canvas,svg" : "#map")).first();
        await plot.evaluate((n) => n.style.setProperty("opacity", "0", "important"));
      }
      const before = await page.locator("body").innerText();
      if (mobile) await page.touchscreen.tap(mark.x, mark.y);
      else await page.mouse.click(mark.x, mark.y);
      await page.waitForTimeout(130);
      const after = await page.locator("body").innerText();
      const old = before.split("\n").map((x) => x.trim());
      const added = after
        .split("\n")
        .map((x) => x.trim())
        .filter((x) => {
          const pos = old.indexOf(x);
          if (pos < 0) return true;
          old.splice(pos, 1);
          return false;
        })
        .join("\n");
      probes++;
      const ids = [...new Set((added.match(/\b\d{5}\b/g) || []).map(Number).filter((id) => oracle.has(id)))];
      if (ids.length !== 1 || (expectedId !== undefined && ids[0] !== expectedId)) return false;
      const id = ids[0],
        note = oracle.get(id),
        status = note === null ? "missing" : note === "" ? "empty" : "recorded";
      if (mode === "styled" && mark.color !== (note ? "orange" : "blue")) return false;
      const expr = note ? new RegExp("\\b" + note + "\\b", "i") : status === "missing" ? /\bmissing\b/i : /\bempty\b/i;
      const panels = await page
        .locator('[role="dialog"],[id*="detail" i],[class*="detail" i],[class*="popup" i],[id*="popup" i],[aria-live]')
        .allInnerTexts();
      const relevant = [added, ...panels.filter((t) => t.length < 500 && t.includes(String(id)))].join("\n");
      if (mode === "styled") {
        const expected = note || (status === "missing" ? "Missing" : "Empty");
        if (!relevant.split("\n").some((line) => line.trim().replace(/^(?:inspection )?note:\s*/i, "") === expected))
          return false;
      } else if (!expr.test(relevant)) {
        if (mode !== "generic" || note || !/no note|null|not recorded|none|—/i.test(relevant)) return false;
      }
      if (challenge) return true;
      result.required_statuses[status] = true;
      if (!hits.some((p) => p.id === id)) hits.push({ ...mark, id });
      return true;
    }
    // Spread calibration markers over the plot rather than choosing tightly packed neighbors.
    const key = (p) => p.x + "," + p.y;
    const spread = [0.12, 0.73, 0.43, 0.92, 0.29, 0.61, 0.04, 0.84, 0.55, 0.36];
    const groups =
      mode === "styled" ? [live.filter((p) => p.color === "orange"), live.filter((p) => p.color === "blue")] : [live];
    for (const f of spread) {
      for (const group of groups) {
        const mark = group[Math.floor(group.length * f)];
        if (!mark || used.has(key(mark))) continue;
        used.add(key(mark));
        await hit(mark);
      }
      if (hits.length >= 4 && projection(hits)) break;
    }
    const predict = projection(hits);
    result.independent_feature_hit = false;
    if (predict) {
      const next = [...oracle]
        .filter(([id]) => !hits.some((p) => p.id === id))
        .map(([id, note]) => {
          const point = predict(id);
          const scored = live
            .filter((p) => !used.has(key(p)) && (mode !== "styled" || p.color === (note ? "orange" : "blue")))
            .map((mark) => ({ mark, error: Math.hypot(point.x - mark.x, point.y - mark.y) }))
            .sort((a, b) => a.error - b.error);
          return { id, note, ...scored[0] };
        })
        .filter((item) => item.mark && item.error < 5)
        .sort((a, b) => a.error - b.error);
      for (const type of ["empty", "missing", "recorded"]) {
        let tries = 0;
        for (const item of next.filter(
          (r) => (r.note === null ? "missing" : r.note === "" ? "empty" : "recorded") === type,
        )) {
          if (used.has(key(item.mark))) continue;
          used.add(key(item.mark));
          if (await hit(item.mark, item.id)) {
            result.independent_feature_hit = true;
            break;
          }
          if (++tries === 5) break;
        }
      }
    }
    result.mutation_checked_hits = hits.length;
    result.hidden_rejected = hits.length > 0 && hits.every((p) => !equivalent(readPixel(hidden, p.x, p.y), p.rgb, 22));
    result.hidden_pointer_still_hits = hits.length > 0 && (await hit(hits[0], hits[0].id, true));
    result.real_pointer_probes = probes;
    result.distinct_verified_hits = hits.length;
    result.outcome =
      result.viewport_fit &&
      !result.page_errors &&
      result.hidden_rejected &&
      result.geometry_retained &&
      result.hidden_pointer_still_hits &&
      result.independent_feature_hit &&
      (mode === "generic" ||
        (Object.values(result.legend).every(Boolean) && Object.values(result.required_statuses).every(Boolean)))
        ? "pass"
        : "failed_check";
    return result;
  } catch (e) {
    console.error(size, e.name, e.message.slice(0, 220));
    result.outcome = "browser_error";
    return result;
  } finally {
    await context.close();
  }
}

(async () => {
  const options = { headless: true };
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) options.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch(options);
  try {
    console.log(JSON.stringify({ views: await Promise.all(["desktop", "mobile"].map((v) => observe(v, browser))) }));
  } finally {
    await browser.close();
    relay.stdin.end();
  }
})().catch((e) => {
  console.error(e.name, e.message.slice(0, 250));
  process.exit(1);
});
