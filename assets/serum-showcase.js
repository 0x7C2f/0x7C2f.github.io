/* ── 0x7C2f × SerumUI Showcase Runtime ──
   Faithful vanilla implementations of:
   - dither_grid (Bayer 4×4 / 8×8 ordered dither, horizon/glow/aurora, pointer glow + ripples)
   - comet_card (spring-physics 3D tilt, 17.5° rotateDepth, 20px translateDepth, radial glare)
   - live clock, header scroll hairline, category filters, and command palette */

(function () {
  "use strict";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ── 1. Sticky Header Scroll Hairline ─────────────────────────── */
  const header = document.querySelector("header.top");
  if (header) {
    const syncScroll = () => header.classList.toggle("scrolled", window.scrollY > 12);
    syncScroll();
    window.addEventListener("scroll", syncScroll, { passive: true });
  }

  /* ── 2. Live Clock ────────────────────────────────────────────── */
  const clockEl = document.getElementById("top-clock");
  if (clockEl) {
    const tickClock = () => {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, "0");
      const mm = String(now.getMinutes()).padStart(2, "0");
      const ss = String(now.getSeconds()).padStart(2, "0");
      clockEl.textContent = `${hh}:${mm}:${ss}`;
    };
    tickClock();
    setInterval(tickClock, 1000);
  }

  /* ── 3. SerumUI Dither Grid Engine ────────────────────────────── */
  function initDither() {
    const canvas = document.getElementById("dither-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const hero = canvas.closest(".hero") || canvas.parentElement;
    const patBtns = Array.from(document.querySelectorAll("[data-dither-pat]"));
    const matBtns = Array.from(document.querySelectorAll("[data-dither-mat]"));
    const readout = document.getElementById("dither-readout");

    const LAT = new Float32Array(256 * 256);
    let seed = 0x9e3779b9;
    for (let i = 0; i < LAT.length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      LAT[i] = ((seed >>> 0) % 100000) / 100000;
    }

    function hv(x, y) {
      return LAT[(x & 255) + ((y & 255) << 8)];
    }

    function vnoise(x, y) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      let fx = x - ix;
      let fy = y - iy;
      fx = fx * fx * (3 - 2 * fx);
      fy = fy * fy * (3 - 2 * fy);
      const a = hv(ix, iy);
      const b = hv(ix + 1, iy);
      const c = hv(ix, iy + 1);
      const d = hv(ix + 1, iy + 1);
      return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
    }

    function fbm(x, y) {
      let sum = 0;
      let amp = 0.5;
      let norm = 0;
      for (let i = 0; i < 3; i++) {
        sum += amp * vnoise(x, y);
        norm += amp;
        const nx = (0.8 * x - 0.6 * y) * 2 + 11.7;
        const ny = (0.6 * x + 0.8 * y) * 2 + 11.7;
        x = nx;
        y = ny;
        amp *= 0.5;
      }
      return sum / norm;
    }

    function smoothstep(a, b, x) {
      const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return u * u * (3 - 2 * u);
    }

    function bayerTable(M) {
      const table = new Float32Array(M * M);
      const levels = M === 8 ? 3 : 2;
      const cells = M * M;
      for (let y = 0; y < M; y++) {
        for (let x = 0; x < M; x++) {
          let cx = x;
          let cy = y;
          let sum = 0;
          let weight = cells * 0.25;
          for (let i = 0; i < levels; i++) {
            const bx = cx % 2;
            const by = cy % 2;
            sum += weight * ((2 * bx + 3 * by) % 4);
            cx = Math.floor(cx * 0.5);
            cy = Math.floor(cy * 0.5);
            weight *= 0.25;
          }
          table[y * M + x] = (sum + 0.5) / cells;
        }
      }
      return table;
    }

    const BAYER4 = bayerTable(4);
    const BAYER8 = bayerTable(8);

    // 24-step SerumUI crimson ramp
    const ramp = [];
    const stops = [
      [0x7a, 0x2e, 0x2b],
      [0xe8, 0x60, 0x5b],
      [0xff, 0xb4, 0xa8],
    ];
    for (let i = 0; i < 24; i++) {
      const f = i / 23;
      const seg = f < 0.5 ? 0 : 1;
      const u = f < 0.5 ? f * 2 : (f - 0.5) * 2;
      const c = stops[seg];
      const n = stops[seg + 1];
      const r = Math.round(c[0] + (n[0] - c[0]) * u);
      const g = Math.round(c[1] + (n[1] - c[1]) * u);
      const b = Math.round(c[2] + (n[2] - c[2]) * u);
      ramp.push(`rgb(${r},${g},${b})`);
    }

    const CW = 240;
    const CH = 104;
    const CELL = 4;
    const FW = CW * CELL;
    const FH = CH * CELL;
    canvas.width = FW;
    canvas.height = FH;

    const vals = new Float32Array(CW * CH);
    const haloTmp = new Float32Array(CW * CH);
    const halo = new Float32Array(CW * CH);

    let pat = "horizon";
    let matrix = 8;
    let t = 10.0;
    let px = -999;
    let py = -999;
    let pOn = 0;
    const ripples = [];

    function fieldValue(uvX, uvY, fx, fy) {
      if (pat === "glow") {
        const cx = 0.5 * FW + Math.sin(t * 0.21) * 0.05 * FW;
        const cy = 0.5 * FH + Math.cos(t * 0.17) * 0.05 * FH;
        const r = 0.55 * Math.min(FW, FH);
        const d = Math.hypot(fx - cx, fy - cy) / r;
        const n = fbm(fx / 170 + t * 0.05, fy / 170 - t * 0.04);
        return Math.exp(-1.55 * d * d) * (0.78 + 0.45 * n) + 0.14 * n * Math.exp(-d);
      }
      if (pat === "aurora") {
        const sway = fbm(fx / 600, t * 0.05);
        const d = uvY - (0.48 + 0.35 * (sway - 0.5));
        const curtain = d > 0 ? Math.exp(-d * 3.8) : Math.exp(d * 20.0);
        const rays = fbm(fx / 70 + sway * 6.0, fy / 900 - t * 0.08);
        const shimmer = fbm(fx / 40 - t * 0.05, 3.0);
        return curtain * (0.28 + 0.72 * smoothstep(0.3, 0.75, rays)) * (0.62 + 0.5 * shimmer);
      }
      // horizon
      const r = Math.max(Math.min(FW * 0.42, FH * 0.85), 110);
      const dx = (fx - 0.5 * FW) / (1.35 * r);
      const dy = (fy - -0.15 * r) / r;
      const wobble = fbm(Math.atan2(dy, dx) * 1.8, t * 0.04) - 0.5;
      const rim = Math.hypot(dx, dy) * (1.0 + 0.14 * wobble);
      const sun = Math.exp(-3.1 * Math.max(rim - 0.44, 0.0)) * 0.82;
      const h = fy / r;
      const drift = (fbm(fx / 320, t * 0.03) - 0.5) * 2.4;
      const band = 0.5 + 0.5 * Math.sin(Math.log(1.0 + 7.0 * h) * 8.0 - t * 0.45 + drift);
      const haze = smoothstep(0.25, 0.95, band) * Math.exp(-1.9 * h) * 0.5;
      const ground = Math.exp(-fy / 24.0) * 0.34;
      const sides = smoothstep(0.0, 0.18, uvX) * (1 - smoothstep(0.82, 1.0, uvX));
      return (sun * (1.0 + haze) + haze * 0.35 + ground) * sides * (1.0 + 0.04 * Math.sin(t * 0.4));
    }

    function updateReadout(extra) {
      if (!readout) return;
      const fpsLabel = reducedMotion ? "static" : "30 fps";
      readout.textContent = extra || `${pat} · matrix ${matrix}×${matrix} · ${fpsLabel}`;
    }

    function drawFrame() {
      ctx.fillStyle = "#08090d";
      ctx.fillRect(0, 0, FW, FH);

      for (let gy = 0; gy < CH; gy++) {
        const uvY = 1 - (gy + 0.5) / CH;
        const fy = uvY * FH;
        const row = gy * CW;
        for (let gx = 0; gx < CW; gx++) {
          const uvX = (gx + 0.5) / CW;
          vals[row + gx] = fieldValue(uvX, uvY, uvX * FW, fy);
        }
      }

      // Separable box blur (radius 3 cells) for the bloom/halo term
      for (let y = 0; y < CH; y++) {
        const row = y * CW;
        for (let x = 0; x < CW; x++) {
          let sum = 0;
          let count = 0;
          for (let k = -3; k <= 3; k++) {
            const xx = x + k;
            if (xx >= 0 && xx < CW) {
              sum += vals[row + xx];
              count++;
            }
          }
          haloTmp[row + x] = sum / count;
        }
      }
      for (let y = 0; y < CH; y++) {
        const row = y * CW;
        for (let x = 0; x < CW; x++) {
          let sum = 0;
          let count = 0;
          for (let k = -3; k <= 3; k++) {
            const yy = y + k;
            if (yy >= 0 && yy < CH) {
              sum += haloTmp[yy * CW + x];
              count++;
            }
          }
          halo[row + x] = sum / count;
        }
      }

      const bayer = matrix === 4 ? BAYER4 : BAYER8;
      const intensity = 0.86;
      const cxScreen = px;
      const cyScreen = FH - py;

      for (let gy = 0; gy < CH; gy++) {
        const row = gy * CW;
        const by = (gy % matrix) * matrix;
        for (let gx = 0; gx < CW; gx++) {
          const idx = row + gx;
          let v = vals[idx] + 0.55 * halo[idx] * 0.6;
          const over = Math.max(v - 0.85, 0);
          v = Math.min(v, 0.85) + over / (1 + 4 * over);
          v = Math.max(0, Math.min(1, v * intensity));

          if (pOn) {
            const dx = (gx + 0.5) * CELL - cxScreen;
            const dy = (gy + 0.5) * CELL - cyScreen;
            const glow = Math.exp(-(dx * dx + dy * dy) / 7600);
            v = Math.min(v + glow * (0.42 + 0.5 * v), 1);
          }

          if (ripples.length) {
            for (let ri = 0; ri < ripples.length; ri++) {
              const rp = ripples[ri];
              const age = t - rp.birth;
              if (age > 1.8) continue;
              const dist = Math.hypot((gx + 0.5) * CELL - rp.x, (gy + 0.5) * CELL - rp.y);
              const rad = age * 300;
              const ring = Math.exp(-Math.pow((dist - rad) / 28, 2)) * (1 - age / 1.8);
              v = Math.min(1, v + ring * 0.72);
            }
          }

          v = Math.max(v - 0.025, 0) / 0.975;
          const threshold = bayer[by + (gx % matrix)];
          if (v > threshold) {
            const lvl = Math.min(23, Math.floor(v * 24));
            ctx.fillStyle = ramp[lvl];
            const sz = v > 0.74 ? 4 : v > 0.28 ? 3 : 2;
            const off = (4 - sz) * 0.5;
            ctx.fillRect(gx * CELL + off, gy * CELL + off, sz, sz);
          }
        }
      }
    }

    hero.addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      px = ((e.clientX - r.left) / r.width) * FW;
      py = FH - ((e.clientY - r.top) / r.height) * FH;
      pOn = 1;
      if (reducedMotion) drawFrame();
    });

    hero.addEventListener("pointerleave", () => {
      pOn = 0;
      px = -999;
      py = -999;
    });

    canvas.addEventListener("pointerdown", (e) => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const rx = ((e.clientX - r.left) / r.width) * FW;
      const ry = ((e.clientY - r.top) / r.height) * FH;
      ripples.push({ x: rx, y: ry, birth: t });
      if (ripples.length > 3) ripples.shift();
      updateReadout(`${pat} · ripple pulse emitted`);
      setTimeout(() => updateReadout(), 1400);
    });

    patBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        pat = btn.dataset.ditherPat;
        patBtns.forEach((b) => {
          const on = b === btn;
          b.classList.toggle("is-on", on);
          b.setAttribute("aria-pressed", on ? "true" : "false");
        });
        updateReadout();
        drawFrame();
      });
    });

    matBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        matrix = Number(btn.dataset.ditherMat);
        matBtns.forEach((b) => {
          const on = b === btn;
          b.classList.toggle("is-on", on);
          b.setAttribute("aria-pressed", on ? "true" : "false");
        });
        updateReadout();
        drawFrame();
      });
    });

    updateReadout();
    drawFrame();

    if (!reducedMotion) {
      let last = performance.now();
      setInterval(() => {
        const now = performance.now();
        t += Math.min(0.1, (now - last) / 1000);
        last = now;
        // Prune expired ripples
        while (ripples.length && t - ripples[0].birth > 1.85) ripples.shift();
        drawFrame();
      }, 1000 / 30);
    }
  }

  /* ── 4. SerumUI Comet Card Spring Physics ─────────────────────── */
  function initCometCards() {
    const cards = Array.from(document.querySelectorAll("[data-comet]"));
    if (!cards.length || reducedMotion) return;

    cards.forEach((card) => {
      const glare = card.querySelector("[data-glare]");
      let x = 0, y = 0, vx = 0, vy = 0, s = 0, vs = 0;
      let tx = 0, ty = 0, ts = 0;
      let hovering = false;
      let raf = 0;
      let lastT = 0;

      function render() {
        const rotateX = y * 35;      // [-17.5, 17.5]
        const rotateY = -x * 35;     // [17.5, -17.5]
        const translateX = x * 40;   // [-20, 20]
        const translateY = -y * 40;  // [20, -20]
        const scale = 1 + s;
        card.style.transform =
          `translate3d(${translateX.toFixed(2)}px,${translateY.toFixed(2)}px,0) ` +
          `rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) ` +
          `scale(${scale.toFixed(4)})`;

        if (glare) {
          const gx = Math.max(0, Math.min(100, (x + 0.5) * 100));
          const gy = Math.max(0, Math.min(100, (y + 0.5) * 100));
          glare.style.background =
            `radial-gradient(circle at ${gx.toFixed(1)}% ${gy.toFixed(1)}%, ` +
            `rgba(255,255,255,0.85) 0%, rgba(255,255,255,0.35) 22%, transparent 65%)`;
        }
      }

      function step(now) {
        raf = 0;
        const dt = Math.min(0.04, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;
        const k = 180; // stiffness
        const c = 22;  // damping
        const sub = Math.max(1, Math.ceil(dt / (1 / 120)));
        const h = dt / sub;
        for (let i = 0; i < sub; i++) {
          vx += (-k * (x - tx) - c * vx) * h;
          vy += (-k * (y - ty) - c * vy) * h;
          vs += (-k * (s - ts) - c * vs) * h;
          x += vx * h;
          y += vy * h;
          s += vs * h;
        }
        render();
        const resting =
          Math.abs(x - tx) < 0.0004 &&
          Math.abs(y - ty) < 0.0004 &&
          Math.abs(s - ts) < 0.0004 &&
          Math.abs(vx) < 0.0008 &&
          Math.abs(vy) < 0.0008 &&
          Math.abs(vs) < 0.0008;
        if (!resting || hovering) {
          raf = requestAnimationFrame(step);
        } else {
          x = tx;
          y = ty;
          s = ts;
          render();
        }
      }

      function wake() {
        if (!raf) {
          lastT = performance.now();
          raf = requestAnimationFrame(step);
        }
      }

      card.addEventListener("pointerenter", () => {
        hovering = true;
        ts = 0.04;
        wake();
      });

      card.addEventListener("pointermove", (e) => {
        const r = card.getBoundingClientRect();
        if (!r.width || !r.height) return;
        tx = (e.clientX - r.left) / r.width - 0.5;
        ty = (e.clientY - r.top) / r.height - 0.5;
        wake();
      });

      card.addEventListener("pointerleave", () => {
        hovering = false;
        tx = 0;
        ty = 0;
        ts = 0;
        wake();
      });
    });
  }

  /* ── 5. Category Filters ──────────────────────────────────────── */
  function initFilters() {
    const pills = Array.from(document.querySelectorAll("[data-filter]"));
    const stages = Array.from(document.querySelectorAll(".rv-comet-stage[data-cat]"));
    if (!pills.length || !stages.length) return;

    pills.forEach((pill) => {
      pill.addEventListener("click", () => {
        const target = pill.dataset.filter;
        pills.forEach((p) => {
          const on = p === pill;
          p.classList.toggle("is-on", on);
          p.setAttribute("aria-pressed", on ? "true" : "false");
        });
        stages.forEach((stage) => {
          const cats = (stage.dataset.cat || "").split(/\s+/);
          const show = target === "all" || cats.includes(target);
          stage.classList.toggle("is-hidden", !show);
        });
      });
    });
  }

  /* ── 6. Command Palette (/ or Ctrl/Cmd+K) ─────────────────────── */
  function initCommandPalette() {
    const backdrop = document.getElementById("cmd-backdrop");
    const input = document.getElementById("cmd-input");
    const list = document.getElementById("cmd-list");
    const trigger = document.getElementById("cmd-trigger");
    if (!backdrop || !input || !list) return;

    const items = [
      { title: "Bloodshell", meta: "project · blood", url: "https://github.com/0x7C2f/bloodshell" },
      { title: "Bansible", meta: "project · blood", url: "https://github.com/0x7C2f/bansible" },
      { title: "Doppler Localization Simulator", meta: "interactive · physics", url: "/doppler-curve-localization-simulator/" },
      { title: "Fluid Visualizer", meta: "interactive · webgl", url: "/fluid-visualizer/" },
      { title: "Jules Enhancement Suite", meta: "project · javascript", url: "https://github.com/0x7C2f/Jules-Enhancement-Suite" },
      { title: "MCP Servers Index", meta: "guide · api", url: "/mcp-usage-guide/" },
      { title: "Blog & Guides", meta: "site · /blog/", url: "/blog/" },
      { title: "PDF Library", meta: "site · /files/", url: "/files/" },
      { title: "About 0x7C2f", meta: "site · /about/", url: "/about/" },
      { title: "MCP Servers JSON", meta: "endpoint · json", url: "/api/mcp-servers.json" },
      { title: "Classic Startpage", meta: "site · /startpage/", url: "/startpage/" },
      { title: "GitHub Profile", meta: "external · github", url: "https://github.com/0x7C2f" },
    ];

    let selectedIdx = 0;

    function render(query) {
      const q = query.trim().toLowerCase();
      const matched = items.filter(
        (item) =>
          !q ||
          item.title.toLowerCase().includes(q) ||
          item.meta.toLowerCase().includes(q)
      );

      if (q) {
        matched.push({
          title: `Search DuckDuckGo for “${query.trim()}”`,
          meta: "web search",
          url: `https://duckduckgo.com/?q=${encodeURIComponent(query.trim())}`,
        });
      }

      if (selectedIdx >= matched.length) selectedIdx = 0;
      list.innerHTML = "";
      matched.forEach((item, idx) => {
        const li = document.createElement("li");
        li.className = "cmd-item";
        const a = document.createElement("a");
        a.href = item.url;
        if (idx === selectedIdx) a.classList.add("is-selected");
        const title = document.createElement("span");
        title.className = "cmd-item-title";
        title.textContent = item.title;
        const meta = document.createElement("span");
        meta.className = "cmd-item-meta";
        meta.textContent = item.meta;
        a.appendChild(title);
        a.appendChild(meta);
        li.appendChild(a);
        list.appendChild(li);
      });
    }

    function open() {
      backdrop.hidden = false;
      input.value = "";
      selectedIdx = 0;
      render("");
      input.focus();
    }

    function close() {
      backdrop.hidden = true;
    }

    if (trigger) trigger.addEventListener("click", open);

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });

    input.addEventListener("input", () => {
      selectedIdx = 0;
      render(input.value);
    });

    input.addEventListener("keydown", (e) => {
      const links = Array.from(list.querySelectorAll("a"));
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!links.length) return;
        selectedIdx = (selectedIdx + 1) % links.length;
        render(input.value);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!links.length) return;
        selectedIdx = (selectedIdx - 1 + links.length) % links.length;
        render(input.value);
      } else if (e.key === "Enter" && links[selectedIdx]) {
        e.preventDefault();
        window.location.href = links[selectedIdx].href;
      }
    });

    document.addEventListener("keydown", (e) => {
      const active = document.activeElement;
      const inField = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA");
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        backdrop.hidden ? open() : close();
      } else if (e.key === "/" && !inField && backdrop.hidden) {
        e.preventDefault();
        open();
      } else if (e.key === "Escape" && !backdrop.hidden) {
        close();
      }
    });
  }

  initDither();
  initCometCards();
  initFilters();
  initCommandPalette();
})();
