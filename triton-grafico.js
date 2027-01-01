/* Gráficos SVG sencillos a partir del contrato JSON que entrega la IA.
   2D: {"x":[-5,5],"y":[-5,5],"curvas":[{"expr":"x^2","nombre":"f(x)"}],
        "puntos":[{"x":1,"y":2,"nombre":"A"}],"segmentos":[{"de":[0,0],"a":[1,2]}]}
   3D: basta con que puntos o segmentos traigan una tercera coordenada (z). */
(() => {
  "use strict";

  const W = 420, H = 300, PAD = 26, LIMIT = 1000;
  const COLORS = ["#0369A1", "#B4232A", "#15803D"];
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&", "<": "<", ">": ">", '"': """, "'": "&#39;" }[ch]));
  const num = (v) => (v !== null && v !== "" && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= LIMIT ? Number(v) : null);
  const label = (v) => String(v ?? "").trim().slice(0, 24);
  const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
  const vector = (v) => {
    const out = list(v, 3).map(num);
    return out.length >= 2 && out.every((n) => n !== null) ? out : null;
  };

  /** Limpia el contrato. Devuelve null si no hay nada que dibujar. */
  function clean(raw) {
    if (!raw || typeof raw !== "object") return null;
    const points = list(raw.puntos, 12).map((p) => {
      const v = p && vector(p.z === undefined ? [p.x, p.y] : [p.x, p.y, p.z]);
      return v ? { v, name: label(p.nombre) } : null;
    }).filter(Boolean);
    const segments = list(raw.segmentos, 12).map((s) => {
      const from = s && vector(s.de), to = s && vector(s.a);
      return from && to ? { from, to, name: label(s.nombre) } : null;
    }).filter(Boolean);
    const curves = list(raw.curvas, 3).map((c) => {
      const expr = String(c?.expr || "").slice(0, 100);
      return window.TritonMath.curve(expr) ? { expr, name: label(c.nombre) } : null;
    }).filter(Boolean);
    if (!points.length && !segments.length && !curves.length) return null;
    const range = (r) => {
      const v = vector(r);
      return v && v[0] < v[1] ? [v[0], v[1]] : null;
    };
    return { x: range(raw.x), y: range(raw.y), points, segments, curves };
  }

  // Rango que incluye el cero y todos los datos, con un margen.
  function fit(values) {
    const min = Math.min(0, ...values), max = Math.max(0, ...values);
    const gap = (max - min) * 0.15 || 5;
    return [min - gap, max + gap];
  }

  const line = (a, b, color, width, extra = "") =>
    `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${color}" stroke-width="${width}"${extra}/>`;
  const write = (at, content, color = "#52627A", anchor = "start") =>
    `<text x="${at[0].toFixed(1)}" y="${at[1].toFixed(1)}" fill="${color}" text-anchor="${anchor}">${esc(content)}</text>`;
  const dot = (at) => `<circle cx="${at[0].toFixed(1)}" cy="${at[1].toFixed(1)}" r="4.5" fill="#B4232A"/>`;
  const coords = (p) => `${p.name}(${p.v.join(", ")})`;

  function computeRanges(g) {
    const all = [...g.points.map((p) => p.v), ...g.segments.flatMap((s) => [s.from, s.to])];
    const xr = g.x || (all.length ? fit(all.map((v) => v[0])) : [-5, 5]);
    let yr = g.y;
    if (!yr) {
      const ys = all.map((v) => v[1]);
      for (const c of g.curves) {
        const f = window.TritonMath.curve(c.expr);
        for (let i = 0; i <= 40; i++) {
          const y = f(xr[0] + (i / 40) * (xr[1] - xr[0]));
          if (Number.isFinite(y) && Math.abs(y) <= 50) ys.push(y);
        }
      }
      yr = ys.length ? fit(ys) : [-5, 5];
    }
    return { xr, yr };
  }

  function flat(g) {
    const { xr, yr } = computeRanges(g);
    const sx = (x) => PAD + ((x - xr[0]) / (xr[1] - xr[0])) * (W - 2 * PAD);
    const sy = (y) => H - PAD - ((y - yr[0]) / (yr[1] - yr[0])) * (H - 2 * PAD);
    const at = (v) => [sx(v[0]), sy(v[1])];
    const step = (r) => {
      const rough = (r[1] - r[0]) / 8, base = 10 ** Math.floor(Math.log10(rough));
      return base * [1, 2, 5, 10].find((m) => m * base >= rough);
    };
    const ticks = (r) => {
      const s = step(r), out = [];
      for (let v = Math.ceil(r[0] / s) * s; v <= r[1] + s / 1000; v += s) out.push(Number(v.toFixed(6)));
      return out;
    };
    const axisX = Math.min(Math.max(sy(0), PAD), H - PAD);
    const axisY = Math.min(Math.max(sx(0), PAD), W - PAD);
    let out = "";
    for (const x of ticks(xr)) out += line([sx(x), PAD], [sx(x), H - PAD], "#DCE3EC", 1) + (x ? write([sx(x), axisX + 13], x, "#52627A", "middle") : "");
    for (const y of ticks(yr)) out += line([PAD, sy(y)], [W - PAD, sy(y)], "#DCE3EC", 1) + (y ? write([axisY - 5, sy(y) + 4], y, "#52627A", "end") : "");
    out += line([PAD, axisX], [W - PAD, axisX], "#1D2B45", 1.5) + line([axisY, PAD], [axisY, H - PAD], "#1D2B45", 1.5) +
      write([W - PAD + 8, axisX + 4], "x") + write([axisY, PAD - 8], "y", "#52627A", "middle");

    g.curves.forEach((c, k) => {
      const f = window.TritonMath.curve(c.expr);
      let d = "", pen = false, last = 0;
      for (let i = 0; i <= 320; i++) {
        const x = xr[0] + (i / 320) * (xr[1] - xr[0]), y = f(x);
        // Se corta el trazo fuera del cuadro o en un salto (asíntotas).
        if (!Number.isFinite(y) || y < yr[0] || y > yr[1] || (pen && Math.abs(y - last) > (yr[1] - yr[0]) / 2)) { pen = false; continue; }
        d += `${pen ? "L" : "M"}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`;
        pen = true;
        last = y;
      }
      out += `<path d="${d}" fill="none" stroke="${COLORS[k]}" stroke-width="2.5"/>` +
        write([W - 4, 14 + k * 15], c.name || "y = " + c.expr, COLORS[k], "end");
    });
    for (const s of g.segments) {
      out += line(at(s.from), at(s.to), "#15803D", 2.5);
      if (s.name) out += write([(sx(s.from[0]) + sx(s.to[0])) / 2 + 6, (sy(s.from[1]) + sy(s.to[1])) / 2 - 6], s.name, "#15803D");
    }
    for (const p of g.points) out += dot(at(p.v)) + write([sx(p.v[0]) + 7, sy(p.v[1]) - 7], coords(p), "#1D2B45");
    return { html: out, xr, yr };
  }

  // Vista isométrica: x hacia abajo a la izquierda, y a la derecha, z arriba.
  function space(g) {
    const vectors = [...g.points.map((p) => p.v), ...g.segments.flatMap((s) => [s.from, s.to])];
    const size = Math.max(1, ...vectors.flat().map(Math.abs)) * 1.2;
    const project = (x, y, z = 0) => [y - x * 0.6, -z + x * 0.45];
    const scale = (H / 2 - PAD) / size;
    const at = (v) => {
      const [u, w] = project(...v);
      return [W / 2 + u * scale * 0.95, H / 2 + w * scale * 0.95];
    };
    let out = "";
    [["x", [size, 0, 0]], ["y", [0, size, 0]], ["z", [0, 0, size]]].forEach(([name, end]) => {
      out += line(at([0, 0, 0]), at(end), "#1D2B45", 1.5) + write(at(end.map((v) => v * 1.1)), name);
    });
    for (const s of g.segments) out += line(at(s.from), at(s.to), "#15803D", 2.5);
    for (const p of g.points) {
      const [x, y, z = 0] = p.v;
      // Guías punteadas para ver la posición en el espacio.
      for (const [a, b] of [[[0, 0, 0], [x, 0, 0]], [[x, 0, 0], [x, y, 0]], [[x, y, 0], [x, y, z]]]) {
        out += line(at(a), at(b), "#8B98AC", 1.2, ' stroke-dasharray="4 4"');
      }
      const here = at(p.v);
      out += dot(here) + write([here[0] + 7, here[1] - 7], coords(p), "#1D2B45");
    }
    return out;
  }

  function svg(graph, extraPoints) {
    const g = graph && clean(graph);
    if (!g) return "";
    // Incorporar puntos interactivos (overrides de posición o puntos nuevos)
    if (Array.isArray(extraPoints)) {
      for (const ep of extraPoints.slice(0, 20)) {
        const x = num(ep.x), y = num(ep.y);
        if (x === null || y === null) continue;
        const name = label(ep.name || "P");
        const existing = g.points.find((p) => p.name === name);
        if (existing) {
          existing.v = [x, y];
        } else {
          g.points.push({ v: [x, y], name });
        }
      }
    }
    const three = [...g.points.map((p) => p.v), ...g.segments.flatMap((s) => [s.from, s.to])].some((v) => v.length === 3);
    const names = [...g.curves.map((c) => c.name || c.expr), ...g.points.map(coords)].join(", ");
    let attrs = `class="t-graph" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc("Gráfico: " + names)}"`;
    let inner;
    if (three) {
      inner = space(g);
    } else {
      const { html, xr, yr } = flat(g);
      inner = html;
      attrs += ` data-xr0="${xr[0]}" data-xr1="${xr[1]}" data-yr0="${yr[0]}" data-yr1="${yr[1]}"`;
    }
    return `<svg ${attrs}>${inner}</svg>`;
  }

  /** Hace el SVG interactivo: zoom con rueda/pellizco y pan con arrastre. Doble clic restaura.
      Los puntos (círculos) son arrastrables. Clic corto en fondo coloca un punto nuevo. 
      Doble clic en un punto lo elimina (si está en los interactivos).
      Las posiciones se sincronizan con svg._interactiveData.points si está presente. */
  function makeInteractive(svg) {
    if (!svg || svg.dataset.interactive === "1") return;
    svg.dataset.interactive = "1";
    svg.style.cursor = "grab";
    svg.style.touchAction = "none";
    svg.style.userSelect = "none";

    const W0 = 420, H0 = 300;
    let viewBox = { x: 0, y: 0, w: W0, h: H0 };
    const MIN_ZOOM = 0.25, MAX_ZOOM = 6; // relativo al original
    const update = () => {
      svg.setAttribute("viewBox", `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);
      updateScale();
    };

    // Indicador de escala
    const scaleText = document.createElementNS("http://www.w3.org/2000/svg", "text");
    scaleText.setAttribute("x", "8");
    scaleText.setAttribute("y", "16");
    scaleText.setAttribute("fill", "#52627A");
    scaleText.setAttribute("font-size", "12");
    scaleText.setAttribute("font-family", "var(--font-ui), sans-serif");
    scaleText.setAttribute("pointer-events", "none");
    svg.appendChild(scaleText);
    const updateScale = () => {
      const zoom = (W0 / viewBox.w).toFixed(1);
      scaleText.textContent = `${zoom}×`;
    };
    updateScale();

    function clientToSVG(clientX, clientY) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const ctm = svg.getScreenCTM();
      if (!ctm) return { x: 0, y: 0 };
      return pt.matrixTransform(ctm.inverse());
    }

    // Conversión SVG user coords → coordenadas matemáticas (solo 2D)
    function svgToMath(sx, sy) {
      const xr0 = parseFloat(svg.dataset.xr0);
      const xr1 = parseFloat(svg.dataset.xr1);
      const yr0 = parseFloat(svg.dataset.yr0);
      const yr1 = parseFloat(svg.dataset.yr1);
      if (![xr0, xr1, yr0, yr1].every(Number.isFinite)) return null;
      const x = xr0 + ((sx - PAD) / (W - 2 * PAD)) * (xr1 - xr0);
      const y = yr1 - ((sy - PAD) / (H - 2 * PAD)) * (yr1 - yr0);
      return [x, y];
    }

    function zoomAt(mx, my, factor) {
      const newW = Math.max(W0 / MAX_ZOOM, Math.min(W0 / MIN_ZOOM, viewBox.w * factor));
      const newH = Math.max(H0 / MAX_ZOOM, Math.min(H0 / MIN_ZOOM, viewBox.h * factor));
      viewBox.x = mx - (mx - viewBox.x) * (newW / viewBox.w);
      viewBox.y = my - (my - viewBox.y) * (newH / viewBox.h);
      viewBox.w = newW;
      viewBox.h = newH;
      update();
    }

    // Sincronizar punto con el modelo de datos interactivo (si existe)
    function syncPoint(name, math) {
      const data = svg._interactiveData;
      if (!data || !Array.isArray(data.points) || !math || !name) return;
      const [x, y] = math.map((n) => Number(n.toFixed(2)));
      let found = data.points.find((p) => p.name === name);
      if (found) {
        found.x = x;
        found.y = y;
      } else {
        data.points.push({ name, x, y });
      }
      // Persistencia inmediata
      try {
        if (window.Triton && typeof window.Triton.save === "function") window.Triton.save();
      } catch (_) {}
    }

    // Eliminar punto interactivo
    function deletePoint(circle, label) {
      if (!circle) return;
      const name = label?.dataset.pointName;
      const data = svg._interactiveData;
      if (name && data && Array.isArray(data.points)) {
        const idx = data.points.findIndex((p) => p.name === name);
        if (idx >= 0) data.points.splice(idx, 1);
        try {
          if (window.Triton && typeof window.Triton.save === "function") window.Triton.save();
        } catch (_) {}
      }
      circle.remove();
      if (label) label.remove();
    }

    // Zoom con rueda del mouse
    svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const mx = ((e.clientX - rect.left) / rect.width) * viewBox.w + viewBox.x;
      const my = ((e.clientY - rect.top) / rect.height) * viewBox.h + viewBox.y;
      const factor = e.deltaY < 0 ? 0.85 : 1.15;
      zoomAt(mx, my, factor);
    }, { passive: false });

    // Pan + pinch + drag de puntos + click para nuevo punto
    const pointers = new Map();
    let panning = false;
    let draggingPoint = null;
    let startX = 0, startY = 0, startVX = 0, startVY = 0;
    let pointerStart = null; // para detectar click vs drag
    let pinchStartDist = 0, pinchStartView = null, pinchMid = null;
    // Contador de puntos nuevos: continuar desde los N existentes
    const existingNs = Array.from(svg.querySelectorAll("text")).map((t) => {
      const m = (t.textContent || "").match(/^N(\d+)/);
      return m ? Number(m[1]) : 0;
    });
    let pointCounter = Math.max(0, ...existingNs, 0) + 1;

    function getDist(p1, p2) {
      return Math.hypot(p1.x - p2.x, p1.y - p2.y);
    }

    function updatePointLabel(circle, labelEl, pos) {
      if (!labelEl) return;
      const math = svgToMath(pos.x, pos.y);
      if (math) {
        const [x, y] = math.map((n) => Number(n.toFixed(2)));
        const name = labelEl.dataset.pointName || "P";
        labelEl.textContent = `${name}(${x}, ${y})`;
      }
      labelEl.setAttribute("x", (pos.x + 7).toFixed(1));
      labelEl.setAttribute("y", (pos.y - 7).toFixed(1));
    }

    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const target = e.target;
      if (target.tagName === "circle") {
        // Arrastrar punto
        const label = target.nextElementSibling?.tagName === "text" ? target.nextElementSibling : null;
        if (label && !label.dataset.pointName) {
          // Extraer nombre aproximado del texto actual
          const m = (label.textContent || "").match(/^([^(]*)/);
          label.dataset.pointName = (m && m[1].trim()) || "P";
        }
        draggingPoint = { circle: target, label };
        svg.setPointerCapture(e.pointerId);
        e.stopPropagation();
        return;
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      pointerStart = { x: e.clientX, y: e.clientY, id: e.pointerId };
      if (pointers.size === 1) {
        panning = true;
        svg.style.cursor = "grabbing";
        svg.setPointerCapture(e.pointerId);
        startX = e.clientX;
        startY = e.clientY;
        startVX = viewBox.x;
        startVY = viewBox.y;
      } else if (pointers.size === 2) {
        panning = false;
        const pts = [...pointers.values()];
        pinchStartDist = getDist(pts[0], pts[1]);
        pinchStartView = { ...viewBox };
        const rect = svg.getBoundingClientRect();
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        pinchMid = {
          x: ((midX - rect.left) / rect.width) * viewBox.w + viewBox.x,
          y: ((midY - rect.top) / rect.height) * viewBox.h + viewBox.y
        };
      }
    });

    svg.addEventListener("pointermove", (e) => {
      if (draggingPoint) {
        const pos = clientToSVG(e.clientX, e.clientY);
        draggingPoint.circle.setAttribute("cx", pos.x.toFixed(1));
        draggingPoint.circle.setAttribute("cy", pos.y.toFixed(1));
        updatePointLabel(draggingPoint.circle, draggingPoint.label, pos);
        return;
      }
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && pinchStartDist > 0) {
        const pts = [...pointers.values()];
        const dist = getDist(pts[0], pts[1]);
        const factor = pinchStartDist / dist;
        const newW = Math.max(W0 / MAX_ZOOM, Math.min(W0 / MIN_ZOOM, pinchStartView.w * factor));
        const newH = Math.max(H0 / MAX_ZOOM, Math.min(H0 / MIN_ZOOM, pinchStartView.h * factor));
        viewBox.w = newW;
        viewBox.h = newH;
        viewBox.x = pinchMid.x - (pinchMid.x - pinchStartView.x) * (newW / pinchStartView.w);
        viewBox.y = pinchMid.y - (pinchMid.y - pinchStartView.y) * (newH / pinchStartView.h);
        update();
        return;
      }
      if (panning && pointers.size === 1) {
        const rect = svg.getBoundingClientRect();
        const dx = ((e.clientX - startX) / rect.width) * viewBox.w;
        const dy = ((e.clientY - startY) / rect.height) * viewBox.h;
        viewBox.x = startVX - dx;
        viewBox.y = startVY - dy;
        update();
      }
    });

    const endPointer = (e) => {
      if (draggingPoint) {
        // Sincronizar posición final del punto arrastrado
        const pos = { x: parseFloat(draggingPoint.circle.getAttribute("cx")), y: parseFloat(draggingPoint.circle.getAttribute("cy")) };
        const math = svgToMath(pos.x, pos.y);
        const name = draggingPoint.label?.dataset.pointName;
        if (name && math) syncPoint(name, math);
        draggingPoint = null;
        return;
      }
      // Detectar click corto para colocar punto (solo si no hubo movimiento significativo y un solo pointer)
      if (pointerStart && pointerStart.id === e.pointerId && pointers.size <= 1) {
        const dist = Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y);
        if (dist < 6 && (e.target === svg || (e.target.tagName !== "circle" && e.target.closest("svg") === svg))) {
          // Clic en fondo: colocar punto nuevo
          const pos = clientToSVG(e.clientX, e.clientY);
          const math = svgToMath(pos.x, pos.y);
          if (math) {
            const name = "N" + pointCounter++;
            const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
            circle.setAttribute("cx", pos.x.toFixed(1));
            circle.setAttribute("cy", pos.y.toFixed(1));
            circle.setAttribute("r", "4.5");
            circle.setAttribute("fill", "#B4232A");
            const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
            text.setAttribute("fill", "#1D2B45");
            text.setAttribute("text-anchor", "start");
            text.dataset.pointName = name;
            const [x, y] = math.map((n) => Number(n.toFixed(2)));
            text.textContent = `${name}(${x}, ${y})`;
            text.setAttribute("x", (pos.x + 7).toFixed(1));
            text.setAttribute("y", (pos.y - 7).toFixed(1));
            svg.appendChild(circle);
            svg.appendChild(text);
            syncPoint(name, math);
          }
        }
      }
      pointerStart = null;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) {
        pinchStartDist = 0;
      }
      if (pointers.size === 0) {
        panning = false;
        svg.style.cursor = "grab";
      }
    };
    svg.addEventListener("pointerup", endPointer);
    svg.addEventListener("pointercancel", endPointer);
    svg.addEventListener("pointerleave", endPointer);

    // Doble clic: en punto → eliminar; en fondo → restaurar vista
    svg.addEventListener("dblclick", (e) => {
      if (e.target.tagName === "circle") {
        const label = e.target.nextElementSibling?.tagName === "text" ? e.target.nextElementSibling : null;
        if (label && !label.dataset.pointName) {
          const m = (label.textContent || "").match(/^([^(]*)/);
          label.dataset.pointName = (m && m[1].trim()) || "P";
        }
        deletePoint(e.target, label);
        e.stopPropagation();
        return;
      }
      viewBox = { x: 0, y: 0, w: W0, h: H0 };
      update();
    });
  }

  window.TritonGrafico = { svg, makeInteractive };
})();
