/* PADA - Step 2: select, move, resize, multi-select, delete, undo history */
(function () {
  "use strict";

  const canvas = document.getElementById("board");
  let ctx = canvas.getContext("2d");
  const tabsEl = document.getElementById("tabs");
  const toolbarEl = document.getElementById("toolbar");

  const ACCENT = "#4f46e5";
  const MAX_HISTORY = 100;
  const TEXT_SIZE = 12; // default font size for text and notes

  // Tool list: id, label, shortcut key
  const TOOLS = [
    { id: "select", label: "Select", key: "v" },
    { id: "hand", label: "Hand", key: "h" },
    { id: "rect", label: "Rect", key: "r" },
    { id: "diamond", label: "Diamond", key: "d" },
    { id: "triangle", label: "Triangle", key: "g" },
    { id: "ellipse", label: "Ellipse", key: "o" },
    { id: "arrow", label: "Arrow", key: "a" },
    { id: "line", label: "Line", key: "l" },
    { id: "pencil", label: "Pencil", key: "p" },
    { id: "polyline", label: "Polyline", key: "m" },
    { id: "laser", label: "Laser", key: "z" },
    { id: "text", label: "Text", key: "t" },
    { id: "note", label: "Note", key: "n" },
    { id: "eraser", label: "Eraser", key: "e" },
  ];
  const TOOL_BY_KEY = Object.fromEntries(TOOLS.map((t) => [t.key, t.id]));
  TOOL_BY_KEY.b = "magnifier";

  // Inline SVG icons (24x24 grid, stroke uses currentColor)
  const ICONS = {
    select: '<path d="M5 3l14 8-6 2-2 6z"/>',
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5V4a1.5 1.5 0 0 1 3 0v6m0-4.5a1.5 1.5 0 0 1 3 0V11m0-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.6-2.2L4.3 14.6a1.5 1.5 0 0 1 2.1-2.1L8 14"/>',
    rect: '<rect x="4" y="5" width="16" height="14" rx="2"/>',
    diamond: '<path d="M12 3l9 9-9 9-9-9z"/>',
    triangle: '<path d="M12 4l9 16H3z"/>',
    ellipse: '<circle cx="12" cy="12" r="8"/>',
    arrow: '<path d="M4 12h15m-5-6l6 6-6 6"/>',
    line: '<path d="M4 20L20 4"/>',
    pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
    text: '<path d="M5 20L12 4l7 16M8 14h8"/>',
    note: '<path d="M4 4h16v11l-5 5H4z"/><path d="M15 20v-5h5"/>',
    polyline: '<path d="M3 18l5-7 4 4 4-6 5 5"/><circle cx="3" cy="18" r="1.5"/><circle cx="21" cy="16" r="1.5"/>',
    laser: '<circle cx="12" cy="12" r="2.5"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2 2M16.4 16.4l2 2M5.6 18.4l2-2M16.4 7.6l2-2"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    eraser: '<path d="M4 15l8-9 7 6-5 5H8z"/><path d="M9 19h11"/>',
  };

  const HANDLE_CURSOR = {
    nw: "nwse-resize",
    se: "nwse-resize",
    ne: "nesw-resize",
    sw: "nesw-resize",
    n: "ns-resize",
    s: "ns-resize",
    e: "ew-resize",
    w: "ew-resize",
  };

  // Each board (tab) keeps its own shapes, camera and undo history
  const boards = [
    { name: "Tab 01", shapes: [], camera: { x: 0, y: 0, zoom: 1 }, history: [] },
  ];
  let active = 0;
  let tool = "select";
  let idCounter = 0;

  let selected = new Set(); // ids of selected shapes on the active board
  let drawing = null; // shape being dragged out
  let gesture = null; // current pointer action: pan | move | resize | marquee | erase | draw
  let pageFocus = null; // the page of a Word/PDF document the user clicked last
  let spaceHeld = false;

  const board = () => boards[active];
  const shapesOf = () => board().shapes;
  const newId = () => ++idCounter;

  /* ---------- Style: color, stroke width, fill ---------- */

  // Line color bar (PALETTE) and fill color bar (FILLS); the native picker allows any color
  const PALETTE = ["#1d1b2e", "#868e96", "#e03131", "#f76707", "#f59f00", "#2f9e44", "#1971c2", "#7048e8"];
  const FILLS = [null, "#ffc9c9", "#ffe8cc", "#fff3bf", "#d3f9d8", "#c5f6fa", "#d0ebff", "#eebefa"];
  const WIDTHS = [1, 2, 4];
  const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48];
  const CLOSED = new Set(["rect", "diamond", "ellipse", "triangle"]); // shapes that can be filled
  const SHAPE_TOOLS = new Set(["rect", "diamond", "triangle", "ellipse", "arrow", "line", "pencil", "polyline", "text", "note"]);

  // Style used for the next shape you draw.
  // transparency (0-100) fades the fill only; blur (0-10) softens the whole shape.
  const currentStyle = {
    stroke: PALETTE[0],
    width: 2,
    fill: null,
    transparency: 0,
    blur: 0,
    fontSize: TEXT_SIZE,
    family: "virgil",
  };

  // "#rrggbb" plus alpha (0-1) to "rgba(...)"
  function withAlpha(hex, alpha) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  // A pencil stroke that comes back to its starting point counts as a closed shape
  function isClosedPencil(s) {
    if (s.type !== "pencil" || s.points.length < 4) return false;
    const a = s.points[0];
    const b = s.points[s.points.length - 1];
    const xs = s.points.map((p) => p.x);
    const ys = s.points.map((p) => p.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    return Math.hypot(a.x - b.x, a.y - b.y) < 15 && span > 30;
  }
  let styleEl = null;
  let styleOpen = true; // the style panel belongs to the shape and select tools; other toolbar icons close it
  let styleHidden = false; // hidden by a click on the toolbar handle or on empty canvas (select tool)

  // Applies a style change to the selection (and to the next shape)
  // record=false is used while a slider is dragged; the whole drag is recorded once when it ends
  function applyStyle(patch, record = true) {
    Object.assign(currentStyle, patch);
    const before = record ? snapshot() : null;
    board().shapes = shapesOf().map((s) => (selected.has(s.id) ? { ...s, ...patch } : s));
    if (patch.fontSize || patch.family) {
      for (const s of shapesOf()) if ((s.type === "text" || s.type === "note") && selected.has(s.id)) fitTextBox(s);
    }
    if (record) commit(before);
    render();
  }

  // Moves the selected shapes one step up or down in the stacking order (later = on top)
  function moveLayer(dir) {
    const arr = [...shapesOf()];
    const before = snapshot();
    if (dir === "up") {
      for (let i = arr.length - 2; i >= 0; i--) {
        if (selected.has(arr[i].id) && !selected.has(arr[i + 1].id)) [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
      }
    } else {
      for (let i = 1; i < arr.length; i++) {
        if (selected.has(arr[i].id) && !selected.has(arr[i - 1].id)) [arr[i], arr[i - 1]] = [arr[i - 1], arr[i]];
      }
    }
    board().shapes = arr;
    commit(before);
    render();
  }

  // Updates the panel's selected states and values; the layout itself is built once
  function renderStyle() {
    if (!styleEl) return;
    const sel = shapesOf().filter((s) => selected.has(s.id));
    // Pictures, videos, slide decks and notes made from Word files have no style options of their own
    const isMedia = (s) =>
      s.type === "image" || s.type === "clip" || s.type === "video" || s.type === "deck" || s.type === "table" || (s.type === "note" && s.fromFile);
    const visible = styleOpen && !styleHidden && !sel.some(isMedia) && (sel.length > 0 || SHAPE_TOOLS.has(tool));
    styleEl.style.display = visible ? "flex" : "none";
    if (!visible) return;

    const cur = sel.length ? sel[0] : currentStyle;
    const textOnly = sel.length ? sel.every((s) => s.type === "text") : tool === "text";
    const hasText = sel.length ? sel.some((s) => s.type === "text" || s.type === "note") : tool === "text" || tool === "note";
    const group = (name) => styleEl.querySelector(`[data-group="${name}"]`);
    group("fill").hidden = textOnly;
    group("transp").hidden = textOnly;
    group("width").hidden = textOnly;
    group("font").hidden = !hasText;
    group("word").hidden = !hasText;
    const lineSel = sel.length ? sel.some((s) => s.type === "line" || s.type === "arrow") : tool === "line" || tool === "arrow";
    const arrowSel = sel.length ? sel.some((s) => s.type === "arrow") : tool === "arrow";
    group("line").hidden = !lineSel;
    group("head").hidden = !arrowSel;
    group("atype").hidden = !lineSel;
    styleEl.querySelectorAll("[data-dash]").forEach((b) => b.classList.toggle("on", b.dataset.dash === (cur.dash || "solid")));
    styleEl.querySelectorAll("[data-head]").forEach((b) => b.classList.toggle("on", b.dataset.head === (cur.head || "end")));
    styleEl.querySelectorAll("[data-atype]").forEach((b) => b.classList.toggle("on", b.dataset.atype === (cur.arrowType || "sharp")));
    styleEl.querySelector('[data-role="line-label"]').textContent = textOnly ? "Color" : "Line";
    styleEl.querySelector('select[data-kind="fontSize"]').value = String(cur.fontSize ?? TEXT_SIZE);
    styleEl.querySelector('select[data-kind="family"]').value = cur.family || "virgil";

    const fillName = cur.fill || "none";
    styleEl.querySelectorAll("[data-stroke]").forEach((b) => b.classList.toggle("on", b.dataset.stroke === cur.stroke));
    styleEl.querySelectorAll("[data-fill]").forEach((b) => b.classList.toggle("on", b.dataset.fill === fillName));
    styleEl.querySelectorAll("[data-width]").forEach((b) => b.classList.toggle("on", Number(b.dataset.width) === cur.width));
    styleEl.querySelector('input[data-kind="stroke"]').value = cur.stroke || PALETTE[0];
    styleEl.querySelector('input[data-kind="fill"]').value = cur.fill || "#ffffff";
    styleEl.querySelector('input[data-kind="transparency"]').value = cur.transparency ?? 0;
    styleEl.querySelector('input[data-kind="blur"]').value = cur.blur ?? 0;
  }

  let sliderBefore = null; // snapshot taken when a slider or picker starts changing

  function onStyleInput(e) {
    const t = e.target;
    const kind = t.dataset.kind;
    if (!kind || kind === "wordSize") return;
    if (sliderBefore === null) sliderBefore = snapshot();
    const numeric = kind === "transparency" || kind === "blur" || kind === "fontSize";
    // (fontSize comes from the dropdown as text and is converted here)
    applyStyle({ [kind]: numeric ? Number(t.value) : t.value }, false);
  }

  function onStyleChange(e) {
    if (e.target.dataset.kind === "wordSize") {
      if (e.target.value) applyWordFormat({ size: Number(e.target.value) });
      e.target.value = "";
      return;
    }
    if (!e.target.dataset.kind || sliderBefore === null) return;
    commit(sliderBefore);
    sliderBefore = null;
  }

  function buildStylePanel() {
    const lineSwatches = PALETTE.map(
      (c) => `<button class="sw" data-stroke="${c}" style="background:${c}" aria-label="Line color"></button>`
    ).join("");
    const fillSwatches = FILLS.map(
      (f) =>
        `<button class="sw fl" data-fill="${f || "none"}"${f ? ` style="background:${f}"` : ""} aria-label="Fill"></button>`
    ).join("");
    const wordBg = FILLS.map(
      (f) =>
        `<button class="sw fl" data-word-bg="${f || "none"}"${f ? ` style="background:${f}"` : ""} aria-label="Word background"></button>`
    ).join("");
    const widths = WIDTHS.map(
      (w) => `<button class="wd" data-width="${w}" aria-label="Width ${w}"><i style="height:${w * 2}px"></i></button>`
    ).join("");

    styleEl = document.createElement("div");
    styleEl.id = "style";
    styleEl.innerHTML = `
      <div class="grp"><span class="lbl" data-role="line-label">Line</span><div class="bar">${lineSwatches}</div>
        <input type="color" class="pick" data-kind="stroke" aria-label="Custom line color" /></div>
      <div class="grp" data-group="width"><span class="lbl">Width</span>${widths}</div>
      <div class="grp" data-group="fill"><span class="lbl">Fill</span><div class="bar">${fillSwatches}</div>
        <input type="color" class="pick" data-kind="fill" aria-label="Custom fill color" /></div>
      <div class="grp" data-group="transp"><span class="lbl">Transparency</span>
        <input type="range" class="rng" min="0" max="100" step="1" data-kind="transparency" aria-label="Background transparency" /></div>
      <div class="grp"><span class="lbl">Blur</span>
        <input type="range" class="rng" min="0" max="10" step="1" data-kind="blur" aria-label="Blur" /></div>
      <div class="grp" data-group="word"><span class="lbl">Word size</span>
        <select class="fsel" data-kind="wordSize" aria-label="Word size"><option value="">—</option>${FONT_SIZES.map((n) => `<option value="${n}">${n}</option>`).join("")}</select>
        <span class="lbl">Word bg</span><div class="bar">${wordBg}</div></div>
      <div class="grp" data-group="font"><span class="lbl">Font size</span>
        <select class="fsel" data-kind="fontSize" aria-label="Font size">${FONT_SIZES.map((n) => `<option value="${n}">${n}</option>`).join("")}</select>
        <select class="fsel" data-kind="family" aria-label="Font family">${Object.entries(FAMILIES).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join("")}</select></div>
      <div class="grp" data-group="line"><span class="lbl">Style</span>
        <button class="tx" data-dash="solid" aria-label="Solid">Solid</button>
        <button class="tx" data-dash="dashed" aria-label="Dashed">Dashed</button>
        <button class="tx" data-dash="dotted" aria-label="Dotted">Dotted</button></div>
      <div class="grp" data-group="head"><span class="lbl">Heads</span>
        <button class="tx" data-head="none" aria-label="No heads">None</button>
        <button class="tx" data-head="end" aria-label="Head at the end">End</button>
        <button class="tx" data-head="start" aria-label="Head at the start">Start</button>
        <button class="tx" data-head="both" aria-label="Heads at both ends">Both</button></div>
      <div class="grp" data-group="atype"><span class="lbl">Arrow</span>
        <button class="tx" data-atype="sharp" aria-label="Sharp">Sharp</button>
        <button class="tx" data-atype="round" aria-label="Round">Round</button>
        <button class="tx" data-atype="elbow" aria-label="Elbow">Elbow</button></div>
      <div class="grp"><span class="lbl">Layer</span>
        <button class="tx" data-layer="up" aria-label="Bring forward">&#8593; Up</button>
        <button class="tx" data-layer="down" aria-label="Send backward">&#8595; Down</button></div>`;

    styleEl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const d = b.dataset;
      if (d.stroke !== undefined) applyStyle({ stroke: d.stroke });
      else if (d.fill !== undefined) applyStyle({ fill: d.fill === "none" ? null : d.fill });
      else if (d.width !== undefined) applyStyle({ width: Number(d.width) });
      else if (d.layer !== undefined) moveLayer(d.layer);
      else if (d.wordBg !== undefined) applyWordFormat({ bg: d.wordBg === "none" ? null : d.wordBg });
      else if (d.dash !== undefined) applyStyle({ dash: d.dash });
      else if (d.head !== undefined) applyStyle({ head: d.head });
      else if (d.atype !== undefined) setArrowType(d.atype);
    });
    styleEl.addEventListener("input", onStyleInput);
    styleEl.addEventListener("change", onStyleChange);
    document.body.appendChild(styleEl);
  }

  /* ---------- Coordinates ---------- */

  function screenToWorld(sx, sy) {
    const cam = board().camera;
    return { x: (sx - cam.x) / cam.zoom, y: (sy - cam.y) / cam.zoom };
  }

  function eventToWorld(e) {
    const r = canvas.getBoundingClientRect();
    return screenToWorld(e.clientX - r.left, e.clientY - r.top);
  }

  /* ---------- Geometry ---------- */

  function bounds(s) {
    if (s.type === "pencil" || s.type === "polyline") {
      const xs = s.points.map((p) => p.x);
      const ys = s.points.map((p) => p.y);
      return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
    }
    return {
      x1: Math.min(s.x0, s.x1),
      y1: Math.min(s.y0, s.y1),
      x2: Math.max(s.x0, s.x1),
      y2: Math.max(s.y0, s.y1),
    };
  }

  function distToSegment(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  // Lines and pencil strokes are hit near the stroke; closed shapes by their box
  function hitShape(s, p0, m) {
    const p = s.angle ? rotatePt(p0, centerOf(s), -s.angle) : p0;
    if (s.type === "line" || s.type === "arrow") {
      return linkDist(p, s) <= m;
    }
    if (s.type === "polyline") {
      const pts = s.closed ? [...s.points, s.points[0]] : s.points;
      for (let i = 1; i < pts.length; i++) if (distToSegment(p, pts[i - 1], pts[i]) <= m) return true;
      return false;
    }
    if (s.type === "pencil") return s.points.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= m);
    const b = bounds(s);
    return p.x >= b.x1 - m && p.x <= b.x2 + m && p.y >= b.y1 - m && p.y <= b.y2 + m;
  }

  function topmostAt(p) {
    const m = 8 / board().camera.zoom;
    const arr = shapesOf();
    for (let i = arr.length - 1; i >= 0; i--) if (hitShape(arr[i], p, m)) return arr[i];
    return null;
  }

  function normalize(r) {
    return { x1: Math.min(r.x1, r.x2), y1: Math.min(r.y1, r.y2), x2: Math.max(r.x1, r.x2), y2: Math.max(r.y1, r.y2) };
  }

  function intersects(b, r) {
    const n = normalize(r);
    return b.x1 <= n.x2 && b.x2 >= n.x1 && b.y1 <= n.y2 && b.y2 >= n.y1;
  }

  // Bounding box around all selected shapes
  function selectionBox() {
    let box = null;
    for (const s of shapesOf()) {
      if (!selected.has(s.id)) continue;
      const b = bounds(s);
      if (!box) box = { ...b };
      else {
        box.x1 = Math.min(box.x1, b.x1);
        box.y1 = Math.min(box.y1, b.y1);
        box.x2 = Math.max(box.x2, b.x2);
        box.y2 = Math.max(box.y2, b.y2);
      }
    }
    return box;
  }

  function handlePoints(b) {
    const mx = (b.x1 + b.x2) / 2;
    const my = (b.y1 + b.y2) / 2;
    return {
      nw: { x: b.x1, y: b.y1 },
      n: { x: mx, y: b.y1 },
      ne: { x: b.x2, y: b.y1 },
      e: { x: b.x2, y: my },
      se: { x: b.x2, y: b.y2 },
      s: { x: mx, y: b.y2 },
      sw: { x: b.x1, y: b.y2 },
      w: { x: b.x1, y: my },
    };
  }

  function handleAt(p) {
    if (singleLine()) return null;
    const box = selectionBox();
    if (!box) return null;
    const tol = 10 / board().camera.zoom;
    const hp = frameHandles(box);
    for (const k of Object.keys(hp)) {
      if (Math.abs(p.x - hp[k].x) <= tol && Math.abs(p.y - hp[k].y) <= tol) return k;
    }
    return null;
  }

  // Returns a copy of a shape with every point passed through f(x, y) -> {x, y}
  function mapShape(src, f) {
    const out = { ...src };
    if (src.type === "pencil" || src.type === "polyline") {
      out.points = src.points.map((q) => f(q.x, q.y));
    } else {
      const a = f(src.x0, src.y0);
      const b = f(src.x1, src.y1);
      out.x0 = a.x;
      out.y0 = a.y;
      out.x1 = b.x;
      out.y1 = b.y;
      if (src.pts) out.pts = src.pts.map((q) => { const r = f(q.x, q.y); return { x: r.x, y: r.y }; });
      if (src.ctrl) { const r = f(src.ctrl.x, src.ctrl.y); out.ctrl = { x: r.x, y: r.y }; }
    }
    return out;
  }

  // Deep copies of the selected shapes, keyed by id (the starting point of a move/resize)
  function cloneSelected() {
    return new Map(
      shapesOf()
        .filter((s) => selected.has(s.id))
        .map((s) => [s.id, JSON.parse(JSON.stringify(s))])
    );
  }

  function applyToSelected(origMap, f) {
    board().shapes = shapesOf().map((s) => (origMap.has(s.id) ? mapShape(origMap.get(s.id), f) : s));
  }

  /* ---------- Connecting lines & arrows to shapes ---------- */

  const BIND_DIST = 16; // screen px: how close a line end must be to a shape to connect to it
  // Off: a line or arrow ends exactly where the mouse is released, and starts exactly where it is pressed,
  // even on an image, shape, page or PDF. Set to true to bring back snapping to the shape's sides.
  const BIND_ENABLED = false;

  // The midpoint of one side of a box: n (top), e (right), s (bottom), w (left)
  function sidePoint(b, side) {
    const mx = (b.x1 + b.x2) / 2;
    const my = (b.y1 + b.y2) / 2;
    if (side === "n") return { x: mx, y: b.y1 };
    if (side === "s") return { x: mx, y: b.y2 };
    if (side === "w") return { x: b.x1, y: my };
    return { x: b.x2, y: my };
  }

  // The shape a line end would connect to, if the point is on it or close enough
  function bindTarget(p) {
    if (!BIND_ENABLED) return null;
    const d = BIND_DIST / board().camera.zoom;
    const arr = shapesOf();
    for (let i = arr.length - 1; i >= 0; i--) {
      const s = arr[i];
      if (s.type === "line" || s.type === "arrow" || s.type === "pencil") continue;
      const b = bounds(s);
      if (p.x >= b.x1 - d && p.x <= b.x2 + d && p.y >= b.y1 - d && p.y <= b.y2 + d) return s;
    }
    return null;
  }

  // The side midpoint closest to a point
  function nearestSide(s, p) {
    const b = bounds(s);
    let best = "n";
    let bestDist = Infinity;
    for (const side of ["n", "e", "s", "w"]) {
      const q = anchorOf(s, side);
      const dist = Math.hypot(q.x - p.x, q.y - p.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = side;
      }
    }
    return best;
  }

  // Keeps connected line ends on their shapes, so moving or resizing a shape drags its arrows along
  function syncBindings() {
    if (!BIND_ENABLED) return;
    const byId = new Map(shapesOf().map((s) => [s.id, s]));
    for (const s of shapesOf()) {
      if (s.bindStart && byId.has(s.bindStart)) {
        const p = anchorOf(byId.get(s.bindStart), s.bindStartSide);
        s.x0 = p.x;
        s.y0 = p.y;
      }
      if (s.bindEnd && byId.has(s.bindEnd)) {
        const p = anchorOf(byId.get(s.bindEnd), s.bindEndSide);
        s.x1 = p.x;
        s.y1 = p.y;
      }
    }
  }

  // Moving or resizing a selected line or arrow by hand detaches it from its shapes
  function detachSelectedLines() {
    for (const s of shapesOf()) {
      if (!selected.has(s.id) || (s.type !== "line" && s.type !== "arrow")) continue;
      delete s.bindStart;
      delete s.bindStartSide;
      delete s.bindEnd;
      delete s.bindEndSide;
    }
  }

  // While drawing an arrow or line, outline the shape its end would connect to
  function drawBindHint(z) {
    if (!drawing || (drawing.type !== "arrow" && drawing.type !== "line")) return;
    const t = bindTarget({ x: drawing.x1, y: drawing.y1 });
    if (!t) return;
    const b = bounds(t);
    const pad = 4 / z;
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2 / z;
    ctx.strokeRect(b.x1 - pad, b.y1 - pad, b.x2 - b.x1 + 2 * pad, b.y2 - b.y1 + 2 * pad);
    ctx.restore();
  }

  /* ---------- Rotation ---------- */

  const ROT_OFFSET = 28; // screen px above the selection's top edge
  const ROT_ZONE = 36; // screen px: the pointer must be this close to show or grab the rotate button
  let rotHover = false;

  // Rotates point p around c by angle a (radians, clockwise on screen)
  function rotatePt(p, c, a) {
    const cs = Math.cos(a);
    const sn = Math.sin(a);
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
  }

  function centerOf(s) {
    const b = bounds(s);
    return { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 };
  }

  // Connection point on one side of a shape, following the shape's rotation
  function anchorOf(s, side) {
    const p = sidePoint(bounds(s), side);
    return s.angle ? rotatePt(p, centerOf(s), s.angle) : p;
  }

  // The selection frame follows a single shape's angle; a group frame stays level
  function frameAngle() {
    const sel = shapesOf().filter((s) => selected.has(s.id));
    return sel.length === 1 ? sel[0].angle || 0 : 0;
  }

  function frameHandles(b) {
    const a = frameAngle();
    const hp = handlePoints(b);
    if (!a) return hp;
    const c = { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 };
    const out = {};
    for (const k of Object.keys(hp)) out[k] = rotatePt(hp[k], c, a);
    return out;
  }

  // The rotate button sits above the top edge of the selection frame
  function rotButtonPos() {
    const box = selectionBox();
    if (!box) return null;
    const z = board().camera.zoom;
    const a = frameAngle();
    const c = { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 };
    const top = { x: c.x, y: box.y1 - ROT_OFFSET / z };
    return a ? rotatePt(top, c, a) : top;
  }

  function nearRotButton(p) {
    const pos = rotButtonPos();
    if (!pos) return false;
    return Math.hypot(p.x - pos.x, p.y - pos.y) <= ROT_ZONE / board().camera.zoom;
  }

  function drawRotateButton(z) {
    const pos = rotButtonPos();
    if (!pos || !(rotHover || (gesture && gesture.type === "rotate"))) return;
    const box = selectionBox();
    const a = frameAngle();
    const c = { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 };
    const edge = a ? rotatePt({ x: c.x, y: box.y1 }, c, a) : { x: c.x, y: box.y1 };
    const r = 11 / z;

    ctx.save();
    ctx.setLineDash([]);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1 / z;
    ctx.beginPath();
    ctx.moveTo(edge.x, edge.y);
    ctx.lineTo(pos.x, pos.y + r);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1.6 / z;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r * 0.55, -0.6, Math.PI * 1.4);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------- Polyline ---------- */

  let polyDraft = null; // { points, before } while corners are being added
  let polyCursor = null; // where the pointer is, to draw the next segment

  // Ends the polyline: closed (its first corner was clicked) or open (Enter, double-click or tool change)
  function finishPoly(closed) {
    if (!polyDraft) return;
    const z = board().camera.zoom;
    const pts = polyDraft.points.filter(
      (q, i, arr) => i === 0 || Math.hypot(q.x - arr[i - 1].x, q.y - arr[i - 1].y) > 1 / z
    );
    const before = polyDraft.before;
    polyDraft = null;
    polyCursor = null;
    if (pts.length >= 2) {
      const s = {
        id: newId(),
        type: "polyline",
        points: pts,
        closed: closed && pts.length >= 3,
        stroke: currentStyle.stroke,
        width: currentStyle.width,
        fill: currentStyle.fill,
        transparency: currentStyle.transparency,
        blur: currentStyle.blur,
      };
      shapesOf().push(s);
      selected = new Set([s.id]);
      commit(before);
    }
    render();
  }

  // The dashed guide while a polyline is being drawn
  function drawPolyDraft(z) {
    if (!polyDraft) return;
    const pts = polyDraft.points;
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2 / z;
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.beginPath();
    pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    if (polyCursor) ctx.lineTo(polyCursor.x, polyCursor.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, 5 / z, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /* ---------- Sticky note height handle ---------- */

  function selectedNote() {
    const sel = shapesOf().filter((s) => selected.has(s.id));
    return sel.length === 1 && sel[0].type === "note" ? sel[0] : null;
  }

  // The small bar under the middle of the bottom edge of the selected note
  function noteHandleAt(p) {
    const s = selectedNote();
    if (!s) return false;
    const b = bounds(s);
    const tol = 10 / board().camera.zoom;
    return Math.abs(p.x - (b.x1 + b.x2) / 2) <= tol * 2 && Math.abs(p.y - b.y2) <= tol;
  }

  // The note can be no shorter than its text
  function noteMinH(s) {
    const b = bounds(s);
    return layoutRich(s, b.x2 - b.x1 - 2 * NOTE_PAD).height + 2 * NOTE_PAD;
  }

  function drawNoteHandle(z) {
    const s = selectedNote();
    if (!s) return;
    const b = bounds(s);
    const w = 16 / z;
    const h = 6 / z;
    const x = (b.x1 + b.x2) / 2 - w / 2;
    const y = b.y2 - h / 2;
    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.5 / z;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  /* ---------- Elbow and round lines: bend handles ---------- */

  // The points of an elbow line: start, corners and end (made from the ends when there are none yet)
  function elbowPts(s) {
    if (s.pts) return s.pts;
    // Excalidraw-style default: three straight parts with the middle part at the middle of the line
    const mx = (s.x0 + s.x1) / 2;
    const my = (s.y0 + s.y1) / 2;
    if (Math.abs(s.x1 - s.x0) >= Math.abs(s.y1 - s.y0)) {
      return [{ x: s.x0, y: s.y0 }, { x: mx, y: s.y0 }, { x: mx, y: s.y1 }, { x: s.x1, y: s.y1 }];
    }
    return [{ x: s.x0, y: s.y0 }, { x: s.x0, y: my }, { x: s.x1, y: my }, { x: s.x1, y: s.y1 }];
  }

  // Every segment stays straight across or down: a corner is added where two points are not on one line
  function orthoFix(pts) {
    const out = [];
    for (const q of pts) {
      const last = out[out.length - 1];
      if (last && Math.hypot(last.x - q.x, last.y - q.y) < 0.01) continue;
      if (last && Math.abs(last.x - q.x) > 0.01 && Math.abs(last.y - q.y) > 0.01) out.push({ x: q.x, y: last.y });
      out.push({ x: q.x, y: q.y });
    }
    // a point between two others on the same straight line is not a corner: it is removed,
    // so each straight part of the line has exactly one handle, in its middle
    const res = [];
    for (let i = 0; i < out.length; i++) {
      const prev = res[res.length - 1];
      const cur = out[i];
      const next = out[i + 1];
      if (prev && next) {
        const sameX = Math.abs(prev.x - cur.x) < 0.01 && Math.abs(cur.x - next.x) < 0.01;
        const sameY = Math.abs(prev.y - cur.y) < 0.01 && Math.abs(cur.y - next.y) < 0.01;
        if (sameX || sameY) continue;
      }
      res.push(cur);
    }
    return res;
  }

  // After an end is moved, the elbow points follow the new ends
  function syncElbow(s) {
    if (!s.pts) return;
    const P = s.pts.slice();
    P[0] = { x: s.x0, y: s.y0 };
    P[P.length - 1] = { x: s.x1, y: s.y1 };
    s.pts = orthoFix(P);
  }

  // Distance from a point to a line, an elbow or a round (curved) line
  function linkDist(p, s) {
    if (s.arrowType === "elbow") {
      const P = elbowPts(s);
      let d = Infinity;
      for (let i = 0; i < P.length - 1; i++) d = Math.min(d, distToSegment(p, P[i], P[i + 1]));
      return d;
    }
    if (s.arrowType === "round") {
      const c = s.ctrl || { x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 };
      let d = Infinity;
      let prev = { x: s.x0, y: s.y0 };
      for (let k = 1; k <= 24; k++) {
        const t = k / 24;
        const u = 1 - t;
        const q = { x: u * u * s.x0 + 2 * u * t * c.x + t * t * s.x1, y: u * u * s.y0 + 2 * u * t * c.y + t * t * s.y1 };
        d = Math.min(d, distToSegment(p, prev, q));
        prev = q;
      }
      return d;
    }
    return distToSegment(p, { x: s.x0, y: s.y0 }, { x: s.x1, y: s.y1 });
  }

  // The round handle (middle of the curve) or one handle per elbow segment (middle of the segment)
  function bendHandles(s) {
    if (s.arrowType === "round") {
      const c = s.ctrl || { x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 };
      return [{ kind: "round", x: 0.25 * s.x0 + 0.5 * c.x + 0.25 * s.x1, y: 0.25 * s.y0 + 0.5 * c.y + 0.25 * s.y1 }];
    }
    if (s.arrowType === "elbow") {
      const P = elbowPts(s);
      const out = [];
      for (let i = 0; i < P.length - 1; i++) {
        out.push({ kind: "seg", i, x: (P[i].x + P[i + 1].x) / 2, y: (P[i].y + P[i + 1].y) / 2 });
      }
      return out;
    }
    return [];
  }

  // Small circles on the selected round or elbow line (white, with the accent colour)
  function drawBendHandles(z) {
    const s = singleLine();
    if (!s || !s.arrowType || s.arrowType === "sharp") return;
    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#5f4bd8";
    ctx.lineWidth = 1.5 / z;
    for (const h of bendHandles(s)) {
      ctx.beginPath();
      ctx.arc(h.x, h.y, 5 / z, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // The handle under the point, if the selected line has one
  function bendHandleAt(p) {
    const s = singleLine();
    if (!s || !s.arrowType || s.arrowType === "sharp") return null;
    const tol = 10 / board().camera.zoom;
    for (const h of bendHandles(s)) if (Math.hypot(p.x - h.x, p.y - h.y) <= tol) return h;
    return null;
  }

  // Sets Sharp, Round or Elbow for the selected lines and arrows
  function setArrowType(kind) {
    const before = snapshot();
    for (const s of shapesOf()) {
      if (!selected.has(s.id) || (s.type !== "line" && s.type !== "arrow")) continue;
      if (kind === "elbow") s.pts = orthoFix(elbowPts(s));
      else delete s.pts;
      if (kind !== "round") delete s.ctrl;
      if (kind === "round") {
        // the arc's middle is 25% of the length away from the middle of the line (control point at 50%)
        const dx = s.x1 - s.x0;
        const dy = s.y1 - s.y0;
        const L = Math.hypot(dx, dy);
        if (L > 0) {
          s.ctrl = {
            x: (s.x0 + s.x1) / 2 + (-dy / L) * 0.5 * L,
            y: (s.y0 + s.y1) / 2 + (dx / L) * 0.5 * L,
          };
        }
      }
      s.arrowType = kind;
    }
    commit(before);
    render();
    renderStyle();
  }

  /* ---------- Line endpoints ---------- */

  // The selected line or arrow, when exactly one is selected and it is not rotated
  function singleLine() {
    const sel = shapesOf().filter((s) => selected.has(s.id));
    if (sel.length !== 1) return null;
    const s = sel[0];
    return (s.type === "line" || s.type === "arrow") && !s.angle ? s : null;
  }

  // Which end of the selected line the point is on: "start", "end", or null
  function endpointAt(p) {
    const s = singleLine();
    if (!s) return null;
    const tol = 10 / board().camera.zoom;
    if (Math.hypot(p.x - s.x0, p.y - s.y0) <= tol) return "start";
    if (Math.hypot(p.x - s.x1, p.y - s.y1) <= tol) return "end";
    return null;
  }

  // Moves one end of a line. Released on a shape, the end connects to it; otherwise it is free.
  function moveEndpoint(s, which, p) {
    const key = which === "start" ? "Start" : "End";
    const t = bindTarget(p);
    let q = p;
    if (t) {
      const side = nearestSide(t, p);
      s["bind" + key] = t.id;
      s["bind" + key + "Side"] = side;
      q = anchorOf(t, side);
    } else {
      delete s["bind" + key];
      delete s["bind" + key + "Side"];
    }
    if (which === "start") {
      s.x0 = q.x;
      s.y0 = q.y;
    } else {
      s.x1 = q.x;
      s.y1 = q.y;
    }
  }

  // Round handles at the two ends of the selected line
  function drawEndpoints(z) {
    const s = singleLine();
    if (!s) return;
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.fillStyle = "#ffffff";
    ctx.lineWidth = 1.5 / z;
    for (const q of [
      { x: s.x0, y: s.y0 },
      { x: s.x1, y: s.y1 },
    ]) {
      ctx.beginPath();
      ctx.arc(q.x, q.y, 5 / z, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------- Grid, snapping, clipboard, nudging ---------- */

  const GRID = 20; // world units between grid lines
  let snapOn = true; // Ctrl+G turns the grid and snapping on or off; hold Alt to skip snapping while dragging
  let snapGuides = null; // { x, y }: lines shown while a move snaps to something
  let clipboard = null; // shapes copied with Ctrl+C; kept in memory, so they paste into any tab
  let pasteCount = 0;

  function boxOf(map) {
    let box = null;
    for (const s of map.values()) {
      const b = bounds(s);
      if (!box) box = { ...b };
      else {
        box.x1 = Math.min(box.x1, b.x1);
        box.y1 = Math.min(box.y1, b.y1);
        box.x2 = Math.max(box.x2, b.x2);
        box.y2 = Math.max(box.y2, b.y2);
      }
    }
    return box;
  }

  // Snaps a move so the selection's left, centre or right (and top, middle, bottom) line up
  // with other shapes or with the grid
  function snapMove(startMap, dx, dy) {
    snapGuides = null;
    if (!snapOn) return { dx, dy };
    const tol = 6 / board().camera.zoom;
    const box = boxOf(startMap);
    const mine = {
      x: [box.x1, (box.x1 + box.x2) / 2, box.x2],
      y: [box.y1, (box.y1 + box.y2) / 2, box.y2],
    };
    const others = shapesOf()
      .filter((s) => !selected.has(s.id))
      .map((s) => bounds(s));
    const targets = {
      x: others.flatMap((b) => [b.x1, (b.x1 + b.x2) / 2, b.x2]),
      y: others.flatMap((b) => [b.y1, (b.y1 + b.y2) / 2, b.y2]),
    };

    const pick = (axis, delta) => {
      let best = null;
      for (const m of mine[axis]) {
        const moved = m + delta;
        for (const t of [...targets[axis], Math.round(moved / GRID) * GRID]) {
          const off = t - moved;
          if (Math.abs(off) <= tol && (best === null || Math.abs(off) < Math.abs(best.off))) best = { off, guide: t };
        }
      }
      return best;
    };

    const sx = pick("x", dx);
    const sy = pick("y", dy);
    snapGuides = { x: sx ? sx.guide : null, y: sy ? sy.guide : null };
    return { dx: dx + (sx ? sx.off : 0), dy: dy + (sy ? sy.off : 0) };
  }

  // Inserted files (pictures, PDF pages, videos, slide decks, Word notes)
  function isMediaShape(s) {
    return s.type === "image" || s.type === "clip" || s.type === "video" || s.type === "deck" || (s.type === "note" && !!s.fromFile);
  }

  // Grid per tab: "corner" (small dots at the crossings, the default), "dots" (lines made of small dots),
  // "lines" (plain lines), or "none"
  function drawGrid(z) {
    const mode = board().grid || "corner";
    if (mode === "none" || GRID * z < 6 || board().bg === "transparent") return;
    const a = screenToWorld(0, 0);
    const b = screenToWorld(window.innerWidth, window.innerHeight);
    ctx.save();
    if (mode === "lines") {
      ctx.strokeStyle = "#e6e4f0";
      ctx.lineWidth = 1 / z;
      ctx.beginPath();
      for (let x = Math.ceil(a.x / GRID) * GRID; x <= b.x; x += GRID) {
        ctx.moveTo(x, a.y);
        ctx.lineTo(x, b.y);
      }
      for (let y = Math.ceil(a.y / GRID) * GRID; y <= b.y; y += GRID) {
        ctx.moveTo(a.x, y);
        ctx.lineTo(b.x, y);
      }
      ctx.stroke();
    } else if (mode === "dots") {
      // The same lines, drawn as small dots spaced along each line
      let step = GRID / 2;
      while (step * z < 6) step *= 2;
      const r = 1 / z;
      ctx.fillStyle = "#b9b5d1";
      for (let x = Math.ceil(a.x / GRID) * GRID; x <= b.x; x += GRID) {
        for (let y = Math.ceil(a.y / step) * step; y <= b.y; y += step) ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
      for (let y = Math.ceil(a.y / GRID) * GRID; y <= b.y; y += GRID) {
        for (let x = Math.ceil(a.x / step) * step; x <= b.x; x += step) ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    } else {
      // Corner dots: one small dot at each crossing
      const r = 1 / z;
      ctx.fillStyle = "#d9d6e8";
      for (let x = Math.ceil(a.x / GRID) * GRID; x <= b.x; x += GRID) {
        for (let y = Math.ceil(a.y / GRID) * GRID; y <= b.y; y += GRID) {
          ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
        }
      }
    }
    ctx.restore();
  }

  function drawSnapGuides(z) {
    if (!snapGuides) return;
    const a = screenToWorld(0, 0);
    const b = screenToWorld(window.innerWidth, window.innerHeight);
    ctx.save();
    ctx.strokeStyle = "#e03131";
    ctx.lineWidth = 1 / z;
    ctx.setLineDash([4 / z, 4 / z]);
    if (snapGuides.x !== null) {
      ctx.beginPath();
      ctx.moveTo(snapGuides.x, a.y);
      ctx.lineTo(snapGuides.x, b.y);
      ctx.stroke();
    }
    if (snapGuides.y !== null) {
      ctx.beginPath();
      ctx.moveTo(a.x, snapGuides.y);
      ctx.lineTo(b.x, snapGuides.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Copies of shapes with new ids; connections between the copies are kept, others are dropped
  function cloneWithNewIds(list, dx, dy) {
    const idMap = new Map(list.map((s) => [s.id, newId()]));
    return list.map((s) => {
      const c = JSON.parse(JSON.stringify(s));
      c.id = idMap.get(s.id);
      if (c.bindStart && idMap.has(c.bindStart)) c.bindStart = idMap.get(c.bindStart);
      else {
        delete c.bindStart;
        delete c.bindStartSide;
      }
      if (c.bindEnd && idMap.has(c.bindEnd)) c.bindEnd = idMap.get(c.bindEnd);
      else {
        delete c.bindEnd;
        delete c.bindEndSide;
      }
      return dx || dy ? mapShape(c, (x, y) => ({ x: x + dx, y: y + dy })) : c;
    });
  }

  function copySelection() {
    const list = shapesOf().filter((s) => selected.has(s.id));
    if (!list.length) return;
    shotClip = null; // copying shapes replaces the screen shot
    clipboard = JSON.parse(JSON.stringify(list));
    pasteCount = 0;
  }

  function cutSelection() {
    if (!selected.size) return;
    copySelection();
    deleteSelected();
  }

  // Each paste lands slightly further along, so repeated pastes are visible
  function pasteClipboard() {
    if (!clipboard || !clipboard.length) return;
    finishEditing();
    const before = snapshot();
    pasteCount++;
    const off = 20 * pasteCount;
    const copies = cloneWithNewIds(clipboard, off, off);
    for (const c of copies) if (c.doc) { delete c.doc; delete c.pg; } // a pasted page starts its own picture
    for (const c of copies) shapesOf().push(c);
    selected = new Set(copies.map((c) => c.id));
    commit(before);
    render();
  }

  // Arrow keys move the selection: 1 unit, or 10 with Shift
  function nudgeSelection(dx, dy) {
    const before = snapshot();
    detachSelectedLines();
    board().shapes = shapesOf().map((s) =>
      selected.has(s.id) ? mapShape(s, (x, y) => ({ x: x + dx, y: y + dy })) : s
    );
    commit(before);
    render();
  }

  /* ---------- Laser pointer & quick colour ---------- */

  const LASER_MS = 1200; // how long a laser trail stays visible
  let laserTrail = []; // { x, y, t }: points drawn by the laser, not part of the board
  let laserRunning = false;
  let laserColor = "#e03131"; // Red, Blue or Green (chosen from the laser menu)
  let laserMenuOpen = false;
  let laserMenuEl = null;
  const COVER_MS = 1500; // a cover moves in or out in 1.5 seconds
  let coverAnim = null; // the cover that is moving now: { id, dir: out | in, t0 }
  let zDrag = null; // a drag with the Spot Light or Reveal tool: { tool, x, y }
  let zArea = null; // the box being dragged: { x1, y1, x2, y2 }
  let spotRect = null; // the Spot Light area that stays on the board until dismissed

  function renderLaserMenu() {
    if (laserMenuEl) laserMenuEl.style.display = laserMenuOpen ? "flex" : "none";
  }

  // Keeps the trail fading until it has disappeared
  function startLaserFade() {
    if (laserRunning) return;
    laserRunning = true;
    const step = () => {
      const now = Date.now();
      laserTrail = laserTrail.filter((q) => now - q.t < LASER_MS);
      render();
      if (laserTrail.length) requestAnimationFrame(step);
      else laserRunning = false;
    };
    requestAnimationFrame(step);
  }

  function drawLaser(z) {
    if (laserTrail.length < 2) return;
    const now = Date.now();
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = 4 / z;
    for (let i = 1; i < laserTrail.length; i++) {
      const a = laserTrail[i - 1];
      const b = laserTrail[i];
      const alpha = Math.max(0, 1 - (now - b.t) / LASER_MS);
      ctx.strokeStyle = withAlpha(laserColor, alpha);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Colour 1-8 from the palette: applies to the selection, or to the next shape
  function applyColorIndex(i) {
    const c = PALETTE[i - 1];
    if (c) applyStyle({ stroke: c });
  }

  /* ---------- Camera ---------- */

  let camMenuOpen = false;
  let shotMode = null; // "image" or "text" while an area is being chosen
  let shotDrag = null; // world point where the current drag started
  let shotArea = null; // chosen rectangle { x1, y1, x2, y2 } in world units
  let shotBarEl = null; // OK / Cancel bar shown after an area is chosen
  let shotClip = null; // last screen shot: { kind: "image", ref, w, h } or { kind: "text", text, fontSize, stroke, family }
  let lastWorld = { x: 0, y: 0 }; // last mouse position on the board, where a paste lands
  let calcMenuOpen = false;
  let calcMenuEl = null;
  let camMenuEl = null;
  let camCam = null; // webcam stream
  let camVirt = null; // the board's picture as a video stream
  let camShape = "rect"; // "rect" or "round"
  let dragCam = null; // offset while the preview box is being dragged
  let resizeCam = null; // start size and pointer while the corner handle is dragged

  function stopStream(stream) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
  }

  // One preview box shows the virtual camera if it is on, otherwise the webcam
  // Puts the resize handle just outside the preview's bottom-right corner
  function placeCamResize() {
    const box = document.getElementById("cam-box");
    const grip = document.getElementById("cam-resize");
    if (!box || !grip) return;
    grip.style.left = box.offsetLeft + box.offsetWidth - 8 + "px";
    grip.style.top = box.offsetTop + box.offsetHeight - 8 + "px";
  }

  function refreshPreview() {
    const stream = camVirt || camCam;
    let box = document.getElementById("cam-box");
    if (!stream) {
      if (box) box.remove();
      const grip = document.getElementById("cam-resize");
      if (grip) grip.remove();
      return;
    }
    if (!box) {
      box = document.createElement("div");
      box.id = "cam-box";
      box.innerHTML = '<div class="cb-title"></div><video autoplay muted playsinline></video>';
      box.style.left = window.innerWidth - 272 + "px";
      box.style.top = "56px";
      box.style.right = "auto";
      // Drag anywhere on the picture to move it inside the window
      box.addEventListener("pointerdown", (e) => {
        box.setPointerCapture(e.pointerId);
        dragCam = { dx: e.clientX - box.offsetLeft, dy: e.clientY - box.offsetTop };
      });
      box.addEventListener("pointermove", (e) => {
        if (!dragCam) return;
        const left = Math.min(window.innerWidth - box.offsetWidth, Math.max(0, e.clientX - dragCam.dx));
        const top = Math.min(window.innerHeight - box.offsetHeight, Math.max(0, e.clientY - dragCam.dy));
        box.style.left = left + "px";
        box.style.top = top + "px";
        placeCamResize();
      });
      box.addEventListener("pointerup", () => {
        dragCam = null;
      });
      document.body.appendChild(box);

      // Resize handle at the bottom-right corner, outside the picture so every shape can use it
      const grip = document.createElement("div");
      grip.id = "cam-resize";
      grip.title = "Drag to resize (keeps proportions)";
      grip.addEventListener("pointerdown", (e) => {
        grip.setPointerCapture(e.pointerId);
        resizeCam = { x: e.clientX, w: box.offsetWidth, left: box.offsetLeft, top: box.offsetTop };
      });
      grip.addEventListener("pointermove", (e) => {
        if (!resizeCam) return;
        const square = box.classList.contains("round") || box.classList.contains("octagon");
        const maxH = window.innerHeight - resizeCam.top;
        const maxW = Math.min(window.innerWidth - resizeCam.left, square ? maxH : (maxH * 16) / 9);
        const w = Math.min(maxW, Math.max(120, resizeCam.w + (e.clientX - resizeCam.x)));
        box.style.width = w + "px";
        box.style.height = square ? w + "px" : "";
        placeCamResize();
      });
      grip.addEventListener("pointerup", () => {
        resizeCam = null;
      });
      document.body.appendChild(grip);
    }
    placeCamResize();
    box.classList.toggle("round", camShape === "round");
    box.classList.toggle("octagon", camShape === "octagon");
    const video = box.querySelector("video");
    if (video.srcObject !== stream) video.srcObject = stream;
    box.querySelector(".cb-title").textContent = camVirt ? "Virtual camera (PADA)" : "Camera";
    placeCamResize();
  }

  async function runCamAction(action) {
    if (action === "rect" || action === "round" || action === "octagon") {
      camShape = action;
      action = "show";
      const box = document.getElementById("cam-box");
      if (box) {
        box.style.width = "";
        box.style.height = "";
      }
    }
    if (action === "show") {
      if (!camCam) {
        try {
          camCam = await navigator.mediaDevices.getUserMedia({ video: true });
        } catch (err) {
          alert("Could not start the camera: " + err.message);
          return;
        }
      }
    } else if (action === "off") {
      stopStream(camCam);
      camCam = null;
    }
    refreshPreview();
  }

  // Closes every toolbar pop-up (Eraser, Laser, Camera and Calculator menus)
  function closeToolPopups() {
    eraserMenuOpen = false;
    laserMenuOpen = false;
    camMenuOpen = false;
    calcMenuOpen = false;
    renderEraserMenu();
    renderLaserMenu();
    renderCamMenu();
    renderCalcMenu();
  }

  function renderCalcMenu() {
    if (calcMenuEl) calcMenuEl.style.display = calcMenuOpen ? "flex" : "none";
  }

  function renderCamMenu() {
    if (camMenuEl) camMenuEl.style.display = camMenuOpen ? "flex" : "none";
  }

  /* ---------- Screen Shot: copy an area of the board as an image or as plain text ---------- */

  function setShotBar(show) {
    if (!shotBarEl) {
      shotBarEl = document.createElement("div");
      shotBarEl.id = "shot-bar";
      shotBarEl.innerHTML =
        '<span class="sb-hint"></span><button data-shot="ok">OK</button><button data-shot="cancel">Cancel</button>';
      shotBarEl.addEventListener("pointerdown", (e) => e.stopPropagation());
      shotBarEl.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.dataset.shot === "ok") confirmShot();
        else cancelShot();
      });
      document.body.appendChild(shotBarEl);
    }
    shotBarEl.querySelector(".sb-hint").textContent =
      (shotMode === "text" ? "Plain text" : "Image") + " - press OK or Ctrl+C";
    shotBarEl.style.display = show ? "flex" : "none";
  }

  // Starts choosing an area; the next drag on the board selects it
  function startShot(kind) {
    shotMode = kind;
    shotDrag = null;
    shotArea = null;
    canvas.style.cursor = "crosshair";
    setShotBar(false);
    render();
  }

  function cancelShot() {
    shotMode = null;
    shotDrag = null;
    shotArea = null;
    canvas.style.cursor = "";
    setShotBar(false);
    render();
  }

  // Draws the chosen area as a dashed box (world space, drawn in render)
  function drawShotArea(z) {
    if (!shotArea) return;
    const a = shotArea;
    const x = Math.min(a.x1, a.x2);
    const y = Math.min(a.y1, a.y2);
    const w = Math.abs(a.x2 - a.x1);
    const h = Math.abs(a.y2 - a.y1);
    ctx.save();
    ctx.lineWidth = 1.5 / z;
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.strokeStyle = "#6d5bd0";
    ctx.fillStyle = "rgba(109,91,208,0.08)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  // Image: the board pixels inside the area, as a PNG
  function imageClipFrom(a) {
    const dpr = window.devicePixelRatio || 1;
    const cam = board().camera;
    const w = Math.abs(a.x2 - a.x1);
    const h = Math.abs(a.y2 - a.y1);
    const x1 = Math.min(a.x1, a.x2);
    const y1 = Math.min(a.y1, a.y2);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(w * cam.zoom * dpr));
    out.height = Math.max(1, Math.round(h * cam.zoom * dpr));
    out.getContext("2d").drawImage(
      canvas,
      (x1 * cam.zoom + cam.x) * dpr,
      (y1 * cam.zoom + cam.y) * dpr,
      w * cam.zoom * dpr,
      h * cam.zoom * dpr,
      0,
      0,
      out.width,
      out.height
    );
    const ref = newId();
    IMAGE_STORE.set(ref, out.toDataURL("image/png"));
    return { kind: "image", ref, w, h };
  }

  // Plain text: the text of the text and note boxes inside the area, top to bottom
  function textClipFrom(a) {
    const x1 = Math.min(a.x1, a.x2), x2 = Math.max(a.x1, a.x2);
    const y1 = Math.min(a.y1, a.y2), y2 = Math.max(a.y1, a.y2);
    const inside = shapesOf().filter((s) => {
      if (s.type !== "text" && s.type !== "note") return false;
      const b = bounds(s);
      return b.x2 >= x1 && b.x1 <= x2 && b.y2 >= y1 && b.y1 <= y2 && (s.text || "").trim() !== "";
    });
    if (!inside.length) return null;
    inside.sort((p, q) => bounds(p).y1 - bounds(q).y1 || bounds(p).x1 - bounds(q).x1);
    const first = inside[0];
    return {
      kind: "text",
      text: inside.map((s) => s.text).join("\n"),
      fontSize: first.fontSize || currentStyle.fontSize,
      stroke: first.stroke || currentStyle.stroke,
      family: first.family || currentStyle.family,
    };
  }

  // Text shapes and pictures are needed to decide how "As Plain Text" reads the area
  const TESSERACT_URL = "https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.0.4/tesseract.min.js";
  const PICTURE_TYPES = ["image", "video", "deck", "clip", "table"];

  function inArea(s, a) {
    const x1 = Math.min(a.x1, a.x2), x2 = Math.max(a.x1, a.x2);
    const y1 = Math.min(a.y1, a.y2), y2 = Math.max(a.y1, a.y2);
    const b = bounds(s);
    return b.x2 >= x1 && b.x1 <= x2 && b.y2 >= y1 && b.y1 <= y2;
  }

  // Copies what is drawn on the board inside the area (pictures, videos, PDF pages, text) onto white
  function boardPicture(a) {
    const dpr = window.devicePixelRatio || 1;
    const cam = board().camera;
    const x1 = Math.min(a.x1, a.x2), y1 = Math.min(a.y1, a.y2);
    const sw = Math.abs(a.x2 - a.x1) * cam.zoom * dpr;
    const sh = Math.abs(a.y2 - a.y1) * cam.zoom * dpr;
    const k = Math.min(4, Math.max(2, 1400 / Math.max(sw, sh, 1))); // bigger picture reads better
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(sw * k));
    out.height = Math.max(1, Math.round(sh * k));
    const g = out.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(canvas, (x1 * cam.zoom + cam.x) * dpr, (y1 * cam.zoom + cam.y) * dpr, sw, sh, 0, 0, out.width, out.height);
    return out;
  }

  // Reads the text in the picture with OCR (English and Bangla)
  async function ocrText(a) {
    const pic = boardPicture(a);
    await loadScript(TESSERACT_URL, () => window.Tesseract);
    const pr = progressStart("Reading text");
    try {
      const res = await window.Tesseract.recognize(pic, "eng+ben", {
        logger: (m) => {
          if (m.status === "recognizing text") pr.set(Math.round(m.progress * 100), 100);
        },
      });
      return res.data.text.replace(/\n{3,}/g, "\n\n").trim();
    } finally {
      pr.end();
    }
  }

  // OK / Ctrl+C: keep the chosen area as a screen shot and leave the mode
  async function confirmShot() {
    const a = shotArea;
    const mode = shotMode;
    if (!a) return;
    cancelShot(); // clears the dashed box, so it is not part of the picture
    try {
      let clip;
      if (mode === "text") {
        // Pictures, videos, PDF pages and tables are read with OCR; plain typed text is copied as it is
        const hasPicture = shapesOf().some((s) => PICTURE_TYPES.includes(s.type) && inArea(s, a));
        if (hasPicture) {
          const text = await ocrText(a);
          clip = text
            ? { kind: "text", text, fontSize: currentStyle.fontSize, stroke: currentStyle.stroke, family: currentStyle.family }
            : null;
        } else clip = textClipFrom(a);
        if (!clip) {
          alert("No text found in the selected area.");
          return;
        }
      } else {
        clip = imageClipFrom(a);
      }
      shotClip = clip;
    } catch (err) {
      alert("Could not read the text: " + err.message);
    }
  }

  // Ctrl+V after a screen shot: pastes at the mouse position; the new piece can then be moved and resized
  function pasteShot() {
    const c = shotClip;
    if (!c) return;
    finishEditing();
    const before = snapshot();
    const at = lastWorld;
    let s;
    if (c.kind === "image") {
      s = {
        id: newId(),
        type: "image",
        ref: c.ref,
        x0: at.x - c.w / 2,
        y0: at.y - c.h / 2,
        x1: at.x + c.w / 2,
        y1: at.y + c.h / 2,
        transparency: 0,
        blur: 0,
      };
    } else {
      s = {
        id: newId(),
        type: "text",
        text: c.text,
        x0: at.x,
        y0: at.y,
        x1: at.x,
        y1: at.y + lineHeightOf(c.fontSize),
        fontSize: c.fontSize,
        stroke: c.stroke,
        family: c.family,
        transparency: currentStyle.transparency,
        blur: currentStyle.blur,
      };
      fitTextBox(s);
    }
    shapesOf().push(s);
    selected = new Set([s.id]);
    commit(before);
    render();
  }

  /* ---------- Undo history ---------- */

  function snapshot() {
    return JSON.stringify(shapesOf());
  }

  // Call with the snapshot taken at the start of an action; stores it if the shapes changed
  function commit(before) {
    if (snapshot() === before) return;
    const h = board().history;
    h.push(before);
    if (h.length > MAX_HISTORY) h.shift();
    board().redo = [];
  }

  // Restores a saved state and keeps the current one for the opposite action
  function restore(from, to) {
    if (!from.length) return;
    to.push(snapshot());
    board().shapes = JSON.parse(from.pop());
    const ids = new Set(shapesOf().map((s) => s.id));
    for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
    render();
  }

  function undo() {
    if (!board().redo) board().redo = [];
    restore(board().history, board().redo);
  }

  function redo() {
    if (!board().redo) board().redo = [];
    restore(board().redo, board().history);
  }

  function deleteSelected() {
    if (!selected.size) return;
    const before = snapshot();
    const focus = pageFocus ? shapesOf().find((s) => s.id === pageFocus) : null;
    if (focus && focus.doc && [...selected].every((id) => shapesOf().some((s) => s.id === id && s.doc === focus.doc))) {
      // one page of a document: the other pages close the gap
      const docId = focus.doc;
      board().shapes = shapesOf().filter((s) => s.id !== focus.id);
      const rest = docPages(docId);
      selected.clear();
      pageFocus = null;
      if (rest.length) layoutDoc(docId, rest[0].x1 - rest[0].x0);
      commit(before);
      render();
      return;
    }
    board().shapes = shapesOf().filter((s) => !selected.has(s.id));
    selected.clear();
    commit(before);
    render();
  }

  /* ---------- Text & sticky notes ---------- */

  const FONT_FAMILY = '"Virgil", "Nirmala UI", "Segoe UI", system-ui, sans-serif';

  // Font choices for text and notes (the key is stored on each shape)
  const FAMILIES = {
    virgil: { label: "Hand (Virgil)", css: FONT_FAMILY },
    mono: { label: "Monospace", css: '"PADA Mono", Consolas, "Courier New", monospace' },
    sans: { label: "Sans", css: '"Segoe UI", system-ui, sans-serif' },
  };
  const familyOf = (s) => (FAMILIES[s.family] || FAMILIES.virgil).css;
  const NOTE_FILL = "#fff1a8";
  const NOTE_STROKE = "#d9c34a";
  const NOTE_W = 200;
  const NOTE_H = 160;
  const NOTE_PAD = 12;

  let editingId = null; // id of the shape whose text is being edited
  let editBefore = null; // snapshot to record in undo history when editing ends
  let editor = null; // the textarea overlay
  let lastRange = null; // { id, from, to }: the characters last selected in the editor, for word styling

  const sizeOf = (s) => s.fontSize || TEXT_SIZE;

  // Narrowest width a text box can have: its longest word, since wrapping never splits a word
  function minTextWidth(s) {
    setTextFont(sizeOf(s));
    return Math.max(8, ...String(s.text).split(/\s+/).map((w) => ctx.measureText(w).width));
  }
  const lineHeightOf = (size) => Math.round(size * 1.35);

  // Font for one run of characters; alphabetic baseline so lines of mixed sizes line up
  function setCharFont(size, css = FONT_FAMILY, bold = false, italic = false) {
    ctx.font = `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px ${css}`;
    ctx.textBaseline = "alphabetic";
  }

  // Lays out a text or note. maxW = Infinity means no wrapping (lines break only at \n).
  // Words wrap as whole words; each character keeps its own size and background (s.attrs[i]).
  function layoutRich(s, maxW) {
    const text = String(s.text || "");
    const attrs = s.attrs || [];
    const base = sizeOf(s);
    const lines = [];
    let line = { items: [], w: 0, size: base };
    let word = [];
    let wordStr = "";
    let maxWordW = 0;
    let maxLineW = 0;

    const endLine = () => {
      lines.push(line);
      maxLineW = Math.max(maxLineW, line.w);
      line = { items: [], w: 0, size: base };
    };
    const flushWord = () => {
      if (!word.length) return;
      const ww = word.reduce((t, it) => t + it.w, 0);
      maxWordW = Math.max(maxWordW, ww);
      if (line.items.length && line.w + ww > maxW) endLine();
      for (const it of word) {
        line.items.push(it);
        line.w += it.w;
        line.size = Math.max(line.size, it.size);
      }
      word = [];
      wordStr = "";
    };

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const a = attrs[i] || {};
      const size = a.size || base;
      if (ch === "\n") {
        flushWord();
        endLine();
        continue;
      }
      const fnt = a.font || (/[\u0980-\u09FF]/.test(ch) ? "Nirmala UI" : null);
      const css = fnt ? `"${fnt}", sans-serif` : familyOf(s);
      setCharFont(size, css, !!a.b, !!a.i);
      let charWidth;
      if (ch === " ") charWidth = ctx.measureText(ch).width;
      else {
        const before = wordStr ? ctx.measureText(wordStr).width : 0;
        wordStr += ch;
        charWidth = ctx.measureText(wordStr).width - before;
      }
      const item = {
        t: ch,
        w: charWidth,
        size,
        bg: a.bg || null,
        color: a.color || null,
        b: !!a.b,
        i: !!a.i,
        font: fnt,
        algn: a.algn || null,
      };
      if (ch === " ") {
        flushWord();
        line.items.push(item);
        line.w += item.w;
        line.size = Math.max(line.size, size);
      } else {
        word.push(item);
      }
    }
    flushWord();
    endLine();

    for (const ln of lines) {
      ln.h = lineHeightOf(ln.size);
      ln.base = Math.round(ln.size * 1.05);
    }
    return { lines, maxWordW, maxLineW, height: lines.reduce((t, ln) => t + ln.h, 0) };
  }

  // Keeps per-character formatting aligned when the text is edited: typed characters take the style before them
  function diffAttrs(oldT, newT, oldA = []) {
    let p = 0;
    while (p < oldT.length && p < newT.length && oldT[p] === newT[p]) p++;
    let q = 0;
    while (q < oldT.length - p && q < newT.length - p && oldT[oldT.length - 1 - q] === newT[newT.length - 1 - q]) q++;
    const inherit = p > 0 ? oldA[p - 1] || null : null;
    const head = Array.from({ length: p }, (_, i) => oldA[i] || null);
    const mid = Array.from({ length: newT.length - p - q }, () => (inherit ? { ...inherit } : null));
    const tail = Array.from({ length: q }, (_, i) => oldA[oldT.length - q + i] || null);
    return [...head, ...mid, ...tail];
  }

  // Applies a per-word style (size or background) to the characters selected in the editor
  function applyWordFormat(patch) {
    const r = lastRange;
    if (!r || !selected.has(r.id) || r.from === r.to) return;
    const s = shapesOf().find((x) => x.id === r.id);
    if (!s) return;
    const before = snapshot();
    const attrs = Array.from({ length: (s.text || "").length }, (_, i) => (s.attrs && s.attrs[i]) || null);
    for (let i = r.from; i < r.to; i++) attrs[i] = { ...(attrs[i] || {}), ...patch };
    s.attrs = attrs;
    if (s.type === "text" || s.type === "note") fitTextBox(s);
    lastRange = null;
    commit(before);
    render();
  }

  function setTextFont(size = TEXT_SIZE) {
    ctx.font = `${size}px ${FONT_FAMILY}`;
    ctx.textBaseline = "top";
  }

  // Wraps text to maxWidth. Breaks by character, so Bangla and English both wrap.
  function wrapText(text, maxWidth) {
    const lines = [];
    for (const para of String(text).split("\n")) {
      let line = "";
      for (const ch of para) {
        const next = line + ch;
        if (line && ctx.measureText(next).width > maxWidth) {
          lines.push(line);
          line = ch;
        } else {
          line = next;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  function drawBoxText(s) {
    const b = bounds(s);
    ctx.save();
    if (s.type === "note") {
      // Notes start yellow; a Fill colour chosen in the panel replaces it (none = transparent)
      const fill = s.fill === undefined ? NOTE_FILL : s.fill;
      ctx.strokeStyle = NOTE_STROKE;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1, 4);
      if (fill) {
        ctx.fillStyle = withAlpha(fill, 1 - (s.transparency ?? 0) / 100);
        ctx.fill();
      }
      ctx.stroke();
    }
    // The shape being edited is shown by the textarea instead
    if (s.id !== editingId && s.text) {
      const pad = s.type === "note" ? NOTE_PAD : 0;
      const maxW = s.type === "text" && s.autoW !== false ? Infinity : b.x2 - b.x1 - 2 * pad;
      const lay = layoutRich(s, maxW);
      requestSpell(String(s.text).match(/[A-Za-z]{2,}(?:'[A-Za-z]+)?/g) || []);
      let y = b.y1 + pad;
      for (const line of lay.lines) {
        let x = b.x1 + pad;
        for (const it of line.items) {
          if (it.bg) {
            ctx.fillStyle = it.bg;
            ctx.fillRect(x, y, it.w, line.h);
          }
          x += it.w;
        }
        drawLineRuns(line.items, b.x1 + pad, y + line.base, s.stroke || PALETTE[0], familyOf(s));
        y += line.h;
      }
    }
    if (s.id !== editingId && s.text && s.type !== "image") {
      const pad2 = s.type === "note" ? NOTE_PAD : 0;
      const maxW2 = s.type === "text" && s.autoW !== false ? Infinity : b.x2 - b.x1 - 2 * pad2;
      drawSpellMarks(s, layoutRich(s, maxW2), b, pad2);
    }
    ctx.restore();
  }

  // A text shape grows to fit its lines. Notes keep the size the user gave them.
  function fitTextBox(s) {
    const b = bounds(s);
    const isNote = s.type === "note";
    const pad = isNote ? NOTE_PAD : 0;
    const probe = layoutRich(s, Infinity);
    const minW = probe.maxWordW + 2 * pad;
    const w = !isNote && s.autoW !== false ? Math.max(8, probe.maxLineW) : Math.max(minW, b.x2 - b.x1);
    const lay = layoutRich(s, w - 2 * pad);
    const h = isNote
      ? Math.max(s.noteH || NOTE_H, lay.height + 2 * pad)
      : Math.max(lay.height, lineHeightOf(sizeOf(s)));
    s.x0 = b.x1;
    s.y0 = b.y1;
    s.x1 = b.x1 + w;
    s.y1 = b.y1 + h;
  }

  // After a resize, text shapes keep their new width (no longer auto-sized) and wrap to it
  function refitTexts() {
    for (const s of shapesOf()) {
      if ((s.type !== "text" && s.type !== "note") || !selected.has(s.id)) continue;
      s.autoW = false;
      fitTextBox(s);
    }
  }

  function startTextAt(p) {
    const before = snapshot();
    const s = {
      id: newId(),
      type: "text",
      text: "",
      x0: p.x,
      y0: p.y,
      x1: p.x,
      y1: p.y + lineHeightOf(currentStyle.fontSize),
      fontSize: currentStyle.fontSize,
      stroke: currentStyle.stroke,
      family: currentStyle.family,
      transparency: currentStyle.transparency,
      blur: currentStyle.blur,
    };
    shapesOf().push(s);
    beginEdit(s, before);
  }

  // Places the textarea over the shape, in screen coordinates
  function positionEditor() {
    const s = shapesOf().find((x) => x.id === editingId);
    if (!editor || !s) return;
    const cam = board().camera;
    const z = cam.zoom;
    const r = canvas.getBoundingClientRect();
    const b = bounds(s);
    const isNote = s.type === "note";
    const pad = isNote ? NOTE_PAD : 0;
    const boxW = b.x2 - b.x1 - 2 * pad;

    editor.style.left = r.left + cam.x + (b.x1 + pad) * z + "px";
    editor.style.top = r.top + cam.y + (b.y1 + pad) * z + "px";
    const fixedText = isNote || s.autoW === false;
    editor.style.width = (fixedText ? boxW * z : Math.max(isNote ? 10 : 120, boxW * z + (isNote ? 0 : 12))) + "px";
    const size = sizeOf(s);
    editor.style.fontSize = size * z + "px";
    editor.style.lineHeight = lineHeightOf(size) * z + "px";
    editor.style.whiteSpace = isNote || s.autoW === false ? "pre-wrap" : "pre";
    editor.style.color = s.stroke || PALETTE[0];
    editor.style.fontFamily = familyOf(s);
    editor.style.height = "auto";
    editor.style.height = Math.max(lineHeightOf(size) * z, editor.scrollHeight) + "px";
  }

  function beginEdit(s, before) {
    editingId = s.id;
    editBefore = before;
    lastRange = null;

    editor = document.createElement("textarea");
    editor.className = "editor";
    editor.value = s.text || "";
    editor.spellcheck = true;
    document.body.appendChild(editor);

    editor.addEventListener("input", () => {
      const cur = shapesOf().find((x) => x.id === editingId);
      if (!cur) return;
      cur.attrs = diffAttrs(cur.text || "", editor.value, cur.attrs);
      cur.text = editor.value;
      if (cur.type === "text" || cur.type === "note") fitTextBox(cur);
      positionEditor();
      render();
    });
    // Remember which characters are selected, so a word style can be applied after the editor closes
    const saveRange = () => {
      if (editingId !== null) lastRange = { id: editingId, from: editor.selectionStart, to: editor.selectionEnd };
    };
    editor.addEventListener("select", saveRange);
    editor.addEventListener("keyup", saveRange);
    editor.addEventListener("mouseup", saveRange);
    editor.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finishEditing();
      }
    });
    editor.addEventListener("blur", finishEditing);

    positionEditor();
    render();
    // Focus after the current pointer event finishes; focusing during pointerdown
    // lets the browser's mousedown focus change blur the editor immediately.
    requestAnimationFrame(() => {
      if (editor) editor.focus();
    });
  }

  // Ends the current edit: saves the text, removes the shape if it is empty, records undo history
  function finishEditing() {
    if (!editor) return;
    const ed = editor;
    const id = editingId;
    const before = editBefore;
    editor = null;
    editingId = null;
    editBefore = null;
    ed.remove();

    const s = shapesOf().find((x) => x.id === id);
    if (s) {
      s.text = ed.value;
      if (!s.text.trim()) {
        board().shapes = shapesOf().filter((x) => x !== s);
        selected.delete(id);
      } else {
        if (s.type === "text" || s.type === "note") fitTextBox(s);
        selected = new Set([id]);
      }
    }
    if (before !== undefined) commit(before);
    render();
  }

  /* ---------- Rendering ---------- */

  // In a narrow window the toolbar wraps onto several rows; the style panel is placed above it
  function placePanels() {
    if (!styleEl) return;
    const dock = toolbarEl.dataset.dock;
    if (dock === "t" || dock === "b") {
      // a column toolbar: the style panel stands beside it, as a column
      const r = toolbarEl.getBoundingClientRect();
      styleEl.style.bottom = "auto";
      styleEl.style.transform = "none";
      styleEl.style.flexDirection = "column";
      // beside the button of the active tool (N, T, R, D, ...), so the panel follows the tool
      const toolBtn = toolbarEl.querySelector('[data-tool="' + tool + '"]');
      const anchorTop = toolBtn ? toolBtn.getBoundingClientRect().top : r.top;
      styleEl.style.top = Math.max(8, Math.min(anchorTop, window.innerHeight - styleEl.offsetHeight - 8)) + "px";
      if (dock === "t") {
        styleEl.style.left = "auto";
        styleEl.style.right = window.innerWidth - r.left + 12 + "px";
      } else {
        styleEl.style.right = "auto";
        styleEl.style.left = r.right + 12 + "px";
      }
    } else {
      styleEl.style.left = "";
      styleEl.style.right = "";
      styleEl.style.top = "";
      styleEl.style.transform = "";
      styleEl.style.flexDirection = "";
      styleEl.style.bottom = toolbarEl.offsetHeight + 16 + 10 + "px";
    }
  }

  function resize() {
    scaleToolbarMenus();
    placePanels();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    render();
  }

  function render() {
    syncBindings();
    spellHits = [];
    const dpr = window.devicePixelRatio || 1;
    const cam = board().camera;
    const z = cam.zoom;

    // Clear in screen space
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = board().bg;
    const transparent = bg === "transparent";
    if (transparent) {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    } else {
      ctx.fillStyle = bg || "#ffffff";
      ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
    }
    document.documentElement.classList.toggle("board-transparent", transparent);

    // Draw in world space
    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * cam.x, dpr * cam.y);
    ctx.strokeStyle = "#1d1b2e";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    drawGrid(z);
    for (const s of shapesOf()) drawWithStyle(s);
    if (drawing) drawWithStyle(drawing);
    drawSelection(z);
    drawEndpoints(z);
    drawNoteHandle(z);
    drawPolyDraft(z);
    drawSnapGuides(z);
    drawLaser(z);
    drawMarquee(z);
    drawShotArea(z);
    drawZArea(z);
    drawSpotlight(z);
    drawBindHint(z);
    drawRotateButton(z);
    if (editor) positionEditor();
    renderStyle();
    placeVideoUI();
    placeDeckUI();
    renderMagnifier();
  }

  // Applies the shape's opacity and blur around its normal drawing
  function drawWithStyle(s) {
    ctx.save();
    if (s.angle) {
      const c = centerOf(s);
      ctx.translate(c.x, c.y);
      ctx.rotate(s.angle);
      ctx.translate(-c.x, -c.y);
    }
    ctx.filter = s.blur ? `blur(${s.blur}px)` : "none";
    drawShape(s);
    ctx.restore();
  }

  // Clip art: drawn from its vector paths as lines (no picture file), so it stays sharp at any size
  function clipParts(svgInner) {
    const cache = (window.PADA_CLIP_CACHE ||= new Map());
    if (cache.has(svgInner)) return cache.get(svgInner);
    svgInner = svgInner.replace(/<metadata[\s\S]*?<\/metadata>/g, "").replace(/<\?xml[^>]*\?>/g, "");
    const doc = new DOMParser().parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg">${svgInner}</svg>`,
      "image/svg+xml"
    );
    const parts = [];
    for (const el of Array.from(doc.documentElement.children)) {
      const num = (n) => Number(el.getAttribute(n) || 0);
      const tag = el.localName;
      let p;
      if (tag === "path") p = new Path2D(el.getAttribute("d") || "");
      else if (tag === "circle") {
        p = new Path2D();
        p.arc(num("cx"), num("cy"), num("r"), 0, Math.PI * 2);
      } else if (tag === "ellipse") {
        p = new Path2D();
        p.ellipse(num("cx"), num("cy"), num("rx"), num("ry"), 0, 0, Math.PI * 2);
      } else if (tag === "rect") {
        p = new Path2D();
        p.roundRect(num("x"), num("y"), num("width"), num("height"), num("rx"));
      } else continue;
      const m = (el.getAttribute("transform") || "").match(/rotate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+)[\s,]+([-\d.]+))?\s*\)/);
      if (m) {
        const cx = Number(m[2] || 0);
        const cy = Number(m[3] || 0);
        const mat = new DOMMatrix().translate(cx, cy).rotate(Number(m[1])).translate(-cx, -cy);
        const turned = new Path2D();
        turned.addPath(p, mat);
        p = turned;
      }
      const dash = (el.getAttribute("stroke-dasharray") || "").split(/[\s,]+/).filter(Boolean).map(Number);
      parts.push({ path: p, dash, width: Number(el.getAttribute("stroke-width") || 3) });
    }
    cache.set(svgInner, parts);
    return parts;
  }

  function drawClip(s) {
    const b = bounds(s);
    ctx.save();
    ctx.translate(b.x1, b.y1);
    ctx.scale((b.x2 - b.x1) / 100, (b.y2 - b.y1) / 100);
    ctx.strokeStyle = s.stroke || "#1d1b2e";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const part of clipParts(s.svg)) {
      ctx.lineWidth = part.width * 0.5;
      ctx.setLineDash(part.dash);
      ctx.stroke(part.path);
    }
    ctx.restore();
  }

  // Dash pattern of a line or an arrow: solid, dashed or dotted
  function dashPattern(s) {
    const w = s.width || 2;
    if (s.dash === "dashed") return [w * 4, w * 3];
    if (s.dash === "dotted") return [0.01, w * 2.5];
    return [];
  }

  // One arrow head at (x, y); ang is the direction of travel towards that point
  function arrowHead(x, y, ang, size) {
    ctx.moveTo(x - size * Math.cos(ang - 0.45), y - size * Math.sin(ang - 0.45));
    ctx.lineTo(x, y);
    ctx.lineTo(x - size * Math.cos(ang + 0.45), y - size * Math.sin(ang + 0.45));
  }

  // The path of a line or an arrow: sharp (straight), round (curved) or elbow (right angles), and its heads
  function linkPath(s, heads) {
    const size = 14;
    let P0;
    let P1;
    let startDir;
    let endDir;
    if (s.arrowType === "elbow") {
      const P = elbowPts(s);
      ctx.moveTo(P[0].x, P[0].y);
      for (let i = 1; i < P.length; i++) ctx.lineTo(P[i].x, P[i].y);
      const n = P.length;
      P0 = P[0];
      P1 = P[n - 1];
      startDir = Math.atan2(P[1].y - P[0].y, P[1].x - P[0].x);
      endDir = Math.atan2(P[n - 1].y - P[n - 2].y, P[n - 1].x - P[n - 2].x);
    } else if (s.arrowType === "round") {
      const c = s.ctrl || { x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 };
      P0 = { x: s.x0, y: s.y0 };
      P1 = { x: s.x1, y: s.y1 };
      ctx.moveTo(P0.x, P0.y);
      ctx.quadraticCurveTo(c.x, c.y, P1.x, P1.y);
      startDir = Math.atan2(c.y - P0.y, c.x - P0.x);
      endDir = Math.atan2(P1.y - c.y, P1.x - c.x);
    } else {
      P0 = { x: s.x0, y: s.y0 };
      P1 = { x: s.x1, y: s.y1 };
      ctx.moveTo(P0.x, P0.y);
      ctx.lineTo(P1.x, P1.y);
      startDir = endDir = Math.atan2(P1.y - P0.y, P1.x - P0.x);
    }
    if (!heads) return;
    const h = s.head || "end";
    if (h === "end" || h === "both") arrowHead(P1.x, P1.y, endDir, size);
    if (h === "start" || h === "both") arrowHead(P0.x, P0.y, startDir + Math.PI, size);
  }

  function drawShape(s) {
    if (s.cover) {
      // a cover hides what is under it; while it moves, only the part still covering is drawn
      const cb = bounds(s);
      const w = cb.x2 - cb.x1;
      let vx1 = cb.x1;
      const an = coverAnim && coverAnim.id === s.id ? coverAnim : null;
      if (an) {
        const p = Math.min(1, (performance.now() - an.t0) / COVER_MS);
        if (an.dir === "out") {
          // revealed: the cover is wiped away from left to right
          if (p >= 1) return;
          vx1 = cb.x1 + p * w;
        } else {
          // covered again: the cover comes back from right to left
          vx1 = cb.x2 - p * w;
        }
      } else if (s.revealed) {
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(vx1, cb.y1, cb.x2 - vx1, cb.y2 - cb.y1);
      return;
    }
    if (s.type === "clip") {
      drawClip(s);
      return;
    }
    if (s.type === "table") {
      drawTable(s);
      return;
    }
    if (s.type === "deck") {
      drawDeck(s);
      return;
    }
    if (s.type === "video") {
      const b = bounds(s);
      const v = VIDEO_STORE.get(s.ref);
      const w = b.x2 - b.x1;
      const h = b.y2 - b.y1;
      if (v && v.el.readyState >= 2) ctx.drawImage(v.el, b.x1, b.y1, w, h);
      else {
        ctx.fillStyle = "#f1f0f7";
        ctx.fillRect(b.x1, b.y1, w, h);
      }
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 2 / board().camera.zoom;
      ctx.strokeRect(b.x1, b.y1, w, h);
      return;
    }
    if (s.type === "image") {
      const b = bounds(s);
      const src = IMAGE_STORE.get(s.ref);
      if (!src) return;
      const img = imageFor(src);
      if (img.complete && img.naturalWidth) {
        if (s.doc && s.pg === 0) drawDocShadow(s.doc, docColors(s.dk).shadow);
        if (!s.doc) {
          // a picture: a yellow background shadow, the same size as the page shadow (8 px on the board)
          const off = 8 / board().camera.zoom;
          // the yellow shadow is softened (blur 2 px, about 20% of the shadow offset)
          ctx.save();
          ctx.filter = "blur(2px)";
          ctx.fillStyle = "#ffd600";
          ctx.fillRect(b.x1 + off, b.y1 + off, b.x2 - b.x1, b.y2 - b.y1);
          ctx.restore();
        }
        ctx.drawImage(img, b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
        if (s.doc) {
          ctx.strokeStyle = docColors(s.dk).border;
          ctx.lineWidth = 1 / board().camera.zoom;
          ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
        } else {
          // a picture: a black border
          ctx.strokeStyle = "#000000";
          ctx.lineWidth = 1 / board().camera.zoom;
          ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
        }
      } else {
        ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1); // placeholder until the picture has loaded
      }
      return;
    }
    if (s.type === "text" || s.type === "note") {
      drawBoxText(s);
      return;
    }
    ctx.strokeStyle = s.stroke || PALETTE[0];
    ctx.lineWidth = s.width || 2;
    // stroke style (solid, dashed, dotted) applies to lines and arrows
    const isLine = s.type === "line" || s.type === "arrow";
    ctx.setLineDash(isLine ? dashPattern(s) : []);
    ctx.lineCap = isLine && s.dash === "dotted" ? "round" : "butt";
    const x = Math.min(s.x0, s.x1);
    const y = Math.min(s.y0, s.y1);
    const w = Math.abs(s.x1 - s.x0);
    const h = Math.abs(s.y1 - s.y0);

    ctx.beginPath();
    switch (s.type) {
      case "rect":
        ctx.roundRect(x, y, w, h, 6);
        break;
      case "triangle":
        ctx.moveTo(x + w / 2, y);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
        ctx.closePath();
        break;
      case "ellipse":
        ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        break;
      case "diamond":
        ctx.moveTo(x + w / 2, y);
        ctx.lineTo(x + w, y + h / 2);
        ctx.lineTo(x + w / 2, y + h);
        ctx.lineTo(x, y + h / 2);
        ctx.closePath();
        break;
      case "line":
        linkPath(s, false);
        break;
      case "arrow":
        linkPath(s, true);
        break;
      case "polyline":
        s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        if (s.closed) ctx.closePath();
        break;
      case "pencil":
        s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        if (isClosedPencil(s)) ctx.closePath();
        break;
    }
    if (s.fill && (CLOSED.has(s.type) || isClosedPencil(s) || (s.type === "polyline" && s.closed))) {
      ctx.fillStyle = withAlpha(s.fill, 1 - (s.transparency ?? 0) / 100);
      ctx.fill();
    }
    ctx.stroke();
  }

  function drawSelection(z) {
    drawBendHandles(z);
    const sel = shapesOf().filter((s) => selected.has(s.id));
    if (!sel.length) return;

    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1 / z;
    ctx.setLineDash([5 / z, 4 / z]);
    const pad = 4 / z;
    for (const s of sel) {
      const b = bounds(s);
      const c = centerOf(s);
      ctx.save();
      if (s.angle) {
        ctx.translate(c.x, c.y);
        ctx.rotate(s.angle);
        ctx.translate(-c.x, -c.y);
      }
      ctx.strokeRect(b.x1 - pad, b.y1 - pad, b.x2 - b.x1 + 2 * pad, b.y2 - b.y1 + 2 * pad);
      ctx.restore();
    }

    ctx.setLineDash([]);
    const box = selectionBox();
    if (box && !singleLine()) {
      const hs = 8 / z;
      ctx.fillStyle = "#ffffff";
      for (const pt of Object.values(frameHandles(box))) {
        ctx.fillRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
        ctx.strokeRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
      }
    }
    ctx.restore();
  }

  function drawMarquee(z) {
    if (!gesture || (gesture.type !== "marquee" && gesture.type !== "mag")) return;
    const r = normalize(gesture.rect);
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.fillStyle = "rgba(79, 70, 229, 0.08)";
    ctx.lineWidth = 1 / z;
    ctx.setLineDash([4 / z, 4 / z]);
    ctx.fillRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
    ctx.strokeRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
    ctx.restore();
  }

  /* ---------- Tools & actions ---------- */

  function setTool(id) {
    if (polyDraft) finishPoly(false);
    tool = id;
    placePanels();
    if (typeof updateZoomVisibility === "function") updateZoomVisibility();
    styleOpen = id === "select" || SHAPE_TOOLS.has(id);
    styleHidden = false;
    closeToolPopups();
    for (const btn of toolbarEl.querySelectorAll(".tool")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.tool === id));
    }
    updateCursor();
    renderStyle();
    showStyle();
    eraserMenuOpen = false;
    renderEraserMenu();
    laserMenuOpen = false;
    renderLaserMenu();
  }

  function updateCursor() {
    if (spaceHeld || tool === "hand") canvas.style.cursor = gesture && gesture.type === "pan" ? "grabbing" : "grab";
    else if (tool === "select") canvas.style.cursor = "default";
    else if (tool === "eraser") canvas.style.cursor = "not-allowed";
    else canvas.style.cursor = "crosshair";
  }

  function hoverCursor(p) {
    if (tableBorderAt(p)) {
      canvas.style.cursor = "ew-resize";
      return;
    }
    if (noteHandleAt(p)) {
      canvas.style.cursor = "ns-resize";
      return;
    }
    const h = handleAt(p);
    if (h) canvas.style.cursor = HANDLE_CURSOR[h];
    else canvas.style.cursor = topmostAt(p) ? "move" : "default";
  }

  function eraseAt(p) {
    const m = 8 / board().camera.zoom;
    const arr = shapesOf();
    for (let i = arr.length - 1; i >= 0; i--) {
      if (!isMediaShape(arr[i]) && hitShape(arr[i], p, m)) {
        selected.delete(arr[i].id);
        arr.splice(i, 1);
        render();
        return;
      }
    }
  }

  function selectInRect(baseSet) {
    const next = new Set(baseSet);
    for (const s of shapesOf()) if (intersects(bounds(s), gesture.rect)) next.add(s.id);
    selected = next;
  }

  function addBoard() {
    boards.push({
      name: nextTabName(),
      shapes: [],
      camera: { x: 0, y: 0, zoom: 1 },
      history: [],
    });
    switchBoard(boards.length - 1);
  }

  // "Tab 01", "Tab 02", ... using the highest number in use plus one
  function nextTabName() {
    const top = boards.reduce((m, b) => Math.max(m, parseInt(b.name.replace("Tab ", ""), 10) || 0), 0);
    return `Tab ${String(top + 1).padStart(2, "0")}`;
  }

  function removeBoard(index) {
    if (boards.length === 1) return;
    finishEditing();
    boards.splice(index, 1);
    if (index < active) active--;
    else if (index === active) active = Math.min(index, boards.length - 1);
    selected = new Set();
    gesture = null;
    drawing = null;
    renderTabs();
    render();
  }

  function switchBoard(index) {
    finishEditing();
    active = index;
    selected = new Set();
    gesture = null;
    drawing = null;
    renderTabs();
    render();
  }

  /* ---------- Pointer input ---------- */

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (tool === "spotlight" || tool === "reveal") {
      // Spot Light / Reveal: a drag draws the box
      if (e.button === 0) {
        const q = eventToWorld(e);
        zDrag = { tool, x: q.x, y: q.y };
        zArea = { x1: q.x, y1: q.y, x2: q.x, y2: q.y };
        render();
      }
      return;
    }
    if (shotMode) {
      // Screen Shot: a drag chooses the area
      if (e.button === 0) {
        const q = eventToWorld(e);
        shotDrag = q;
        shotArea = { x1: q.x, y1: q.y, x2: q.x, y2: q.y };
        render();
      }
      return;
    }
    if (tool === "select" && !topmostAt(eventToWorld(e))) {
      styleHidden = true; // a click on empty canvas hides the style panel
      renderStyle();
    }
    finishEditing();
    finishCellEdit();
    const p = eventToWorld(e);
    if (tool !== "select" || !topmostAt(p) || topmostAt(p).type !== "table") {
      tableCell = null;
      hideCellMenu();
    }
    const before = snapshot();
    if (tool !== "select" || !topmostAt(p)) hideStyle();
    else showStyle();
    eraserMenuOpen = false;
    renderEraserMenu();
    camMenuOpen = false;
    renderCamMenu();
    laserMenuOpen = false;
    renderLaserMenu();
    calcMenuOpen = false;
    renderCalcMenu();

    // Pan
    if (tool === "hand" || spaceHeld || e.button === 1) {
      gesture = { type: "pan", sx: e.clientX, sy: e.clientY, camera: { ...board().camera } };
      updateCursor();
      return;
    }

    // Eraser
    if (tool === "eraser") {
      gesture = { type: "erase", before };
      eraseAt(p);
      return;
    }

    // Select tool
    if (tool === "select") {
      if (selected.size && nearRotButton(p)) {
        const box = selectionBox();
        const c = { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 };
        detachSelectedLines();
        gesture = {
          type: "rotate",
          center: c,
          startAng: Math.atan2(p.y - c.y, p.x - c.x),
          orig: cloneSelected(),
          before,
        };
        render();
        return;
      }
      const colBorder = tableBorderAt(p);
      if (colBorder) {
        selected = new Set([colBorder.s.id]);
        gesture = { type: "colw", id: colBorder.s.id, idx: colBorder.idx, startX: p.x, startW: colBorder.widths, before };
        return;
      }
      if (tool === "magnifier") {
        gesture = { type: "mag", rect: { x1: p.x, y1: p.y, x2: p.x, y2: p.y } };
        return;
      }
      if (noteHandleAt(p)) {
        gesture = { type: "notes-h", id: selectedNote().id, before };
        return;
      }
      const bh = bendHandleAt(p);
      if (bh) {
        const bs = singleLine();
        gesture = {
          type: "bend",
          id: bs.id,
          kind: bh.kind,
          seg: bh.i,
          orig: elbowPts(bs).map((q) => ({ x: q.x, y: q.y })),
          start: p,
          before,
        };
        return;
      }
      const ep = endpointAt(p);
      if (ep) {
        gesture = { type: "endpoint", id: singleLine().id, which: ep, before };
        return;
      }
      const h = handleAt(p);
      if (h) {
        detachSelectedLines();
        gesture = { type: "resize", handle: h, box: selectionBox(), angle: frameAngle(), orig: cloneSelected(), before };
        return;
      }
      const hit = topmostAt(p);
      if (hit) {
        if (hit.type === "table") {
          const cc = cellAt(hit, p);
          tableCell = cc ? { id: hit.id, r: cc.r, c: cc.c } : null;
          hideCellMenu();
        }
        styleHidden = false; // a shape was chosen: its style panel shows
        if (hit.doc && !e.shiftKey) {
          // A document moves as one: all its pages are selected; the clicked page is remembered for Delete
          pageFocus = hit.id;
          const pages = docPages(hit.doc);
          if (!pages.every((s) => selected.has(s.id))) selected = new Set(pages.map((s) => s.id));
        } else if (!e.shiftKey) pageFocus = null;
        if (e.shiftKey) {
          if (selected.has(hit.id)) selected.delete(hit.id);
          else selected.add(hit.id);
        } else if (!selected.has(hit.id)) {
          selected = new Set([hit.id]);
        }
        if (selected.has(hit.id)) {
          detachSelectedLines();
          gesture = { type: "move", start: p, orig: cloneSelected(), before };
        }
        render();
        return;
      }
      // Empty space: start a rubber-band selection
      const base = e.shiftKey ? new Set(selected) : new Set();
      if (!e.shiftKey) {
        selected.clear();
        pageFocus = null;
      }
      gesture = { type: "marquee", rect: { x1: p.x, y1: p.y, x2: p.x, y2: p.y }, base };
      render();
      return;
    }

    // Laser: a trail that fades away; it is not saved to the board
    if (tool === "laser") {
      laserTrail.push({ x: p.x, y: p.y, t: Date.now() });
      startLaserFade();
      gesture = { type: "laser" };
      return;
    }

    // Polyline: each click adds a corner; click the first corner to close the shape
    if (tool === "polyline") {
      if (!polyDraft) polyDraft = { points: [p], before };
      else if (polyDraft.points.length >= 3 && Math.hypot(p.x - polyDraft.points[0].x, p.y - polyDraft.points[0].y) <= 12 / board().camera.zoom) {
        finishPoly(true);
      } else polyDraft.points.push(p);
      render();
      return;
    }

    // Text: click to place and start typing
    if (tool === "text") {
      startTextAt(p);
      return;
    }

    // Shape tools (rect, diamond, ellipse, arrow, line, pencil) and Note (drag to size)
    drawing = { id: null, type: tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y, points: [p],
      text: "",
      stroke: currentStyle.stroke,
      width: currentStyle.width,
      fill: tool === "note" ? currentStyle.fill || NOTE_FILL : currentStyle.fill,
      fontSize: currentStyle.fontSize,
      family: currentStyle.family,
      transparency: currentStyle.transparency,
      blur: currentStyle.blur,
    };
    gesture = { type: "draw", before };
    if (tool === "arrow" || tool === "line") {
      const t = bindTarget(p);
      if (t) {
        drawing.bindStart = t.id;
        drawing.bindStartSide = nearestSide(t, p);
        const q = anchorOf(t, drawing.bindStartSide);
        drawing.x0 = q.x;
        drawing.y0 = q.y;
      }
    }
    render();
  });

  canvas.addEventListener("pointermove", (e) => {
    const p = eventToWorld(e);
    lastWorld = p;
    if (zDrag) {
      zArea = { x1: zDrag.x, y1: zDrag.y, x2: p.x, y2: p.y };
      render();
      return;
    }
    if (shotDrag) {
      shotArea = { x1: shotDrag.x, y1: shotDrag.y, x2: p.x, y2: p.y };
      render();
      return;
    }
    if (polyDraft) {
      polyCursor = p;
      render();
      return;
    }

    if (!gesture) {
      if (!spellHits.length) hideSpell();
      else if (!polyDraft) spellHoverAt(p);
      if (tool === "select") {
        const was = rotHover;
        rotHover = selected.size > 0 && nearRotButton(p);
        if (rotHover !== was) render();
        hoverCursor(p);
      }
      return;
    }

    switch (gesture.type) {
      case "pan": {
        const cam = board().camera;
        cam.x = gesture.camera.x + (e.clientX - gesture.sx);
        cam.y = gesture.camera.y + (e.clientY - gesture.sy);
        break;
      }
      case "move": {
        let dx = p.x - gesture.start.x;
        let dy = p.y - gesture.start.y;
        if (e.altKey) snapGuides = null;
        else ({ dx, dy } = snapMove(gesture.orig, dx, dy));
        applyToSelected(gesture.orig, (x, y) => ({ x: x + dx, y: y + dy }));
        break;
      }
      case "resize": {
        const r = gesture.box;
        const h = gesture.handle;
        const ang = gesture.angle || 0;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);
        const C = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
        const ow = r.x2 - r.x1;
        const oh = r.y2 - r.y1;

        // Pointer relative to the centre, in the frame's own axes
        const dx = p.x - C.x;
        const dy = p.y - C.y;
        const rel = { x: dx * cs + dy * sn, y: -dx * sn + dy * cs };

        // Edges relative to the centre; the edge opposite the dragged handle stays put
        let xA = -ow / 2;
        let xB = ow / 2;
        let yA = -oh / 2;
        let yB = oh / 2;
        if (h.includes("w")) xA = rel.x;
        if (h.includes("e")) xB = rel.x;
        if (h.includes("n")) yA = rel.y;
        if (h.includes("s")) yB = rel.y;

        // Text shapes resize sideways only; their height comes from the wrapped lines
        const textOnly = [...gesture.orig.values()].every((s) => s.type === "text" || s.type === "note");
        if (textOnly) {
          yA = -oh / 2;
          yB = oh / 2;
        }

        const lx1 = Math.min(xA, xB);
        const lx2 = Math.max(xA, xB);
        const ly1 = Math.min(yA, yB);
        const ly2 = Math.max(yA, yB);
        const nw = Math.max(1, lx2 - lx1);
        const nh = Math.max(1, ly2 - ly1);
        const sx = ow >= 1 ? nw / ow : 1;
        const sy = oh >= 1 ? nh / oh : 1;

        // New centre of the frame, in world coordinates
        const nc = { x: (lx1 + lx2) / 2, y: (ly1 + ly2) / 2 };
        const C1 = { x: C.x + nc.x * cs - nc.y * sn, y: C.y + nc.x * sn + nc.y * cs };

        applyToSelected(gesture.orig, (x, y) => {
          const ex = x - C.x;
          const ey = y - C.y;
          const ux = (ex * cs + ey * sn) * sx;
          const uy = (-ex * sn + ey * cs) * sy;
          return { x: C1.x + ux * cs - uy * sn, y: C1.y + ux * sn + uy * cs };
        });
        if (textOnly) refitTexts();
        refitVideos();
        break;
      }
      case "marquee": {
        gesture.rect.x2 = p.x;
        gesture.rect.y2 = p.y;
        selectInRect(gesture.base);
        break;
      }
      case "laser":
        laserTrail.push({ x: p.x, y: p.y, t: Date.now() });
        startLaserFade();
        break;
      case "colw": {
        const s = shapesOf().find((x) => x.id === gesture.id);
        if (s) {
          const dx = p.x - gesture.startX;
          const i = gesture.idx;
          const minW = 40;
          const total = gesture.startW[i - 1] + gesture.startW[i];
          let left = gesture.startW[i - 1] + dx;
          left = Math.min(total - minW, Math.max(minW, left));
          const ws = gesture.startW.slice();
          ws[i - 1] = left;
          ws[i] = total - left;
          s.colW = ws;
          for (let r = 0; r < s.rows; r++) growRow(s, r);
        }
        break;
      }
      case "notes-h": {
        const s = shapesOf().find((x) => x.id === gesture.id);
        if (s) {
          s.noteH = Math.max(noteMinH(s), p.y - s.y0);
          fitTextBox(s);
        }
        break;
      }
      case "endpoint": {
        const s = shapesOf().find((x) => x.id === gesture.id);
        if (s) {
          moveEndpoint(s, gesture.which, p);
          syncElbow(s);
        }
        break;
      }
      case "bend": {
        const s = shapesOf().find((x) => x.id === gesture.id);
        if (!s) break;
        if (gesture.kind === "round") {
          // the handle is the middle of the curve: the control point is set so that the curve passes it
          const P0 = { x: s.x0, y: s.y0 };
          const P1 = { x: s.x1, y: s.y1 };
          s.ctrl = { x: 2 * p.x - (P0.x + P1.x) / 2, y: 2 * p.y - (P0.y + P1.y) / 2 };
        } else {
          // the segment moves across its own direction; two new corners make the elbow
          const P = gesture.orig;
          const i = gesture.seg;
          const A = P[i];
          const B = P[i + 1];
          const horizontal = Math.abs(A.y - B.y) <= Math.abs(A.x - B.x);
          let pts;
          if (horizontal) {
            const d = p.y - gesture.start.y;
            pts = [...P.slice(0, i + 1), { x: A.x, y: A.y + d }, { x: B.x, y: B.y + d }, ...P.slice(i + 1)];
          } else {
            const d = p.x - gesture.start.x;
            pts = [...P.slice(0, i + 1), { x: A.x + d, y: A.y }, { x: A.x + d, y: B.y }, ...P.slice(i + 1)];
          }
          s.pts = orthoFix(pts);
        }
        break;
      }
      case "rotate": {
        let d = Math.atan2(p.y - gesture.center.y, p.x - gesture.center.x) - gesture.startAng;
        if (e.shiftKey) d = Math.round(d / (Math.PI / 12)) * (Math.PI / 12);
        board().shapes = shapesOf().map((s) => {
          const o = gesture.orig.get(s.id);
          return o ? { ...o, angle: (o.angle || 0) + d } : s;
        });
        break;
      }
      case "mag":
        gesture.rect.x2 = p.x;
        gesture.rect.y2 = p.y;
        break;
      case "erase":
        eraseAt(p);
        break;
      case "draw": {
        drawing.x1 = p.x;
        drawing.y1 = p.y;
        if (drawing.type === "pencil") drawing.points.push(p);
        break;
      }
    }
    render();
  });

  function endGesture() {
    if (gesture && gesture.type === "resize") syncDocsAfterResize(); // document pages keep one width and their gaps
    let created = null;
    if (drawing) {
      let big = Math.hypot(drawing.x1 - drawing.x0, drawing.y1 - drawing.y0) > 2;
      if (drawing.type === "note" && !big) {
        drawing.x1 = drawing.x0 + NOTE_W;
        drawing.y1 = drawing.y0 + NOTE_H;
        big = true;
      }
      if (big || drawing.type === "pencil") {
        drawing.id = newId();
        if (drawing.type === "arrow" || drawing.type === "line") {
          const t = bindTarget({ x: drawing.x1, y: drawing.y1 });
          if (t) {
            drawing.bindEnd = t.id;
            drawing.bindEndSide = nearestSide(t, { x: drawing.x1, y: drawing.y1 });
            const q = anchorOf(t, drawing.bindEndSide);
            drawing.x1 = q.x;
            drawing.y1 = q.y;
          }
        }
        if (isClosedPencil(drawing)) {
          drawing.points[drawing.points.length - 1] = { ...drawing.points[0] };
        }
        shapesOf().push(drawing);
        created = drawing;
      }
      drawing = null;
    }
    const before = gesture && gesture.before;
    const finished = gesture;
    gesture = null;
    snapGuides = null;
    if (finished && finished.type === "mag") {
      const r = normalize(finished.rect);
      if (r.x2 - r.x1 > 10 && r.y2 - r.y1 > 10) openMagnifier(r);
    }
    updateCursor();

    // A new note opens straight into editing; the edit records the undo step
    if (created && created.type === "note") {
      beginEdit(created, before);
      return;
    }
    if (before !== undefined) commit(before);
    render();
  }
  canvas.addEventListener("pointerup", endGesture);
  canvas.addEventListener("pointercancel", endGesture);
  // Screen Shot: when the drag ends, a large enough area shows the OK / Cancel bar
  // Spot Light / Reveal: releasing the drag keeps the spot, or adds a cover
  canvas.addEventListener("pointerup", () => {
    if (!zDrag) return;
    const d = zDrag;
    const a = zArea;
    zDrag = null;
    zArea = null;
    const big = a && Math.abs(a.x2 - a.x1) > 4 && Math.abs(a.y2 - a.y1) > 4;
    if (d.tool === "spotlight") {
      spotRect = big ? { x1: Math.min(a.x1, a.x2), y1: Math.min(a.y1, a.y2), x2: Math.max(a.x1, a.x2), y2: Math.max(a.y1, a.y2) } : null;
    } else if (big) {
      const before = snapshot();
      shapesOf().push({
        id: newId(), type: "rect", cover: true, revealed: false,
        x0: Math.min(a.x1, a.x2), y0: Math.min(a.y1, a.y2), x1: Math.max(a.x1, a.x2), y1: Math.max(a.y1, a.y2),
        transparency: 0, blur: 0,
      });
      commit(before);
    }
    render();
  });
  canvas.addEventListener("pointerup", () => {
    if (!shotDrag) return;
    shotDrag = null;
    const a = shotArea;
    if (a && Math.abs(a.x2 - a.x1) > 4 && Math.abs(a.y2 - a.y1) > 4) setShotBar(true);
    else shotArea = null;
    render();
  });

  // Double-click a text or note with the Select tool to edit it
  canvas.addEventListener("dblclick", (e) => {
    if (polyDraft) {
      finishPoly(false);
      return;
    }
    if (tool !== "select") return;
    const hit = topmostAt(eventToWorld(e));
    if (hit && hit.type === "table") {
      const cc = cellAt(hit, eventToWorld(e));
      if (cc) {
        selected = new Set([hit.id]);
        tableCell = { id: hit.id, r: cc.r, c: cc.c };
        beginCellEdit(hit, cc.r, cc.c);
      }
      return;
    }
    if (hit && (hit.type === "text" || hit.type === "note")) {
      selected = new Set([hit.id]);
      beginEdit(hit, snapshot());
    }
  });

  // Wheel: pan. Ctrl/Cmd + wheel (or trackpad pinch): zoom around the cursor.
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const cam = board().camera;
      if (e.ctrlKey || e.metaKey) {
        const r = canvas.getBoundingClientRect();
        const sx = e.clientX - r.left;
        const sy = e.clientY - r.top;
        const before = screenToWorld(sx, sy);
        cam.zoom = Math.min(5, Math.max(0.1, cam.zoom * Math.exp(-e.deltaY * 0.01)));
        cam.x = sx - before.x * cam.zoom;
        cam.y = sy - before.y * cam.zoom;
      } else {
        cam.x -= e.deltaX;
        cam.y -= e.deltaY;
      }
      render();
    },
    { passive: false }
  );

  /* ---------- Keyboard ---------- */

  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === "Escape" && (tool === "reveal" || tool === "spotlight")) {
      // Esc leaves Reveal / Spot Light and returns to the Select tool
      e.preventDefault();
      spotRect = null;
      zDrag = null;
      zArea = null;
      setTool("select");
      render();
      return;
    }
    if (e.key === "Escape" && spotRect) {
      e.preventDefault();
      spotRect = null;
      render();
      return;
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "r") {
      e.preventDefault();
      shapesOf().forEach((s) => { if (s.cover) s.revealed = false; });
      render();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft") && selected.size === 0 && shapesOf().some((s) => s.cover)) {
      e.preventDefault();
      revealStep(e.key === "ArrowRight" ? 1 : -1);
      return;
    }
    if ((shotMode || shotArea) && e.key === "Escape") {
      e.preventDefault();
      cancelShot();
      return;
    }
    if (shotArea && (e.key === "Enter" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c"))) {
      e.preventDefault();
      confirmShot();
      return;
    }
    if (calcEl && calcFocus && calcKey(e)) return;
    if (cellEdit && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      cellEditKey(e);
      return;
    }
    if (tableCell && !cellEdit && selected.size === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = shapesOf().find((x) => x.id === tableCell.id);
      if (t && t.type === "table" && (e.key === "Enter" || e.key.length === 1)) {
        e.preventDefault();
        beginCellEdit(t, tableCell.r, tableCell.c);
        cellEditKey(e);
        return;
      }
    }

    if (presentEl) {
      e.preventDefault();
      if (e.key === "Escape") stopPresentation();
      else if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) presentStep(1);
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) presentStep(-1);
      return;
    }
    if (e.key === "F5") {
      e.preventDefault();
      startPresentation();
      return;
    }

    if (e.code === "Space" && !spaceHeld) {
      spaceHeld = true;
      updateCursor();
      e.preventDefault();
      return;
    }

    const k = e.key.toLowerCase();

    if ((e.ctrlKey || e.metaKey) && k === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === "s") {
      e.preventDefault();
      saveBoardFile();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === "o") {
      e.preventDefault();
      openBoardFile();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === "a") {
      e.preventDefault();
      selected = new Set(shapesOf().map((s) => s.id));
      render();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-8]$/.test(e.key)) {
      applyColorIndex(Number(e.key));
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (k === "q" || k === "c")) {
      e.preventDefault();
      document.querySelector(k === "q" ? '[aria-label="Camera"]' : '[aria-label="Calculator"]').click();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === "g") {
      e.preventDefault();
      snapOn = !snapOn;
      render();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (k === "c" || k === "x") && selected.size) {
      e.preventDefault();
      if (k === "c") copySelection();
      else cutSelection();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === "v") {
      e.preventDefault();
      if (shotClip) pasteShot();
      else pasteClipboard();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && selected.size && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      nudgeSelection(d[0], d[1]);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selected.size) {
        e.preventDefault();
        deleteSelected();
      }
      return;
    }
    if ((e.key === "Enter" || e.key === "Escape") && polyDraft) {
      e.preventDefault();
      finishPoly(false);
      return;
    }
    if (e.key === "Escape") {
      if (magEl) closeMagnifier();
      if (tool !== "select") setTool("select");
      selected.clear();
      render();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (k === "b" && magnifySelection()) return;
    const id = TOOL_BY_KEY[k];
    if (id) setTool(id);
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      spaceHeld = false;
      updateCursor();
    }
  });

  window.addEventListener("pointermove", (e) => {
    if (e.clientY > window.innerHeight - 110) showStyle();
    camHandleHover(e);
  });

  // The resize handle is shown only when the pointer is close to the camera preview
  function camHandleHover(e) {
    const box = document.getElementById("cam-box");
    const grip = document.getElementById("cam-resize");
    if (!box || !grip) return;
    const r = box.getBoundingClientRect();
    const near =
      e.clientX >= r.left - 24 && e.clientX <= r.right + 24 && e.clientY >= r.top - 24 && e.clientY <= r.bottom + 24;
    grip.classList.toggle("show", near || !!resizeCam);
  }

  window.addEventListener("resize", resize);

  /* ---------- Ribbon & window controls ---------- */

  // The file of one tab: a PNG picture, or a PDF page
  function boardFileBlob(b, kind) {
    if (kind === "image") {
      const off = exportScene(b.shapes, 2, b.bg === "transparent");
      return new Promise((res) => off.toBlob(res, "image/png"));
    }
    const off = exportScene(b.shapes, 2, false);
    const bin = atob(off.toDataURL("image/jpeg", 0.92).split(",")[1]);
    return Promise.resolve(buildPdf(Uint8Array.from(bin, (c) => c.charCodeAt(0)), off.width, off.height));
  }

  // Saves every tab (one file per tab), then closes the window
  async function saveAllAndClose(kind) {
    finishEditing();
    for (const b of boards) {
      const blob = await boardFileBlob(b, kind);
      download(blob, `${b.name.replace(/\s+/g, "_")}.${kind === "image" ? "png" : "pdf"}`);
      await new Promise((r) => setTimeout(r, 700));
    }
    window.padaDesktop.windowControl("close");
  }

  function showCloseBox() {
    const box = document.createElement("div");
    box.id = "pagebox";
    box.innerHTML =
      '<div class="pb-card">' +
      "<div><b>Save before closing PADA?</b></div>" +
      '<div style="font-size:12px;color:#8d8aa6">Each tab is saved as a separate file.</div>' +
      '<div class="pb-row pb-grid">' +
      '<button data-r="pdf">Save as PDF</button>' +
      '<button data-r="png">Save as PNG</button>' +
      '<button data-r="nosave">Close without saving</button>' +
      '<button data-r="cancel">Cancel</button>' +
      "</div></div>";
    document.body.appendChild(box);
    box.addEventListener("click", (e) => {
      const r = e.target.dataset.r;
      if (!r) return;
      box.remove();
      if (r === "cancel") return;
      if (r === "nosave") window.padaDesktop.windowControl("close");
      else saveAllAndClose(r === "pdf" ? "pdf" : "image");
    });
  }

  // A ribbon across the top: tabs on the left, window buttons on the right (desktop overlay only)
  function buildRibbon() {
    const ribbon = document.createElement("div");
    ribbon.id = "ribbon";
    document.body.appendChild(ribbon);

    // Drag the empty part of the ribbon to move the window (desktop app)
    // Drag an empty part of the ribbon or of the tab bar to move the window (desktop app)
    if (window.padaDesktop && window.padaDesktop.moveWindow) {
      for (const area of [ribbon, tabsEl]) {
        let last = null;
        let pid = null;
        const stop = () => {
          if (pid !== null && area.hasPointerCapture && area.hasPointerCapture(pid)) area.releasePointerCapture(pid);
          last = null;
          pid = null;
        };
        area.addEventListener("pointerdown", (ev) => {
          if (ev.button !== 0) return;
          if (ev.target.closest("button, input, select, textarea, .tab-wrap, .rb-menus, #winctl, .rb-drop, #help-panel, #tool-panel")) return;
          last = { x: ev.screenX, y: ev.screenY, moved: false };
          pid = ev.pointerId;
          area.setPointerCapture(pid);
        });
        area.addEventListener("pointermove", (ev) => {
          if (!last) return;
          if (ev.buttons === 0) {
            stop(); // the button was released somewhere else: the drag ends
            return;
          }
          const dx = ev.screenX - last.x;
          const dy = ev.screenY - last.y;
          if (!last.moved && Math.hypot(dx, dy) < 4) return; // a small movement is still a click
          window.padaDesktop.moveWindow(dx, dy);
          last = { x: ev.screenX, y: ev.screenY, moved: true };
        });
        area.addEventListener("pointerup", stop);
        area.addEventListener("pointercancel", stop);
        area.addEventListener("lostpointercapture", stop);
      }
    }

    const ctl = document.createElement("div");
    ctl.id = "winctl";
    ctl.innerHTML =
      '<button data-win="minimize" title="Minimize" aria-label="Minimize">&#8211;</button>' +
      '<button data-win="resize" title="Resize" aria-label="Resize">&#9633;</button>' +
      '<button data-win="close" class="close" title="Close" aria-label="Close">&#215;</button>';
    ctl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || !window.padaDesktop) return;
      if (b.dataset.win === "close") closeAppFlow();
      else window.padaDesktop.windowControl(b.dataset.win); // minimize: to the taskbar; resize: window size toggle
    });
    if (!window.padaDesktop) ctl.style.display = "none";
    document.body.appendChild(ctl);

    // A small grip on the left: drag it to move the window (desktop only)
    const grip = document.createElement("div");
    grip.id = "grip";
    grip.title = "Drag to move the window";
    grip.textContent = "\u22EE";
    if (!window.padaDesktop) grip.style.display = "none";
    document.body.appendChild(grip);

    buildRibbonTop();

    // Ctrl+Alt+1..8 from the desktop app pick a palette colour, even while Zoom has focus
    if (window.padaDesktop && window.padaDesktop.onColor) {
      window.padaDesktop.onColor((i) => applyColorIndex(i));
    }
  }


  /* ---------- Ribbon: first row (logo, File / Edit / Insert), second row (tabs) ---------- */

  function toggleRibbonFold(btn) {
    const rb = document.getElementById("ribbon");
    rb.classList.toggle("rb-folded");
    const folded = rb.classList.contains("rb-folded");
    btn.title = folded ? "Expand the ribbon" : "Minimize the ribbon";
    btn.setAttribute("aria-label", btn.title);
  }

  // Makes the board fit the window (zoom to fit)
  function fitBoardToScreen() {
    finishEditing();
    const b = board();
    const arr = shapesOf();
    if (!arr.length) {
      b.camera = { x: 0, y: 0, zoom: 1 };
      render();
      return;
    }
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const s of arr) {
      const r = bounds(s);
      x1 = Math.min(x1, r.x1); y1 = Math.min(y1, r.y1);
      x2 = Math.max(x2, r.x2); y2 = Math.max(y2, r.y2);
    }
    const pad = 60;
    const W = window.innerWidth, H = window.innerHeight - 80;
    const z = Math.min((W - 2 * pad) / Math.max(1, x2 - x1), (H - 2 * pad) / Math.max(1, y2 - y1), 4);
    b.camera = {
      zoom: z,
      x: (W - (x2 - x1) * z) / 2 - x1 * z,
      y: (H - (y2 - y1) * z) / 2 - y1 * z + 40,
    };
    render();
  }

  // One dialog per tab: save it (.mkz / PDF / Image), rename it, do not save it, or cancel
  function askTabClose(i) {
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.id = "pagebox";
      const card = document.createElement("div");
      card.className = "pb-card";
      card.style.minWidth = "320px";
      const title = document.createElement("div");
      title.innerHTML = "<b></b>";
      title.querySelector("b").textContent = "Close \"" + boards[i].name + "\"?";
      const hint = document.createElement("div");
      hint.style.cssText = "font-size:12px;color:#8d8aa6";
      hint.textContent = "Save this board, rename it, or close it without saving.";
      const input = document.createElement("input");
      input.className = "tab-rename";
      input.maxLength = 20;
      input.value = boards[i].name;
      input.style.cssText = "margin:8px 0;width:100%";
      const row = document.createElement("div");
      row.className = "pb-row pb-grid";
      const items = [
        ["pada", "Save as .mkz"],
        ["pdf", "Save as PDF"],
        ["image", "Save as Image"],
        ["rename", "Rename"],
        ["nosave", "Don't save"],
        ["cancel", "Cancel"],
      ];
      for (const [key, label] of items) {
        const b = document.createElement("button");
        b.dataset.r = key;
        b.textContent = label;
        row.appendChild(b);
      }
      card.append(title, hint, input, row);
      box.appendChild(card);
      document.body.appendChild(box);
      const done = (r) => {
        box.remove();
        resolve({ type: r, name: input.value.trim() || boards[i].name });
      };
      box.addEventListener("click", (e) => {
        const r = e.target.dataset && e.target.dataset.r;
        if (r) done(r);
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") done("pada");
        else if (e.key === "Escape") done("cancel");
      });
      input.focus();
      input.select();
    });
  }

  // Asks about one tab (index) or about every tab (index undefined). Returns false when the user cancels.
  async function closeTabsAsk(only) {
    finishEditing();
    const list = only === undefined ? boards.map((_, k) => k) : [only];
    for (const i of list) {
      if (!boards[i]) continue;
      if (i !== active) switchBoard(i);
      let action;
      do {
        action = await askTabClose(i);
        if (action.type === "rename") {
          boards[i].name = action.name;
          renderTabs();
        }
      } while (action.type === "rename");
      if (action.type === "cancel") return false;
      if (action.type === "pada") await saveBoardFile();
      else if (action.type === "pdf" || action.type === "image") await saveTabAs(action.type);
    }
    return true;
  }

  // Close (ribbon): every tab is asked about, then PADA closes
  async function closeAppFlow() {
    if (await closeTabsAsk()) window.padaDesktop.windowControl("close");
  }

  // The first ribbon row: logo, File / Edit / Insert. The menus act on the selected tab.
  function buildRibbonTop() {
    const rb = document.getElementById("ribbon");
    const top = document.createElement("div");
    top.className = "rb-top";

    const logo = document.createElement("span");
    logo.className = "rb-logo";
    const img = document.createElement("img");
    img.alt = "PADA";
    img.src = "src/logo/logo.png";
    const txt = document.createElement("span");
    txt.className = "rb-logo-txt";
    txt.textContent = "PADA";
    img.addEventListener("load", () => (txt.style.display = "none"));
    img.addEventListener("error", () => img.remove()); // no logo.png: the text stays
    logo.append(img, txt);

    const menus = document.createElement("div");
    menus.className = "rb-menus";
    for (const name of ["File", "Edit", "Insert", "Tools", "Help"]) {
      const b = document.createElement("button");
      b.className = "rb-menu-btn";
      b.dataset.rb = name;
      b.textContent = name;
      menus.appendChild(b);
    }
    top.append(menus);
    tabsEl.prepend(top);
    // the logo is a fixed picture as tall as the ribbon, to the left of the File menu
    document.body.appendChild(logo);

    menus.addEventListener("click", (e) => {
      const b = e.target.closest(".rb-menu-btn");
      if (!b) return;
      openRibbonMenu(b.dataset.rb, b);
    });
    document.addEventListener("pointerdown", (e) => {
      if (rbDropEl && !rbDropEl.contains(e.target) && !e.target.closest(".rb-menu-btn")) closeRibbonMenu();
    });
  }

  let rbDropEl = null;

  function closeRibbonMenu() {
    if (rbDropEl) rbDropEl.remove();
    rbDropEl = null;
  }

  function ribbonMenuHtml(name) {
    const item = (label, sub) => '<div class="tm-item"><div class="tm-label">' + label + ' &#9656;</div><div class="tm-sub">' + sub + "</div></div>";
    const btn = (act, label, extra) => '<button data-act="' + act + '"' + (extra || "") + ">" + label + "</button>";
    if (name === "File") {
      return (
        item("Open File",
          btn("board-open", "Open board (.mkz)") + "<hr />" +
          btn("file", "PDF", ' data-kind="pdf"') + btn("file", "Image", ' data-kind="image"') +
          btn("file", "Word", ' data-kind="word"') + btn("file", "Video", ' data-kind="video"') +
          btn("file", "PowerPoint", ' data-kind="pptx"')) +
        item("Save As",
          btn("save-pdf", "PDF") + btn("save-image", "Image") + "<hr />" + btn("board-save", "Save board (.mkz)")) +
        "<hr />" + btn("rename", "Rename") + btn("duplicate", "Duplicate") + btn("close", "Close")
      );
    }
    if (name === "Edit") {
      const bgs = [["transparent", "Transparent", "transparent"], ["#ffffff", "White", "#ffffff"], ["#ffe3e3", "Rose", "#ffe3e3"],
        ["#fff3bf", "Lemon", "#fff3bf"], ["#d3f9d8", "Mint", "#d3f9d8"], ["#d0ebff", "Sky", "#d0ebff"],
        ["#eebefa", "Lilac", "#eebefa"], ["#000000", "Black", "#000000"]];
      const bgHtml = bgs.map(([v, l, c]) =>
        '<button data-act="bg" data-bg="' + v + '" style="border-left:10px solid ' + c + '">' + l + "</button>").join("");
      return (
        item("Tab BG", bgHtml) +
        item("Grid",
          btn("grid", "Corner dots", ' data-grid="corner"') + btn("grid", "Dots grid", ' data-grid="dots"') +
          btn("grid", "Line grid", ' data-grid="lines"') + btn("grid", "No grid", ' data-grid="none"'))
      );
    }
    if (name === "Tools") {
      // Camera, Screen Shot, Calculator and Magnifier moved here from the Toolbar
      const camItems =
        btn("cam", "Rectangle", ' data-cam="rect"') + btn("cam", "Circular", ' data-cam="round"') +
        btn("cam", "Octagon", ' data-cam="octagon"') + "<hr />" + btn("cam", "Camera Off", ' data-cam="off"');
      const shotItems = btn("shot", "As Image", ' data-shot-type="image"') + btn("shot", "As Plain Text", ' data-shot-type="text"');
      const calcItems = btn("calc", "Standard", ' data-calc="standard"') + btn("calc", "Scientific", ' data-calc="scientific"');
      return (
        item("Camera", camItems) + item("Screen Shot", shotItems) + item("Calculator", calcItems) +
        btn("mag", "Magnifier (B)")
      );
    }
    if (name === "Help") return btn("help", "Open Help");
    // Insert
    const convHtml = (window.PADA_UNITS || []).map((c, i) => btn("conv", c.name, ' data-idx="' + i + '"')).join("");
    const constHtml = (window.PADA_CONSTANTS || []).map((c, i) => btn("const", c.name, ' data-idx="' + i + '"')).join("");
    // long lists (Conversion, Constants) wrap into columns instead of scrolling, so their sub-menus are not clipped
    const longItem = (label, sub) => '<div class="tm-item"><div class="tm-label">' + label + ' &#9656;</div><div class="tm-sub tm-long">' + sub + "</div></div>";
    const tick = (on) => (on ? "✔ " : "   ");
    const voiceHtml =
      '<div class="tm-head">Language</div>' +
      btn("v-lang", tick(voiceOpts.lang === "en") + "English", ' data-lang="en"') +
      btn("v-lang", tick(voiceOpts.lang === "bn-fast") + "Bangla → English (fast)", ' data-lang="bn-fast"') +
      btn("v-lang", tick(voiceOpts.lang === "bn-acc") + "Bangla → English (accurate)", ' data-lang="bn-acc"') +
      btn("v-lang", tick(voiceOpts.lang === "bn-bn") + "Bangla (Bangla script)", ' data-lang="bn-bn"') +
      "<hr />" +
      '<div class="tm-head">Source</div>' +
      btn("v-src", tick(voiceOpts.mic) + "Microphone", ' data-src="mic"') +
      item("Microphone input", btn("v-mic", tick(voiceOpts.micId === null) + "Auto detect", ' data-mic=""') +
        voiceMicList.map((m) => btn("v-mic", tick(voiceOpts.micId === m.id) + m.label, ' data-mic="' + m.id + '"')).join("")) +
      btn("v-src", tick(voiceOpts.spk) + "Speaker", ' data-src="spk"') +
      "<hr />" +
      (voiceOn ? btn("v-stop", "Stop") : btn("v-start", "Start"));
    return btn("insert-table", "Table") + clipArtMenuHtml() + longItem("Conversion", convHtml) + longItem("Constants", constHtml) + item("Voice to Text", voiceHtml);
  }

  function openRibbonMenu(name, anchor) {
    if (rbDropEl && rbDropEl.dataset.name === name) return closeRibbonMenu();
    closeRibbonMenu();
    if (name === "Insert") refreshMics();
    const r = anchor.getBoundingClientRect();
    const drop = document.createElement("div");
    drop.className = "rb-drop";
    drop.dataset.name = name;
    drop.style.left = r.left + "px";
    drop.style.top = r.bottom + 4 + "px";
    drop.innerHTML = ribbonMenuHtml(name);
    drop.addEventListener("click", (e) => {
      // a label opens its sub-menu (for touch screens, a click is enough)
      const label = e.target.closest(".tm-label");
      if (label) {
        const item = label.parentElement;
        const wasOpen = item.classList.contains("open");
        // close only the siblings at this level, so a parent list (for example Clip Art) stays open
        item.parentElement.querySelectorAll(":scope > .tm-item.open").forEach((x) => x.classList.remove("open"));
        if (!wasOpen) item.classList.add("open");
        return;
      }
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.act === "v-lang" || b.dataset.act === "v-src" || b.dataset.act === "v-mic") {
        // a tick changes and the menu stays open, so more ticks can be chosen
        runRibbonAction(b.dataset.act, b);
        const name = drop.dataset.name;
        closeRibbonMenu();
        openRibbonMenu(name, document.querySelector('.rb-menu-btn[data-rb="' + name + '"]'));
        return;
      }
      closeRibbonMenu();
      runRibbonAction(b.dataset.act, b);
    });
    drop.addEventListener("pointerover", fitSub);
    document.body.appendChild(drop);
    rbDropEl = drop;
  }

  function runRibbonAction(act, b) {
    const i = active;
    if (act === "file") openFilePicker(b.dataset.kind);
    else if (act === "board-open") openBoardFile();
    else if (act === "save-pdf" || act === "save-image") saveTabAs(act === "save-image" ? "image" : "pdf");
    else if (act === "board-save") saveBoardFile();
    else if (act === "rename") renameBoard(i);
    else if (act === "duplicate") duplicateBoard(i);
    else if (act === "close") closeTabsAsk(i).then((ok) => { if (ok) removeBoard(i); });
    else if (act === "bg") setBoardBg(i, b.dataset.bg);
    else if (act === "grid") setBoardGrid(i, b.dataset.grid);
    else if (act === "insert-table") openTableDialog();
    else if (act === "help") openHelp();
    else if (act === "cam") runCamAction(b.dataset.cam);
    else if (act === "shot") startShot(b.dataset.shotType);
    else if (act === "calc") openCalculator(b.dataset.calc);
    else if (act === "mag") {
      if (!magnifySelection()) setTool("magnifier");
    }
    else if (act === "v-lang") voiceOpts.lang = b.dataset.lang;
    else if (act === "v-src") voiceOpts[b.dataset.src] = !voiceOpts[b.dataset.src];
    else if (act === "v-mic") {
      voiceOpts.micId = b.dataset.mic || null;
      voiceOpts.mic = true;
    }
    else if (act === "v-start") startVoice();
    else if (act === "v-stop") stopVoice();
    else if (act === "conv") openConversion(Number(b.dataset.idx));
    else if (act === "const") openConstants(Number(b.dataset.idx));
    else if (act === "clip") insertClipPath(b.dataset.path);
  }

  /* ---------- Spot Light and Reveal ---------- */

  // A dark veil over the whole visible board, with the spot left clear
  function drawSpotlight(z) {
    if (!spotRect) return;
    const cam = board().camera;
    const vx = -cam.x / cam.zoom, vy = -cam.y / cam.zoom;
    const vw = window.innerWidth / cam.zoom, vh = window.innerHeight / cam.zoom;
    const r = spotRect;
    ctx.save();
    ctx.beginPath();
    ctx.rect(vx, vy, vw, vh);
    ctx.rect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
    ctx.fillStyle = "rgba(15, 15, 25, 0.55)";
    ctx.fill("evenodd");
    ctx.restore();
  }

  // The box while it is being dragged (Spot Light or Reveal)
  function drawZArea(z) {
    if (!zArea) return;
    const a = zArea;
    ctx.save();
    ctx.lineWidth = 1.5 / z;
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.strokeStyle = zDrag && zDrag.tool === "reveal" ? "#555555" : "#e8590c";
    ctx.strokeRect(Math.min(a.x1, a.x2), Math.min(a.y1, a.y2), Math.abs(a.x2 - a.x1), Math.abs(a.y2 - a.y1));
    ctx.restore();
  }

  // Right arrow reveals the next cover (wiped away left to right); left arrow covers the last one again (right to left)
  function revealStep(dir) {
    const covers = shapesOf().filter((s) => s.cover);
    let target = null;
    if (dir > 0) {
      target = covers.find((s) => !s.revealed) || null;
      if (target) target.revealed = true;
    } else {
      target = covers.filter((s) => s.revealed).pop() || null;
      if (target) target.revealed = false;
    }
    if (!target) return;
    coverAnim = { id: target.id, dir: dir > 0 ? "out" : "in", t0: performance.now() };
    animateCovers();
  }

  // Redraws while a cover is moving, then stops
  function animateCovers() {
    render();
    if (coverAnim && performance.now() - coverAnim.t0 < COVER_MS + 100) requestAnimationFrame(animateCovers);
    else coverAnim = null;
  }

  /* ---------- Help: a searchable guide to PADA (Bangla / English) ---------- */

  let helpLang = "bn"; // the language chosen in the Help window (bn or en)

  function openHelp() {
    if (document.getElementById("help-panel")) return;
    const topics = window.PADA_HELP || [];
    const UI = {
      bn: { search: "Help খুঁজুন (যেমন: laser, reveal, pdf)", none: "এই শব্দে কোনো বিষয় পাওয়া যায়নি। অন্য শব্দ লিখুন।", title: "PADA সহায়িকা", close: "বন্ধ করুন (Esc)" },
      en: { search: "Search help (e.g. laser, reveal, pdf)", none: "No topic matches this word. Try another word.", title: "PADA Help", close: "Close (Esc)" },
    };
    const panel = document.createElement("div");
    panel.id = "help-panel";
    panel.innerHTML =
      '<div class="hp-card">' +
      '<div class="hp-head"><b class="hp-title"></b>' +
      '<span class="hp-langs"><button data-lang="bn">বাংলা</button><button data-lang="en">English</button></span>' +
      '<button class="hp-close">&times;</button></div>' +
      '<input class="hp-search" type="search" />' +
      '<div class="hp-body"><ul class="hp-list"></ul><div class="hp-text"></div></div>' +
      "</div>";
    document.body.appendChild(panel);
    const list = panel.querySelector(".hp-list");
    const text = panel.querySelector(".hp-text");
    const search = panel.querySelector(".hp-search");
    let shown = topics;
    let current = null;

    const show = (topic) => {
      current = topic;
      text.innerHTML = "";
      const h = document.createElement("h3");
      h.textContent = topic.title[helpLang] || topic.title.en;
      const p = document.createElement("div");
      p.className = "hp-para";
      p.textContent = topic.body[helpLang] || topic.body.en;
      text.append(h, p);
      list.querySelectorAll("li").forEach((li) => {
        li.classList.toggle("on", li.dataset.i === String(topics.indexOf(topic)));
      });
    };
    const fill = () => {
      list.innerHTML = "";
      shown.forEach((topic) => {
        const li = document.createElement("li");
        li.dataset.i = String(topics.indexOf(topic));
        li.textContent = topic.title[helpLang] || topic.title.en;
        list.appendChild(li);
      });
      if (shown.length) {
        show(current && shown.includes(current) ? current : shown[0]);
      } else {
        current = null;
        text.innerHTML = "";
        const none = document.createElement("div");
        none.className = "hp-para";
        none.textContent = UI[helpLang].none;
        text.appendChild(none);
      }
    };
    // every label of the window follows the chosen language
    const applyLang = () => {
      const u = UI[helpLang];
      panel.querySelector(".hp-title").textContent = u.title;
      panel.querySelector(".hp-close").title = u.close;
      search.placeholder = u.search;
      panel.querySelectorAll(".hp-langs button").forEach((b) => b.classList.toggle("on", b.dataset.lang === helpLang));
      fill();
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    const close = () => {
      panel.remove();
      document.removeEventListener("keydown", onKey, true);
    };
    panel.querySelector(".hp-langs").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      helpLang = b.dataset.lang;
      search.dispatchEvent(new Event("input"));
      applyLang();
    });
    list.addEventListener("click", (e) => {
      const li = e.target.closest("li");
      if (li) show(topics[Number(li.dataset.i)]);
    });
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      shown = q
        ? topics.filter((tp) => {
            const all = tp.title.bn + " " + tp.title.en + " " + tp.body.bn + " " + tp.body.en + " " + (tp.keywords || "");
            return all.toLowerCase().includes(q);
          })
        : topics;
      fill();
    });
    panel.querySelector(".hp-close").addEventListener("click", close);
    document.addEventListener("keydown", onKey, true);
    makeFloating(panel.querySelector(".hp-card"), panel.querySelector(".hp-head"));
    applyLang();
    search.focus();
  }

  /* ---------- Conversion and Scientific Constants windows (Insert menu) ---------- */

  // A floating window: it stays on screen, moves by its top bar, and is resized from its bottom-right corner
  function makeFloating(card, bar) {
    card.style.left = Math.max(8, Math.round((window.innerWidth - card.offsetWidth) / 2)) + "px";
    card.style.top = Math.max(8, Math.round((window.innerHeight - card.offsetHeight) / 3)) + "px";
    bar.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, input, select")) return;
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY;
      const x0 = card.offsetLeft, y0 = card.offsetTop;
      const move = (ev) => {
        const nx = x0 + ev.clientX - sx, ny = y0 + ev.clientY - sy;
        card.style.left = Math.min(window.innerWidth - 80, Math.max(80 - card.offsetWidth, nx)) + "px";
        card.style.top = Math.min(window.innerHeight - 40, Math.max(0, ny)) + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  // A window in the same style as Help: a banner with the title, a close (x), Esc closes it
  function openToolWindow(title, build) {
    const old = document.getElementById("tool-panel");
    if (old) old.remove();
    const panel = document.createElement("div");
    panel.id = "tool-panel";
    panel.innerHTML =
      '<div class="tp-card"><div class="tp-banner"><span class="tp-title"></span>' +
      '<button class="tp-close" title="Close (Esc)">&times;</button></div><div class="tp-body"></div></div>';
    panel.querySelector(".tp-title").textContent = title;
    document.body.appendChild(panel);
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    const close = () => {
      panel.remove();
      document.removeEventListener("keydown", onKey, true);
    };
    panel.querySelector(".tp-close").addEventListener("click", close);
    document.addEventListener("keydown", onKey, true);
    makeFloating(panel.querySelector(".tp-card"), panel.querySelector(".tp-banner"));
    const body = panel.querySelector(".tp-body");
    build(body, (t) => (panel.querySelector(".tp-title").textContent = t));
    return panel;
  }

  // Copies text to the system clipboard and makes it ready for Ctrl+V on the canvas (as a text shape)
  function copyTextForCanvas(text, note) {
    shotClip = { kind: "text", text, fontSize: currentStyle.fontSize, stroke: currentStyle.stroke, family: currentStyle.family };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => {});
    if (note) note.textContent = "Copied: " + text + "  (press Ctrl+V on the canvas to place it as text)";
  }

  function fmtNumber(x) {
    if (!isFinite(x)) return "—";
    if (x === 0) return "0";
    const a = Math.abs(x);
    if (a >= 1e9 || a < 1e-4) return x.toExponential(6).replace("e+", " × 10^").replace("e-", " × 10^-");
    return String(Number(x.toPrecision(8)));
  }

  // Temperature goes through kelvin; other units go through the category's base unit
  function convertValue(cat, fromU, toU, v) {
    if (cat.temp) {
      const toK = {
        c: (x) => x + 273.15, f: (x) => (x + 459.67) * 5 / 9, k: (x) => x,
        r: (x) => x * 5 / 9, re: (x) => x * 5 / 4 + 273.15,
      };
      const fromK = {
        c: (k) => k - 273.15, f: (k) => k * 9 / 5 - 459.67, k: (k) => k,
        r: (k) => k * 9 / 5, re: (k) => (k - 273.15) * 4 / 5,
      };
      return fromK[toU[2]](toK[fromU[2]](v));
    }
    return (v * fromU[2]) / toU[2];
  }

  function openConversion(catIndex) {
    const cats = window.PADA_UNITS || [];
    openToolWindow("Conversion", (body, setTitle) => {
      const cat = cats[catIndex];
      setTitle("Conversion of " + cat.name);
      const opts = (sel) => cat.units.map((u, i) => '<option value="' + i + '"' + (i === sel ? " selected" : "") + ">" + u[0] + " (" + u[1] + ")</option>").join("");
      body.innerHTML =
        '<div class="tp-row"><label>Conversion from<select class="tp-select" data-k="from">' + opts(0) + '</select></label>' +
        '<label>Conversion to<select class="tp-select" data-k="to">' + opts(1) + '</select></label></div>' +
        '<div class="tp-row"><label>Insert value<input class="tp-input" data-k="val" type="number" step="any" placeholder="e.g. 10" /></label>' +
        '<div class="tp-result" data-k="res" title="Click to copy">—</div></div>' +
        '<div class="tp-row tp-end"><button class="tp-ok" data-k="ok">OK</button></div>' +
        '<div class="tp-note" data-k="note">Click the result to copy it. Then press Ctrl+V on the canvas.</div>';
      const q = (k) => body.querySelector('[data-k="' + k + '"]');
      const run = () => {
        const raw = q("val").value;
        if (raw === "") {
          q("res").textContent = "Enter a value";
          return;
        }
        const from = cat.units[Number(q("from").value)];
        const to = cat.units[Number(q("to").value)];
        const out = convertValue(cat, from, to, Number(raw));
        q("res").textContent = fmtNumber(out) + " " + to[1];
      };
      q("ok").addEventListener("click", run);
      q("val").addEventListener("keydown", (e) => {
        if (e.key === "Enter") run();
      });
      q("res").addEventListener("click", () => {
        const t = q("res").textContent;
        if (t && t !== "—" && t !== "Enter a value") copyTextForCanvas(t, q("note"));
      });
      q("val").focus();
    });
  }

  function openConstants(catIndex) {
    const groups = window.PADA_CONSTANTS || [];
    openToolWindow("Scientific Constants", (body) => {
      body.innerHTML =
        '<div class="tp-cols"><ul class="tp-list"></ul><div class="tp-table-wrap"><table class="tp-table">' +
        "<thead><tr><th>Constant Name</th><th>Symbol</th><th>Value</th></tr></thead><tbody></tbody></table></div></div>" +
        '<div class="tp-note" data-k="note">Click a row to copy it. Then press Ctrl+V on the canvas.</div>';
      const list = body.querySelector(".tp-list");
      const tbody = body.querySelector("tbody");
      const note = body.querySelector('[data-k="note"]');
      const showGroup = (i) => {
        list.querySelectorAll("li").forEach((li) => li.classList.toggle("on", Number(li.dataset.i) === i));
        tbody.innerHTML = "";
        groups[i].rows.forEach((row) => {
          const [name, sym, val] = row.split("|");
          const tr = document.createElement("tr");
          tr.innerHTML = "<td></td><td></td><td></td>";
          tr.children[0].textContent = name;
          tr.children[1].textContent = sym;
          tr.children[2].textContent = val;
          tr.addEventListener("click", () => {
            copyTextForCanvas(name + " (" + sym + ") = " + val, note);
          });
          tbody.appendChild(tr);
        });
      };
      groups.forEach((g, i) => {
        const li = document.createElement("li");
        li.dataset.i = String(i);
        li.textContent = g.name;
        li.addEventListener("click", () => showGroup(i));
        list.appendChild(li);
      });
      showGroup(catIndex);
    });
  }

  /* ---------- Tool tip: name and shortcut of a Toolbar tool, shown for 2 seconds ---------- */

  let tipEl = null;
  let tipTimer = null;

  function showToolTip(btn) {
    const title = btn.getAttribute("title");
    if (title) {
      // the browser's own tooltip is replaced by this one
      btn.dataset.tip = title;
      btn.removeAttribute("title");
    }
    const text = btn.dataset.tip || btn.getAttribute("aria-label");
    if (!text) return;
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.id = "tool-tip";
      document.body.appendChild(tipEl);
    }
    tipEl.textContent = text;
    const r = btn.getBoundingClientRect();
    if (toolbarEl.dataset.dock === "t" || toolbarEl.dataset.dock === "b") {
      // a column Toolbar: the tip stands beside the button
      const onRight = r.left >= window.innerWidth / 2;
      tipEl.classList.add("side");
      tipEl.classList.toggle("flip", onRight);
      tipEl.style.left = (onRight ? r.left - 10 : r.right + 10) + "px";
      tipEl.style.top = r.top + r.height / 2 + "px";
    } else {
      tipEl.classList.remove("side", "flip");
      tipEl.style.left = r.left + r.width / 2 + "px";
      tipEl.style.top = r.top - 10 + "px";
    }
    tipEl.classList.add("on");
    clearTimeout(tipTimer);
    tipTimer = setTimeout(hideToolTip, 2000); // auto-hide after 2 seconds
  }

  function hideToolTip() {
    clearTimeout(tipTimer);
    if (tipEl) tipEl.classList.remove("on");
  }

  toolbarEl.addEventListener("pointerover", (e) => {
    const b = e.target.closest(".tool");
    if (b) showToolTip(b);
  });
  toolbarEl.addEventListener("pointerdown", hideToolTip);

  /* ---------- Voice to Text (Microphone / Speaker, Bangla / English) ---------- */

  let voiceOpts = { lang: "en", mic: true, micId: null, spk: false }; // micId null = Auto detect
  let voiceMicList = [];   // the computer's microphones, for the menu
  let voiceOn = false;
  let voiceLines = [];     // all recognised lines (only the last two are shown)
  let voiceNote = "";      // a status or error line
  const VOICE_LINE_CHARS = 48;

  function refreshMics() {
    if (!window.PADA_VOICE) return;
    window.PADA_VOICE.listMics().then((list) => {
      voiceMicList = list;
      // the Insert menu is shown again so the new names appear
      if (rbDropEl && rbDropEl.dataset.name === "Insert") rbDropEl.innerHTML = ribbonMenuHtml("Insert");
    });
  }

  // The subtitle: a fixed line on the screen, above the Toolbar. It does not move when the board scrolls.
  function captionElement() {
    let el = document.getElementById("voice-caption");
    if (!el) {
      el = document.createElement("div");
      el.id = "voice-caption";
      document.body.appendChild(el);
    }
    return el;
  }

  function drawCaption() {
    const el = captionElement();
    // the caption is shown only while Voice to Text runs (and an error stays visible)
    let shown = "";
    if (voiceOn) shown = voiceLines.length ? voiceLines.slice(-2).join("\n") : voiceNote;
    else if (voiceNote.indexOf("Error") === 0) shown = voiceNote;
    el.textContent = shown;
    el.style.display = shown ? "block" : "none";
    // The Toolbar in its home place (bottom centre): the caption sits just above it.
    // When the Toolbar is docked to a corner or a side, the caption takes its place at the bottom centre
    // (the CSS transition animates the move).
    const dock = toolbarEl.dataset.dock || "home";
    const folded = toolbarEl.classList.contains("collapsed");
    // above the Toolbar at home (folded or not), and above it when it is expanded in a corner;
    // at the bottom centre when it is folded in a corner or docked to a side column
    const aboveIt = dock === "home" || ((dock === "l" || dock === "r") && !folded);
    if (aboveIt) {
      const tb = toolbarEl.getBoundingClientRect();
      el.style.bottom = Math.max(8, window.innerHeight - tb.top + 12) + "px";
    } else {
      el.style.bottom = "26px";
    }
  }

  // Caption and alert texts: in Bangla when the Bangla (Bangla script) option is chosen
  function voiceText(text) {
    if (voiceOpts.lang !== "bn-bn") return text;
    const bn = {
      "Listening…": "এখন বলুন....",
      "Recognising…": "লেখা হচ্ছে…",
      "Listening… (microphone is very quiet)": "এখন বলুন.... (মাইক্রোফোন খুব নিঃশব্দ, অন্য মাইক্রোফোন বাছুন)",
      "Tick Microphone or Speaker first.": "প্রথমে Microphone বা Speaker নির্বাচন করুন।",
    };
    if (bn[text]) return bn[text];
    if (text.indexOf("Error: ") === 0) return "ত্রুটি: " + text.slice(7);
    return text;
  }

  function startVoice() {
    if (voiceOn) return;
    if (!voiceOpts.mic && !voiceOpts.spk) {
      voiceNote = voiceText("Tick Microphone or Speaker first.");
      drawCaption();
      alert(voiceText("Tick Microphone or Speaker first."));
      return;
    }
    voiceLines = [];
    voiceNote = voiceText("Listening…");
    voiceOn = true;
    drawCaption();
    window.PADA_VOICE.start(
      { mic: voiceOpts.mic, micId: voiceOpts.micId, spk: voiceOpts.spk },
      voiceOpts.lang,
      appendVoiceText,
      (msg) => {
        // the error is shown on the subtitle line
        voiceNote = voiceText("Error: " + msg);
        voiceLines = [];
        stopVoice(true);
      },
      (msg) => {
        // a status line (Listening… / Recognising…) while no words are there yet
        if (voiceOn && !voiceLines.length) {
          voiceNote = voiceText(msg);
          drawCaption();
        }
      }
    );
  }

  // Words go on the line until it is about 48 characters long, then a new line starts
  function appendVoiceText(text) {
    if (!voiceOn) return;
    voiceNote = "";
    for (const w of text.split(" ")) {
      if (!w) continue;
      if (!voiceLines.length) {
        voiceLines.push(w);
        continue;
      }
      const last = voiceLines[voiceLines.length - 1];
      if ((last + " " + w).length > VOICE_LINE_CHARS) voiceLines.push(w);
      else voiceLines[voiceLines.length - 1] = last + " " + w;
    }
    drawCaption();
  }

  // Stop: the subtitle disappears from the screen (an error message stays visible)
  function stopVoice(keepNote) {
    if (!voiceOn) return;
    voiceOn = false;
    window.PADA_VOICE.stop();
    voiceLines = [];
    if (!keepNote) voiceNote = "";
    drawCaption();
  }

  /* ---------- Zoom slider for PDF, Word and image pages (50% - 200%) ---------- */

  var zoomBase = new Map();   // target key -> width at 100%
  var zoomLevel = new Map();  // target key -> current zoom (1 = 100%)
  var zoomEl = null;
  var zoomAnim = null;
  var zoomDragging = false;
  var zoomSnap = null;
  var zoomHideTimer = null;
  var lastPX = -1;
  var lastPY = -1;

  // The document or image that the slider changes: the first selected page or picture
  function zoomTarget() {
    if (!selected.size) return null;
    const s = shapesOf().find((x) => selected.has(x.id));
    if (!s) return null;
    if (s.doc) return { key: "d:" + s.doc, docId: s.doc, kind: s.dk || "pdf" };
    if (s.type === "image") return { key: "s:" + s.id, shapeId: s.id, kind: "image" };
    return null;
  }

  function zoomWidthOf(t) {
    if (t.docId) {
      const pages = docPages(t.docId);
      return pages.length ? pages[0].x1 - pages[0].x0 : 0;
    }
    const s = shapesOf().find((x) => x.id === t.shapeId);
    return s ? s.x1 - s.x0 : 0;
  }

  // Changes the size of the document's pages (or the picture) to the zoom z
  function applyZoom(t, z) {
    if (!zoomBase.has(t.key)) zoomBase.set(t.key, zoomWidthOf(t) / (zoomLevel.get(t.key) || 1));
    const width = zoomBase.get(t.key) * z;
    if (t.docId) {
      layoutDoc(t.docId, width);
    } else {
      const s = shapesOf().find((x) => x.id === t.shapeId);
      if (s) {
        const ratio = (s.y1 - s.y0) / (s.x1 - s.x0);
        s.x1 = s.x0 + width;
        s.y1 = s.y0 + width * ratio;
      }
    }
    zoomLevel.set(t.key, z);
    render();
  }

  // Smooth zoom: the size moves step by step towards the value of the slider
  function zoomSmoothTo(t, target) {
    cancelAnimationFrame(zoomAnim);
    const step = () => {
      const cur = zoomLevel.get(t.key) || 1;
      const next = Math.abs(target - cur) < 0.003 ? target : cur + (target - cur) * 0.35;
      applyZoom(t, next);
      if (next !== target) zoomAnim = requestAnimationFrame(step);
    };
    step();
  }

  function zoomBarElement() {
    if (zoomEl) return zoomEl;
    zoomEl = document.createElement("div");
    zoomEl.id = "zoom-bar";
    zoomEl.innerHTML =
      '<span class="zb-kind"></span><input class="zb-range" type="range" min="25" max="300" step="1" />' +
      '<span class="zb-pct"></span>';
    document.body.appendChild(zoomEl);
    const range = zoomEl.querySelector(".zb-range");
    range.addEventListener("pointerdown", () => {
      zoomDragging = true;
      zoomSnap = snapshot();
    });
    range.addEventListener("input", () => {
      const t = zoomTarget();
      if (t) zoomSmoothTo(t, Number(range.value) / 100);
      updateZoomVisibility();
    });
    range.addEventListener("change", () => {
      zoomDragging = false;
      if (zoomSnap) {
        commit(zoomSnap);
        zoomSnap = null;
      }
    });
    return zoomEl;
  }

  function updateZoomVisibility() {
    const t = zoomTarget();
    if (!t || tool !== "select") {
      if (zoomEl) zoomEl.classList.remove("on");
      return;
    }
    const el = zoomBarElement();
    const kindName = t.kind === "pdf" ? "PDF" : t.kind === "word" ? "Word" : "Image";
    const z = zoomLevel.get(t.key) || 1;
    // the shadow and the accent follow the file type: PDF blue, Word green, image yellow
    const palette = {
      pdf: { accent: "#1f5fd6", shade: "rgba(31,95,214,0.40)" },
      word: { accent: "#1a8f3c", shade: "rgba(26,143,60,0.40)" },
      image: { accent: "#d4a300", shade: "rgba(230,180,0,0.45)" },
    };
    const colors = palette[t.kind] || palette.image;
    if (t.kind === "image") {
      // image: a light black border and a yellow shadow with the same size as the PDF / Word shadow
      el.style.border = "1px solid #000000";
      el.style.boxShadow = "6px 6px 14px #ffd600"; // yellow background shadow, the same size as the PDF / Word bar shadow
    } else {
      el.style.border = "";
      el.style.boxShadow = "6px 6px 14px " + colors.shade;
    }
    el.querySelector(".zb-kind").style.color = colors.accent;
    el.querySelector(".zb-range").style.accentColor = colors.accent;
    el.querySelector(".zb-kind").textContent = kindName;
    el.querySelector(".zb-pct").textContent = Math.round(z * 100) + "%";
    const range = el.querySelector(".zb-range");
    if (!zoomDragging) range.value = String(Math.round(z * 100));
    // small window: the bar moves to the top; otherwise it sits at the bottom right
    const small = window.innerHeight < 520 || window.innerWidth < 760;
    el.style.top = small ? "60px" : "auto";
    el.style.bottom = small ? "auto" : "18px";
    // shown while the mouse is at the right or the bottom of the canvas (or the slider is used)
    const near = zoomDragging || lastPX > window.innerWidth - 240 || lastPY > window.innerHeight - 240;
    clearTimeout(zoomHideTimer);
    if (near) {
      el.classList.add("on");
    } else {
      zoomHideTimer = setTimeout(() => el.classList.remove("on"), 400); // auto-hide
    }
  }

  document.addEventListener("pointermove", (e) => {
    lastPX = e.clientX;
    lastPY = e.clientY;
    updateZoomVisibility();
  });
  document.addEventListener("pointerup", () => {
    if (!zoomDragging) updateZoomVisibility();
  });

  /* ---------- Toolbar visibility & eraser menu ---------- */

  let eraserMenuEl = null;
  let eraserMenuOpen = false;

  // The style panel hides while drawing or clicking empty canvas, and returns when a shape is clicked,
  // a tool is chosen, or the pointer nears the bottom. The toolbar never hides.
  function hideStyle() {
    document.body.classList.add("sp-hidden");
  }

  function showStyle() {
    document.body.classList.remove("sp-hidden");
  }

  function renderEraserMenu() {
    if (eraserMenuEl) eraserMenuEl.style.display = eraserMenuOpen ? "flex" : "none";
  }

  async function eraseAll() {
    finishEditing();
    if (!shapesOf().length) return;
    if (!(await askBox("Delete the drawn shapes on this tab? (Inserted files will stay.)", "Delete", "Cancel"))) return;
    const before = snapshot();
    board().shapes = shapesOf().filter(isMediaShape);
    selected = new Set();
    commit(before);
    render();
  }

  /* ---------- UI construction ---------- */

  // A pop-up lives inside its icon, so it is placed right above that icon
  function attachMenu(btn, menu) {
    menu.addEventListener("click", (e) => e.stopPropagation());
    btn.appendChild(menu);
  }

  /* ---------- Toolbar: minimise / expand, and move it to any side ---------- */

  let tbMinimised = false; // the tools are folded into the handle
  let tbDock = "home"; // home = bottom centre; l / r = bottom-left / bottom-right row; t / b = a column at the top / bottom edge

  // Menus of the toolbar use the same scale as its icons (a 42px icon = scale 1)
  function scaleToolbarMenus() {
    const b = toolbarEl.querySelector(".tool");
    if (b && !tbMinimised && b.offsetWidth) document.documentElement.style.setProperty("--ms", (b.offsetWidth / 42).toFixed(3));
  }

  function applyToolbarState() {
    toolbarEl.classList.toggle("collapsed", tbMinimised);
    toolbarEl.dataset.dock = tbDock;
    if (document.getElementById("voice-caption")) drawCaption(); // the caption follows the Toolbar
    // a top column starts below the tab bar, so it never covers the tabs or their menu
    const tabsEl = document.getElementById("tabs");
    toolbarEl.style.top = tbDock === "t" && tabsEl ? tabsEl.getBoundingClientRect().bottom + 12 + "px" : "";
    const img = toolbarEl.querySelector(".tb-handle img");
    if (img) img.src = tbMinimised ? "src/icons/to-expand.svg" : "src/icons/to-minimise.svg";
    scaleToolbarMenus();
    placePanels();
    setTimeout(() => {
      scaleToolbarMenus();
      placePanels();
    }, 280); // after the fold / expand animation
  }

  // Released in a corner area of the window, the toolbar docks to the nearest edge
  function dockAt(x, y) {
    const dl = x, dr = window.innerWidth - x, dt = y, db = window.innerHeight - y;
    const m = Math.min(dl, dr, dt, db);
    tbDock = m === dl ? "l" : m === dr ? "r" : m === dt ? "t" : "b";
    toolbarEl.style.left = "";
    toolbarEl.style.top = "";
    toolbarEl.style.bottom = "";
    toolbarEl.style.transform = "";
    applyToolbarState();
  }

  function buildDockHandle() {
    const h = document.createElement("button");
    h.className = "tb-handle";
    h.title = "Click: minimise / expand. Drag: move the toolbar";
    h.setAttribute("aria-label", "Minimise or expand the toolbar");
    h.innerHTML = '<img alt="" draggable="false" />';
    toolbarEl.appendChild(h);
    let drag = null;
    h.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      h.setPointerCapture(e.pointerId);
      const r = toolbarEl.getBoundingClientRect();
      drag = { x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    });
    h.addEventListener("pointermove", (e) => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) return;
      drag.moved = true;
      toolbarEl.classList.add("dragging");
      toolbarEl.style.left = e.clientX - drag.dx + "px";
      toolbarEl.style.top = e.clientY - drag.dy + "px";
      toolbarEl.style.bottom = "auto";
      toolbarEl.style.transform = "none";
    });
    const end = (e, cancel) => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      toolbarEl.classList.remove("dragging");
      if (cancel) return applyToolbarState();
      if (!moved) {
        tbMinimised = !tbMinimised;
        styleHidden = true;
        renderStyle();
        applyToolbarState();
      } else dockAt(e.clientX, e.clientY);
    };
    h.addEventListener("pointerup", (e) => end(e, false));
    h.addEventListener("pointercancel", (e) => end(e, true));
    applyToolbarState();
  }

  function renderToolbar() {
    toolbarEl.innerHTML = "";
    buildDockHandle();
    TOOLS.forEach((t, i) => {
      if (t.id === "rect" || t.id === "note") {
        const sep = document.createElement("span");
        sep.className = "sep";
        toolbarEl.appendChild(sep);
      }
      const btn = document.createElement("button");
      btn.className = "tool";
      btn.dataset.tool = t.id;
      btn.title = `${t.label} (${t.key.toUpperCase()})`;
      btn.setAttribute("aria-label", t.label);
      btn.setAttribute("aria-pressed", String(t.id === tool));
      btn.innerHTML =
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ` +
        `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[t.id]}</svg>`;
      const kbd = document.createElement("kbd");
      kbd.textContent = t.key.toUpperCase();
      btn.appendChild(kbd);
      btn.addEventListener("click", () => {
        setTool(t.id);
        if (t.id === "eraser") {
          eraserMenuOpen = true;
          renderEraserMenu();
        }
        if (t.id === "laser") {
          laserMenuOpen = true;
          renderLaserMenu();
        }
      });
      toolbarEl.appendChild(btn);
    });

    // Camera button, with its menu: Show / Off Camera, Start / Off Virtual Camera
    const camSep = document.createElement("span");
    camSep.className = "sep";
    toolbarEl.appendChild(camSep);
    const camBtn = document.createElement("button");
    camBtn.className = "tool";
    camBtn.title = "Camera (Q)";
    camBtn.setAttribute("aria-label", "Camera");
    camBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS.camera}</svg>`;
    camBtn.addEventListener("click", () => {
      const wasOpen = camMenuOpen;
      closeToolPopups();
      styleOpen = false;
      renderStyle();
      camMenuOpen = !wasOpen;
      renderCamMenu();
    });
    const camKbd = document.createElement("kbd");
    camKbd.textContent = "Q";
    camBtn.appendChild(camKbd);
    // Camera is in Tools (Ribbon), not in the Toolbar

    camMenuEl = document.createElement("div");
    camMenuEl.id = "camera-menu";
    camMenuEl.innerHTML =
      '<div class="tm-item"><div class="tm-label">Camera &#9656;</div>' +
      '<div class="tm-sub">' +
      '<button data-cam="rect">Rectangle</button>' +
      '<button data-cam="round">Circular</button>' +
      '<button data-cam="octagon">Octagon</button>' +
      '<hr />' +
      '<button data-cam="off">Camera Off</button>' +
      '</div></div>' +
      '<div class="tm-item"><div class="tm-label">Screen Shot &#9656;</div>' +
      '<div class="tm-sub">' +
      '<button data-shot-type="image">As Image</button>' +
      '<button data-shot-type="text">As Plain Text</button>' +
      '</div></div>';
    camMenuEl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      camMenuOpen = false;
      renderCamMenu();
      if (b.dataset.shotType) startShot(b.dataset.shotType);
      else runCamAction(b.dataset.cam);
    });
    attachMenu(camBtn, camMenuEl);


    // Calculator button and its menu: Standard or Scientific
    const calcBtn = document.createElement("button");
    calcBtn.className = "tool";
    calcBtn.title = "Calculator (C)";
    calcBtn.setAttribute("aria-label", "Calculator");
    calcBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/></svg>';
    calcBtn.addEventListener("click", () => {
      const wasOpen = calcMenuOpen;
      closeToolPopups();
      styleOpen = false;
      renderStyle();
      calcMenuOpen = !wasOpen;
      renderCalcMenu();
    });
    const calcKbd = document.createElement("kbd");
    calcKbd.textContent = "C";
    calcBtn.appendChild(calcKbd);
    // Calculator is in Tools (Ribbon), not in the Toolbar

    // Magnifier (B): select an area of the board to see it enlarged in its own window
    const magBtn = document.createElement("button");
    magBtn.className = "tool";
    magBtn.dataset.tool = "magnifier";
    magBtn.title = "Magnifier (B)";
    magBtn.setAttribute("aria-label", "Magnifier");
    magBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M8.5 11h5M11 8.5v5"/></svg>';
    const magKbd = document.createElement("kbd");
    magKbd.textContent = "B";
    magBtn.appendChild(magKbd);
    magBtn.addEventListener("click", () => {
      if (!magnifySelection()) setTool("magnifier");
    });
    // Magnifier is in Tools (Ribbon), not in the Toolbar

    calcMenuEl = document.createElement("div");
    calcMenuEl.id = "calc-menu";
    calcMenuEl.innerHTML = '<button data-calc="standard">Standard</button><button data-calc="scientific">Scientific</button>';
    calcMenuEl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      calcMenuOpen = false;
      renderCalcMenu();
      openCalculator(b.dataset.calc);
    });
    attachMenu(calcBtn, calcMenuEl);

    eraserMenuEl = document.createElement("div");
    eraserMenuEl.id = "eraser-menu";
    eraserMenuEl.innerHTML = '<button data-erase="one">Erase</button><button data-erase="all">Erase All</button>';
    eraserMenuEl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      eraserMenuOpen = false;
      renderEraserMenu();
      if (b.dataset.erase === "all") eraseAll();
    });
    attachMenu(toolbarEl.querySelector('[data-tool="eraser"]'), eraserMenuEl);

    laserMenuEl = document.createElement("div");
    laserMenuEl.id = "laser-menu";
    laserMenuEl.innerHTML =
      '<div class="tm-item"><div class="tm-label">Laser &#9656;</div><div class="tm-sub">' +
      '<button data-lcolor="#e03131"><i style="background:#e03131"></i>Red</button>' +
      '<button data-lcolor="#1971c2"><i style="background:#1971c2"></i>Blue</button>' +
      '<button data-lcolor="#2f9e44"><i style="background:#2f9e44"></i>Green</button>' +
      '</div></div>' +
      '<button data-ztool="spotlight">Spot Light</button>' +
      '<button data-ztool="reveal">Reveal</button>';
    laserMenuEl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.lcolor) {
        laserColor = b.dataset.lcolor;
        setTool("laser");
      } else if (b.dataset.ztool) {
        setTool(b.dataset.ztool);
      }
      laserMenuOpen = false;
      renderLaserMenu();
    });
    attachMenu(toolbarEl.querySelector('[data-tool="laser"]'), laserMenuEl);
  }

  /* ---------- Tab options menu ---------- */

  let tabMenuEl = null;

  function closeTabMenu() {
    if (tabMenuEl) {
      tabMenuEl.remove();
      tabMenuEl = null;
    }
  }

  function openTabMenu(index, anchor) {
    closeTabMenu();
    const r = anchor.getBoundingClientRect();
    tabMenuEl = document.createElement("div");
    tabMenuEl.id = "tab-menu";
    tabMenuEl.style.left = r.left + "px";
    tabMenuEl.style.top = r.bottom + 6 + "px";
    tabMenuEl.innerHTML = `
      <div class="tm-item"><div class="tm-label">Open File &#9656;</div>
        <div class="tm-sub">
          <button data-act="board-open">Open board (.mkz)</button>
          <hr />
          <button data-act="file" data-kind="pdf">PDF</button>
          <button data-act="file" data-kind="image">Image</button>
          <button data-act="file" data-kind="word">Word</button>
          <button data-act="file" data-kind="video">Video</button>
          <button data-act="file" data-kind="pptx">PowerPoint</button>
        </div></div>
      <div class="tm-item"><div class="tm-label">Tab bg &#9656;</div>
        <div class="tm-sub">
          <button data-act="bg" data-bg="transparent">Transparent</button>
          <button data-act="bg" data-bg="#ffffff" style="border-left:10px solid #ffffff">White</button>
          <button data-act="bg" data-bg="#ffe3e3" style="border-left:10px solid #ffe3e3">Rose</button>
          <button data-act="bg" data-bg="#fff3bf" style="border-left:10px solid #fff3bf">Lemon</button>
          <button data-act="bg" data-bg="#d3f9d8" style="border-left:10px solid #d3f9d8">Mint</button>
          <button data-act="bg" data-bg="#d0ebff" style="border-left:10px solid #d0ebff">Sky</button>
          <button data-act="bg" data-bg="#eebefa" style="border-left:10px solid #eebefa">Lilac</button>
          <button data-act="bg" data-bg="#000000" style="border-left:10px solid #000000">Black</button>
        </div></div>
      <div class="tm-item"><div class="tm-label">Insert &#9656;</div>
        <div class="tm-sub">
          <button data-act="insert-table">Table</button>
          ${clipArtMenuHtml()}
        </div></div>
      <div class="tm-item"><div class="tm-label">Grid &#9656;</div>
        <div class="tm-sub">
          <button data-act="grid" data-grid="corner">Corner dots</button>
          <button data-act="grid" data-grid="dots">Dots grid</button>
          <button data-act="grid" data-grid="lines">Line grid</button>
          <button data-act="grid" data-grid="none">No grid</button>
        </div></div>
      <div class="tm-item"><div class="tm-label">Save as &#9656;</div>
        <div class="tm-sub">
          <button data-act="save-pdf">PDF</button>
          <button data-act="save-image">Image</button>
          <hr />
          <button data-act="board-save">Save board (.mkz)</button>
        </div></div>
      <hr />
      <button data-act="rename">Rename</button>
      <button data-act="duplicate">Duplicate</button>
      <button data-act="close">Close</button>`;
    tabMenuEl.querySelector('[data-act="close"]').disabled = boards.length === 1;
    tabMenuEl.addEventListener("pointerover", fitSub);
    tabMenuEl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const act = b.dataset.act;
      closeTabMenu();
      if (act === "file") openFilePicker(b.dataset.kind);
      else if (act === "insert-table") openTableDialog();
      else if (act === "clip") insertClipPath(b.dataset.path);
      else if (act === "board-save") saveBoardFile();
      else if (act === "board-open") openBoardFile();
      else if (act === "bg") setBoardBg(index, b.dataset.bg);
      else if (act === "grid") setBoardGrid(index, b.dataset.grid);
      else if (act === "save-image" || act === "save-pdf") {
        if (index !== active) switchBoard(index);
        saveTabAs(act === "save-image" ? "image" : "pdf");
      }
      else if (act === "rename") renameBoard(index);
      else if (act === "duplicate") duplicateBoard(index);
      else if (act === "close") removeBoard(index);
    });
    document.body.appendChild(tabMenuEl);
  }

  // Keeps an open sub-menu on the screen: it moves up when it would run off the bottom,
  // and a list of items that still does not fit gets a scroll bar
  function fitSub(e) {
    const item = e.target.closest(".tm-item");
    if (!item) return;
    const sub = Array.from(item.children).find((c) => c.classList.contains("tm-sub"));
    if (!sub) return;
    const edge = 8;
    const h = window.innerHeight;
    sub.style.top = "-4px";
    sub.style.maxHeight = "";
    sub.style.overflowY = "";
    const r = sub.getBoundingClientRect();
    let shift = 0;
    if (r.bottom > h - edge) shift = Math.max(0, Math.min(r.bottom - (h - edge), r.top - edge));
    const top = r.top - shift;
    sub.style.top = -4 - shift + "px";
    sub.style.maxHeight = Math.max(60, h - edge - top) + "px";
    // Only the list of items scrolls (a menu that holds sub-menus must not, or its sub-menus get cut off)
    if (!sub.querySelector(":scope > .tm-item")) sub.style.overflowY = "auto";
  }

  // Opens a PDF, image or Word file chosen from disk in a new browser window
  /* ---------- Files: pictures, PDF pages and Word text open inside the board ---------- */

  const FILE_ACCEPT = {
    pdf: ".pdf",
    image: "image/*",
    word: ".docx",
    video: "video/*,.mkv,.mov,.m4v,.avi,.wmv,.flv,.mpg,.mpeg,.3gp,.ts,.ogv",
    pptx: ".pptx,.ppt",
  };
  const PDFJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
  const MAMMOTH_URL = "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js";
  const IMAGE_CACHE = new Map(); // picture source -> decoded image, so each one loads once
  const IMAGE_STORE = new Map(); // picture id -> image data; shapes keep only the id, so undo history stays small

  function imageFor(src) {
    if (!IMAGE_CACHE.has(src)) {
      const img = new Image();
      img.onload = () => render();
      img.src = src;
      IMAGE_CACHE.set(src, img);
    }
    return IMAGE_CACHE.get(src);
  }

  function readFile(file, asDataUrl) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error("file could not be read"));
      if (asDataUrl) r.readAsDataURL(file);
      else r.readAsArrayBuffer(file);
    });
  }

  function loadScript(url, ready) {
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = url;
      s.onload = resolve;
      s.onerror = () => reject(new Error("the viewer could not be loaded (check the internet connection)"));
      document.head.appendChild(s);
    });
  }

  // Step 1: a picture, downscaled so the saved board stays small
  async function pictureFromFile(file) {
    const img = new Image();
    img.src = await readFile(file, true);
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
    });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const png = file.type === "image/png";
    return { src: c.toDataURL(png ? "image/png" : "image/jpeg", 0.9), w0: c.width, h0: c.height };
  }

  // Step 2: each PDF page becomes a picture (up to 30 pages)
  async function pagesFromPdf(file) {
    return pagesFromPdfBytes(await readFile(file, false));
  }

  // The pages of a PDF (given as bytes) as pictures: the same path for PDF files and converted Word files
  async function pagesFromPdfBytes(bytes) {
    await loadScript(PDFJS_URL, () => window.pdfjsLib);
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_URL.replace("pdf.min.js", "pdf.worker.min.js");
    const pdf = await window.pdfjsLib.getDocument({ data: bytes }).promise;
    const spec = await askPages(pdf.numPages);
    if (spec === null) return [];
    const pages = parsePages(spec, pdf.numPages);
    if (!pages.length) throw new Error("invalid page numbers");

    const out = [];
    const scale = pages.length > 100 ? 2 : 3;
    const pr = progressStart("PDF pages");
    try {
      for (let k = 0; k < pages.length; k++) {
        pr.set(k, pages.length);
        const page = await pdf.getPage(pages[k]);
        const vp = page.getViewport({ scale });
        const c = document.createElement("canvas");
        c.width = Math.round(vp.width);
        c.height = Math.round(vp.height);
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        out.push({ src: c.toDataURL("image/jpeg", 0.9), w0: c.width, h0: c.height });
      }
    } finally {
      pr.end();
    }
    return out;
  }

  // Space between the pages of one document
  const DOC_GAP = 24;
  const JSZIP_URL = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
  const DOCX_PREVIEW_URL = "https://cdn.jsdelivr.net/npm/docx-preview@0.3.2/dist/docx-preview.min.js";
  const HTML2CANVAS_URL = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";

  // A .docx: in the desktop app it is converted to PDF and shown like a PDF file
  async function pagesFromWord(file) {
    if (window.padaDesktop && window.padaDesktop.convertDocx && file.path) {
      const pr = progressStart("Word pages");
      try {
        const pdfBytes = await window.padaDesktop.convertDocx(file.path);
        pr.end();
        return await pagesFromPdfBytes(pdfBytes);
      } catch (err) {
        pr.end();
        throw err;
      }
    }
    return pagesFromDocx(file);
  }

  // A .docx becomes one picture per page, laid out as the Word file would print it
  async function pagesFromDocx(file) {
    await loadScript(JSZIP_URL, () => window.JSZip); // docx-preview reads the .docx (zip) with JSZip
    await loadScript(DOCX_PREVIEW_URL, () => window.docx);
    await loadScript(HTML2CANVAS_URL, () => window.html2canvas);
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-30000px;top:0;background:#ffffff;";
    document.body.appendChild(host);
    const out = [];
    const pr = progressStart("Word pages");
    try {
      const buf = await readFile(file, false);
      await window.docx.renderAsync(new Blob([buf]), host);
      const pages = host.querySelectorAll("section.docx, .docx-wrapper > section");
      for (let k = 0; k < pages.length; k++) {
        pr.set(k, pages.length);
        const c = await window.html2canvas(pages[k], { scale: 2, backgroundColor: "#ffffff", useCORS: true });
        out.push({ src: c.toDataURL("image/jpeg", 0.9), w0: c.width, h0: c.height });
      }
    } finally {
      pr.end();
      host.remove();
    }
    if (!out.length) throw new Error("no pages found in the Word file");
    return out;
  }

  // The pages of one document, in order
  function docPages(docId) {
    return shapesOf().filter((s) => s.doc === docId).sort((a, b) => a.pg - b.pg);
  }

  // Stacks the pages of a document one below another, all with the same width; keeps the top-left corner
  function layoutDoc(docId, width) {
    const pages = docPages(docId);
    if (!pages.length) return;
    const left = Math.min(...pages.map((s) => s.x0));
    let y = Math.min(...pages.map((s) => s.y0));
    pages.forEach((s, i) => {
      const h = (width * s.h0) / s.w0;
      s.pg = i;
      s.x0 = left;
      s.x1 = left + width;
      s.y0 = y;
      s.y1 = y + h;
      y += h + DOC_GAP;
    });
  }

  // After a page is resized, the other pages of its document follow the same width
  function syncDocsAfterResize() {
    const docs = new Map();
    for (const s of shapesOf()) if (selected.has(s.id) && s.doc) docs.set(s.doc, bounds(s).x2 - bounds(s).x1);
    for (const [docId, width] of docs) layoutDoc(docId, width);
  }

  // Page border (black) and the document's light shadow (right and bottom)
  // Colours of the page border and the shadow: Word documents green, PDF documents blue
  function docColors(kind) {
    if (kind === "word") return { border: "#1a8f3c", shadow: "rgba(26,143,60,0.22)" };
    if (kind === "pdf") return { border: "#1f5fd6", shadow: "rgba(31,95,214,0.20)" };
    return { border: "#000000", shadow: "rgba(0,0,0,0.18)" };
  }

  function drawDocShadow(docId, shadow) {
    const pages = docPages(docId);
    const z = board().camera.zoom;
    const x1 = Math.min(...pages.map((s) => s.x0)), y1 = Math.min(...pages.map((s) => s.y0));
    const x2 = Math.max(...pages.map((s) => s.x1)), y2 = Math.max(...pages.map((s) => s.y1));
    const off = 8 / z;
    // the shadow is softened (blur 2 px, about 20% of the shadow offset)
    ctx.save();
    ctx.filter = "blur(2px)";
    ctx.fillStyle = shadow;
    ctx.fillRect(x1 + off, y1 + off, x2 - x1, y2 - y1);
    ctx.restore();
  }


  // Step 3: the text of a .docx becomes a note (old .doc files are not supported)
  async function textFromWord(file) {
    await loadScript(MAMMOTH_URL, () => window.mammoth);
    const result = await window.mammoth.extractRawText({ arrayBuffer: await readFile(file, false) });
    return result.value.trim() || "(empty document)";
  }

  // Places pictures one below another, starting at the centre of the view
  function insertImages(list, docId, docKind) {
    const c = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const before = snapshot();
    const created = [];
    let y = c.y;
    for (const { src, w0, h0 } of list) {
      const w = Math.min(600, w0);
      const h = (h0 * w) / w0;
      const x = c.x - w / 2;
      const ref = newId();
      IMAGE_STORE.set(ref, src);
      const s = { id: newId(), type: "image", ref, x0: x, y0: y, x1: x + w, y1: y + h, transparency: 0, blur: 0 };
      if (docId) Object.assign(s, { doc: docId, pg: created.length, w0, h0, dk: docKind }); // a page of a Word/PDF document
      shapesOf().push(s);
      created.push(s.id);
      y += h + (docId ? DOC_GAP : 20);
    }
    selected = new Set(created);
    commit(before);
    render();
  }

  function insertNote(text) {
    const c = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const before = snapshot();
    const s = {
      id: newId(),
      type: "note",
      text,
      x0: c.x - 210,
      y0: c.y,
      x1: c.x + 210,
      y1: c.y + NOTE_H,
      stroke: PALETTE[0],
      fill: NOTE_FILL,
      fontSize: 14,
      fromFile: true,
      family: "sans",
      transparency: 0,
      blur: 0,
    };
    shapesOf().push(s);
    fitTextBox(s);
    selected = new Set([s.id]);
    commit(before);
    render();
  }

  async function openIntoBoard(file, kind) {
    try {
      if (kind === "video") {
        await openVideo(file);
        return;
      }
      if (kind === "pptx") {
        await openDeck(file);
        return;
      }
      if (kind === "image") insertImages([await pictureFromFile(file)]);
      else if (kind === "pdf") insertImages(await pagesFromPdf(file), newId(), "pdf");
      else if (kind === "word") {
        if (!file.name.toLowerCase().endsWith(".docx")) {
          alert("Only .docx files can be opened. Old .doc files are not supported.");
          return;
        }
        insertImages(await pagesFromWord(file), newId(), "word");
      }
    } catch (err) {
      alert("Could not open the file: " + err.message);
    }
  }

  /* ---------- PDF page choice and progress ---------- */

  // A small box asking which pages to open ("all", or e.g. 1-5, 8, 12)
  function askPages(total) {
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.id = "pagebox";
      box.innerHTML =
        '<div class="pb-card">' +
        `<div><b>PDF: ${total} pages in total</b></div>` +
        '<label>Which pages to open? (e.g. 1-5, 8, 12, or all)</label>' +
        '<input type="text" value="all" />' +
        '<div class="pb-row"><button data-r="cancel">Cancel</button><button data-r="ok">Open</button></div>' +
        "</div>";
      document.body.appendChild(box);
      const input = box.querySelector("input");
      input.focus();
      input.select();
      const done = (value) => {
        box.remove();
        resolve(value);
      };
      box.addEventListener("click", (e) => {
        const r = e.target.dataset.r;
        if (r === "cancel") done(null);
        else if (r === "ok") done(input.value);
      });
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") done(input.value);
        else if (e.key === "Escape") done(null);
      });
    });
  }

  // "1-5, 8" -> [1, 2, 3, 4, 5, 8]; "all" or empty -> every page
  function parsePages(spec, n) {
    const text = spec.trim().toLowerCase();
    if (!text || text === "all") return Array.from({ length: n }, (_, i) => i + 1);
    const out = [];
    for (const part of text.split(",")) {
      const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!m) continue;
      const a = Number(m[1]);
      const b = m[2] ? Number(m[2]) : a;
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
        if (i >= 1 && i <= n && !out.includes(i)) out.push(i);
      }
    }
    return out;
  }

  // Shows "label done / total" with a bar at the bottom-left; returns set(done, total) and end()
  function progressStart(label) {
    let el = document.getElementById("progress");
    if (!el) {
      el = document.createElement("div");
      el.id = "progress";
      el.innerHTML = "<span></span><div class=\"pg\"><i></i></div>";
      document.body.appendChild(el);
    }
    el.style.display = "flex";
    const span = el.querySelector("span");
    const bar = el.querySelector("i");
    return {
      set(done, total) {
        span.textContent = `${label} ${done} / ${total}`;
        bar.style.width = (total ? (done / total) * 100 : 0) + "%";
      },
      end() {
        el.style.display = "none";
      },
    };
  }

  /* ---------- Full-tab export ---------- */

  // Paints every shape of a tab into an offscreen canvas, whatever part is on screen
  function exportScene(shapes, scale, transparent) {
    const bb = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    for (const s of shapes) {
      const b = bounds(s);
      bb.x1 = Math.min(bb.x1, b.x1);
      bb.y1 = Math.min(bb.y1, b.y1);
      bb.x2 = Math.max(bb.x2, b.x2);
      bb.y2 = Math.max(bb.y2, b.y2);
    }
    if (!shapes.length) Object.assign(bb, { x1: 0, y1: 0, x2: 800, y2: 600 });
    const pad = 20;
    const x1 = bb.x1 - pad;
    const y1 = bb.y1 - pad;
    const w = bb.x2 - bb.x1 + 2 * pad;
    const h = bb.y2 - bb.y1 + 2 * pad;
    const k = Math.min(scale, 8000 / Math.max(w, h));

    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(w * k));
    off.height = Math.max(1, Math.round(h * k));
    const prev = ctx;
    ctx = off.getContext("2d");
    try {
      if (!transparent) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, off.width, off.height);
      }
      ctx.setTransform(k, 0, 0, k, -x1 * k, -y1 * k);
      ctx.strokeStyle = "#1d1b2e";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const s of shapes) drawWithStyle(s);
    } finally {
      ctx = prev;
    }
    return off;
  }

  // Save as > Image / PDF: the whole current tab
  function saveTabAs(kind) {
    finishEditing();
    const b = board();
    const base = b.name.replace(/\s+/g, "_");
    if (kind === "image") {
      const off = exportScene(shapesOf(), 2, b.bg === "transparent");
      off.toBlob((blob) => download(blob, `${base}.png`), "image/png");
      return;
    }
    const off = exportScene(shapesOf(), 2, false);
    const bin = atob(off.toDataURL("image/jpeg", 0.92).split(",")[1]);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    download(buildPdf(bytes, off.width, off.height), `${base}.pdf`);
  }

  /* ---------- Presentation mode: every tab in order, full screen ---------- */

  let presentEl = null;
  let presentIndex = 0;
  let presentSlides = [];

  function showSlide() {
    presentEl.querySelector("img").src = presentSlides[presentIndex];
    presentEl.querySelector("span").textContent = `${boards[presentIndex].name}  ·  ${presentIndex + 1} / ${boards.length}`;
  }

  function presentStep(d) {
    presentIndex = Math.min(boards.length - 1, Math.max(0, presentIndex + d));
    showSlide();
  }

  // F5 starts from the current tab; → / Space / click go forward, ← goes back, Esc ends
  function startPresentation() {
    if (presentEl) return;
    finishEditing();
    selected = new Set();
    presentSlides = boards.map((b) => exportScene(b.shapes, 2, false).toDataURL("image/png"));
    presentIndex = active;

    presentEl = document.createElement("div");
    presentEl.id = "present";
    presentEl.innerHTML = '<img alt="" /><div class="pres-bar"><span></span><small>← → · Esc: close</small></div>';
    presentEl.addEventListener("click", (e) => {
      const half = presentEl.getBoundingClientRect().width / 2;
      presentStep(e.clientX < half ? -1 : 1);
    });
    document.body.appendChild(presentEl);
    showSlide();
  }

  function stopPresentation() {
    if (!presentEl) return;
    presentEl.remove();
    presentEl = null;
    presentSlides = [];
    render();
  }

  /* ---------- Video: a shape on the board (its layer works like any shape) ---------- */

  const VIDEO_STORE = new Map(); // ref -> { el, url, name }: the video element and its file
  let videoLoopRunning = false;
  let vuiBuilt = false;

  function selectedVideo() {
    const sel = shapesOf().filter((s) => selected.has(s.id));
    return sel.length === 1 && sel[0].type === "video" ? sel[0] : null;
  }

  // Keeps the picture's proportions after a resize
  function refitVideos() {
    for (const s of shapesOf()) {
      if ((s.type === "video" || s.type === "deck") && selected.has(s.id)) {
        s.y1 = s.y0 + (s.x1 - s.x0) / (s.ratio || 16 / 9);
      }
    }
  }

  // Redraws the board while any video is playing
  function startVideoLoop() {
    if (videoLoopRunning) return;
    videoLoopRunning = true;
    const step = () => {
      render();
      if ([...VIDEO_STORE.values()].some((v) => !v.el.paused)) requestAnimationFrame(step);
      else videoLoopRunning = false;
    };
    requestAnimationFrame(step);
  }

  // Loads a file into a hidden video element, ready once its size is known
  function loadVideoEntry(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const el = document.createElement("video");
      el.playsInline = true;
      el.preload = "auto";
      el.src = url;
      el.onloadedmetadata = () => resolve({ el, url, name: file.name, path: file.path || null });
      el.onerror = async () => {
        // Desktop app only: convert to MP4 (H.264/AAC) with the bundled ffmpeg, then play that
        if (!(window.padaDesktop && window.padaDesktop.transcodeVideo && file.path) || el.dataset.converted) {
          reject(new Error("this video format cannot be played"));
          return;
        }
        el.dataset.converted = "1";
        const pr = progressStart("Converting video (MP4)");
        pr.set(0, 1);
        try {
          el.src = await window.padaDesktop.transcodeVideo(file.path);
        } catch (err) {
          reject(new Error("Conversion failed: " + err.message));
        } finally {
          pr.end();
        }
      };
      el.addEventListener("play", startVideoLoop);
      el.addEventListener("pause", () => {
        render();
        updateVideoUI();
      });
      el.addEventListener("timeupdate", updateVideoUI);
      el.addEventListener("seeked", render);
      el.addEventListener("loadeddata", render);
    });
  }

  // Open File > Video: a new video shape at the centre of the view
  async function openVideo(file) {
    finishEditing();
    const entry = await loadVideoEntry(file);
    const ref = newId();
    VIDEO_STORE.set(ref, entry);
    const ratio = entry.el.videoWidth / entry.el.videoHeight || 16 / 9;
    const w = Math.min(480, entry.el.videoWidth || 480);
    const h = w / ratio;
    const c = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const before = snapshot();
    const s = {
      id: newId(),
      type: "video",
      ref,
      ratio,
      x0: c.x - w / 2,
      y0: c.y - h / 2,
      x1: c.x + w / 2,
      y1: c.y - h / 2 + h,
      transparency: 0,
      blur: 0,
    };
    shapesOf().push(s);
    selected = new Set([s.id]);
    commit(before);
    render();
  }

  // File > Open File inside the video's controls: replaces the selected video's file
  async function replaceVideo(file) {
    const s = selectedVideo();
    if (!s) return;
    const old = VIDEO_STORE.get(s.ref);
    if (old) {
      old.el.pause();
      URL.revokeObjectURL(old.url);
    }
    const entry = await loadVideoEntry(file);
    const before = snapshot();
    VIDEO_STORE.set(s.ref, entry);
    s.ratio = entry.el.videoWidth / entry.el.videoHeight || s.ratio;
    refitVideos();
    commit(before);
    render();
  }

  // The × in the video's header removes the video shape from the board
  function closeVideoShape() {
    const s = selectedVideo();
    if (!s) return;
    const v = VIDEO_STORE.get(s.ref);
    if (v) v.el.pause();
    deleteSelected();
  }

  // Header (×, name, File) above the video and control bar below it; shown only for a selected video
  function buildVideoUI() {
    if (vuiBuilt) return;
    vuiBuilt = true;
    const top = document.createElement("div");
    top.id = "vtop";
    top.innerHTML =
      '<button class="vx" title="Close video" aria-label="Close video">×</button>' +
      '<span class="vname"></span>' +
      '<div class="vfilewrap"><button class="vfilebtn" title="File">File ▾</button>' +
      '<div class="vfilemenu"><button>Open File</button></div></div>';
    const bottom = document.createElement("div");
    bottom.id = "vbottom";
    bottom.innerHTML =
      '<button data-vact="back" title="10 seconds back">« 10</button>' +
      '<button data-vact="play" class="vplay" title="Play / Pause">▶</button>' +
      '<button data-vact="fwd" title="10 seconds forward">10 »</button>' +
      '<input class="vseek" type="range" min="0" max="0" step="0.1" value="0" title="Position" />' +
      '<span class="vtime">0:00 / 0:00</span>' +
      '<select class="vspeed" title="Speed">' +
      [0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => `<option value="${s}"${s === 1 ? " selected" : ""}>${s}x</option>`).join("") +
      "</select>" +
      '<button data-vact="mute" class="vmute" title="Mute / Sound">🔊</button>' +
      '<input class="vvol" type="range" min="0" max="1" step="0.05" value="1" title="Volume" />';
    document.body.append(top, bottom);

    top.querySelector(".vx").addEventListener("click", closeVideoShape);
    const menu = top.querySelector(".vfilemenu");
    top.querySelector(".vfilebtn").addEventListener("click", () => menu.classList.toggle("open"));
    menu.addEventListener("click", () => {
      menu.classList.remove("open");
      const input = document.createElement("input");
      input.type = "file";
      input.accept = FILE_ACCEPT.video;
      input.addEventListener("change", () => {
        if (input.files[0]) replaceVideo(input.files[0]);
      });
      input.click();
    });

    bottom.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      const s = selectedVideo();
      if (!b || !s) return;
      const v = VIDEO_STORE.get(s.ref).el;
      const act = b.dataset.vact;
      if (act === "play") v.paused ? v.play() : v.pause();
      else if (act === "back") v.currentTime = Math.max(0, v.currentTime - 10);
      else if (act === "fwd") v.currentTime = Math.min(v.duration || Infinity, v.currentTime + 10);
      else if (act === "mute") {
        v.muted = !v.muted;
        b.textContent = v.muted ? "🔇" : "🔊";
      }
      updateVideoUI();
    });
    bottom.querySelector(".vseek").addEventListener("input", (e) => {
      const s = selectedVideo();
      if (s) VIDEO_STORE.get(s.ref).el.currentTime = Number(e.target.value);
    });
    bottom.querySelector(".vspeed").addEventListener("change", (e) => {
      const s = selectedVideo();
      if (s) VIDEO_STORE.get(s.ref).el.playbackRate = Number(e.target.value);
    });
    bottom.querySelector(".vvol").addEventListener("input", (e) => {
      const s = selectedVideo();
      if (!s) return;
      const v = VIDEO_STORE.get(s.ref).el;
      v.volume = Number(e.target.value);
      v.muted = false;
      bottom.querySelector(".vmute").textContent = "🔊";
    });
  }

  // Fills the header and controls from the selected video's state
  function updateVideoUI() {
    const top = document.getElementById("vtop");
    const bottom = document.getElementById("vbottom");
    const s = selectedVideo();
    if (!top || !s) return;
    const v = VIDEO_STORE.get(s.ref);
    if (!v) return;
    const fmt = (t) => (isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : "0:00");
    top.querySelector(".vname").textContent = v.name;
    bottom.querySelector(".vplay").textContent = v.el.paused ? "▶" : "⏸";
    bottom.querySelector(".vseek").max = v.el.duration || 0;
    bottom.querySelector(".vseek").value = v.el.currentTime;
    bottom.querySelector(".vtime").textContent = `${fmt(v.el.currentTime)} / ${fmt(v.el.duration)}`;
  }

  // Places the header above and the controls below the selected video, following it on the board
  function placeVideoUI() {
    if (!vuiBuilt) return;
    const top = document.getElementById("vtop");
    const bottom = document.getElementById("vbottom");
    const s = selectedVideo();
    if (!s) {
      top.style.display = "none";
      bottom.style.display = "none";
      return;
    }
    const cam = board().camera;
    const z = cam.zoom;
    const b = bounds(s);
    const left = b.x1 * z + cam.x;
    const right = b.x2 * z + cam.x;
    const w = Math.max(360, right - left);
    top.style.display = "flex";
    bottom.style.display = "flex";
    top.style.left = left + "px";
    top.style.top = b.y1 * z + cam.y - 40 + "px";
    top.style.width = w + "px";
    bottom.style.left = left + "px";
    bottom.style.top = b.y2 * z + cam.y + 6 + "px";
    bottom.style.width = w + "px";
    updateVideoUI();
  }

  /* ---------- PowerPoint: a slide-deck shape (slides converted by the desktop app) ---------- */

  const DECK_MS = 500; // length of a transition (Fade and Push: 0.5 s)
  const DECK_AUTO_MS = 5000; // time each slide stays during auto-play
  const deckAnim = new Map(); // shape id -> { from, dir, t0 } while a transition runs
  const deckLast = new Map(); // shape id -> time of the last auto-play step
  const deckStepT = new Map(); // shape id -> time the latest animation step started
  let deckLoopRunning = false;
  let duiBuilt = false;

  function selectedDeck() {
    const sel = shapesOf().filter((s) => selected.has(s.id));
    return sel.length === 1 && sel[0].type === "deck" ? sel[0] : null;
  }

  // Redraws while a transition or auto-play is running
  function startDeckLoop() {
    if (deckLoopRunning) return;
    deckLoopRunning = true;
    const step = () => {
      const now = performance.now();
      for (const [id, a] of deckAnim) if (now - a.t0 > DECK_MS + 100) deckAnim.delete(id);
      for (const s of shapesOf()) {
        if (s.type !== "deck" || !s.auto) continue;
        if (now - (deckLast.get(s.id) ?? now) >= DECK_AUTO_MS) {
          deckLast.set(s.id, now);
          if (!nextDeckStep(s)) {
            if (s.index < s.slides.length - 1) setDeckIndex(s, s.index + 1);
            else s.auto = false;
          }
        }
      }
      render();
      const busy =
        deckAnim.size > 0 ||
        shapesOf().some(
          (s) => s.type === "deck" && (s.auto || (deckStepT.has(s.id) && now - deckStepT.get(s.id) < 1500))
        );
      if (busy) requestAnimationFrame(step);
      else deckLoopRunning = false;
    };
    requestAnimationFrame(step);
  }

  // Which transition plays when a slide is entered; null means none
  function pushMode(d) {
    // d = the direction the picture moves: l (left), r (right), u (up), d (down)
    const map = { l: [1, "x"], r: [-1, "x"], u: [1, "y"], d: [-1, "y"] };
    const [dir, axis] = map[d] || map.l;
    return { mode: "push", dir, axis };
  }

  function transitionFor(s, idx) {
    const choice = s.transition || "file";
    if (choice === "none") return null;
    if (choice === "fade") return { mode: "fade" };
    if (choice.startsWith("push-")) return pushMode(choice.slice(5));
    // "From file": the transition stored for this slide in the PowerPoint file
    const t = (s.slideTrans || [])[idx] || { kind: "fade" };
    if (t.kind === "none") return null;
    if (t.kind === "push") return pushMode(t.dir);
    return { mode: "fade" };
  }

  function setDeckIndex(s, idx) {
    if (idx < 0 || idx >= s.slides.length || idx === s.index) return;
    const tr = transitionFor(s, idx);
    if (tr) deckAnim.set(s.id, { from: s.index, t0: performance.now(), ...tr });
    s.index = idx;
    s.step = 0;
    startDeckLoop();
    render();
  }

  // Shows the next animated object (one click); false when this slide has no more steps
  function deckSteps(s) {
    const sc = s.scenes && s.scenes[s.index];
    return sc ? sc.steps : [];
  }

  function nextDeckStep(s) {
    if ((s.step || 0) >= deckSteps(s).length) return false;
    s.step = (s.step || 0) + 1;
    deckStepT.set(s.id, performance.now());
    startDeckLoop();
    render();
    return true;
  }

  function drawDeckImg(ref, x, y, w, h) {
    const src = IMAGE_STORE.get(ref);
    const img = src && imageFor(src);
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, x, y, w, h);
  }

  // The current slide, with the transition (fade or slide) while it runs
  function drawDeck(s) {
    const b = bounds(s);
    const w = b.x2 - b.x1;
    const h = b.y2 - b.y1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x1, b.y1, w, h);
    ctx.clip();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(b.x1, b.y1, w, h);
    const anim = deckAnim.get(s.id);
    const p = anim ? Math.min(1, (performance.now() - anim.t0) / DECK_MS) : 1;
    const fromRef = anim ? s.slides[anim.from] : null;
    const toRef = s.slides[s.index];
    if (anim && p < 1) {
      if (anim.mode === "push") {
        // The old picture slides out while the new one slides in from the opposite side
        const size = anim.axis === "x" ? w : h;
        const ox = anim.axis === "x" ? 1 : 0;
        const oy = anim.axis === "y" ? 1 : 0;
        drawDeckImg(fromRef, b.x1 - anim.dir * p * size * ox, b.y1 - anim.dir * p * size * oy, w, h);
        drawDeckImg(toRef, b.x1 + anim.dir * (1 - p) * size * ox, b.y1 + anim.dir * (1 - p) * size * oy, w, h);
      } else {
        ctx.globalAlpha = 1 - p;
        drawDeckImg(fromRef, b.x1, b.y1, w, h);
        ctx.globalAlpha = p;
        drawDeckImg(toRef, b.x1, b.y1, w, h);
        ctx.globalAlpha = 1;
      }
    } else {
      drawDeckImg(toRef, b.x1, b.y1, w, h);
    }
    if (!anim || p >= 1) drawDeckOverlays(s, b, w, h);
    ctx.restore();
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 2 / board().camera.zoom;
    ctx.strokeRect(b.x1, b.y1, w, h);
  }


  // The animated objects are stored as native scenes. Pictures move into the picture store once.
  function prepScenes(scenes) {
    console.log("PADA animations:", JSON.stringify((scenes || []).map((sc) => sc.steps)));
    for (const sc of scenes || []) {
      for (const it of sc.items || []) {
        if (it.src) {
          it.ref = newId();
          IMAGE_STORE.set(it.ref, it.src);
          delete it.src;
        }
      }
    }
    return scenes || [];
  }

  // What an animated object looks like at this moment (position offset, opacity, zoom, wipe)
  function entranceState(eff, p, W, H) {
    const s = { visible: true, alpha: 1, dx: 0, dy: 0, sc: 1, clip: 1 };
    const q = 1 - p;
    if (eff.id === "1") return s; // Appear
    if (eff.id === "2") {
      // Fly In: subtype 1 = from top, 2 = from right, 4 = from bottom, 8 = from left
      if (eff.sub === 1) s.dy = -q * H;
      else if (eff.sub === 2) s.dx = q * W;
      else if (eff.sub === 8) s.dx = -q * W;
      else s.dy = q * H;
      return s;
    }
    if (eff.id === "22") return { ...s, clip: p }; // Wipe
    if (eff.id === "53") return { ...s, sc: 0.5 + 0.5 * p, alpha: p }; // Zoom
    return { ...s, alpha: p }; // Fade (and similar effects shown as fade)
  }

  function exitState(eff, p) {
    const s = { visible: true, alpha: 1, dx: 0, dy: 0, sc: 1, clip: 1 };
    if (eff.id === "2") return { ...s, dy: p * (deckScene && deckScene.H) }; // Fly Out (downwards)
    return { ...s, alpha: 1 - p }; // Fade Out
  }
  let deckScene = null;

  // Motion paths: the path is read into points (straight lines and curves), and the object
  // moves along it. Coordinates are fractions of the slide, starting at the object's place.
  const motionCache = new Map();
  function motionPoints(d) {
    if (motionCache.has(d)) return motionCache.get(d);
    const toks = d.match(/[MLCQZE]|-?\d*\.?\d+(?:e-?\d+)?/gi) || [];
    const pts = [{ x: 0, y: 0 }];
    let cur = { x: 0, y: 0 };
    let cmd = null;
    let i = 0;
    const num = () => parseFloat(toks[i++]);
    while (i < toks.length) {
      const t = toks[i];
      if (/^[A-Za-z]$/.test(t)) {
        cmd = t.toUpperCase();
        i++;
        if (cmd === "E") break;
        continue;
      }
      if (cmd === "M" || cmd === "L") {
        cur = { x: num(), y: num() };
        pts.push(cur);
        if (cmd === "M") cmd = "L";
      } else if (cmd === "C") {
        const x1 = num(), y1 = num(), x2 = num(), y2 = num(), x = num(), y = num();
        for (let k = 1; k <= 16; k++) {
          const u = k / 16;
          const v = 1 - u;
          pts.push({
            x: v * v * v * cur.x + 3 * v * v * u * x1 + 3 * v * u * u * x2 + u * u * u * x,
            y: v * v * v * cur.y + 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u * y,
          });
        }
        cur = { x, y };
      } else if (cmd === "Q") {
        const x1 = num(), y1 = num(), x = num(), y = num();
        for (let k = 1; k <= 16; k++) {
          const u = k / 16;
          const v = 1 - u;
          pts.push({ x: v * v * cur.x + 2 * v * u * x1 + u * u * x, y: v * v * cur.y + 2 * v * u * y1 + u * u * y });
        }
        cur = { x, y };
      } else {
        i++; // unknown token: skip
      }
    }
    const cum = [0];
    for (let k = 1; k < pts.length; k++) {
      cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
    }
    const mp = { pts, cum, total: cum[cum.length - 1] || 0 };
    motionCache.set(d, mp);
    return mp;
  }

  // The point reached after the fraction t (0 to 1) of the path's length
  function pointOnPath(mp, t) {
    if (!mp.total || mp.pts.length < 2) return { x: 0, y: 0 };
    const target = Math.min(1, Math.max(0, t)) * mp.total;
    let k = 1;
    while (k < mp.cum.length - 1 && mp.cum[k] < target) k++;
    const seg = mp.cum[k] - mp.cum[k - 1] || 1;
    const f = (target - mp.cum[k - 1]) / seg;
    const a = mp.pts[k - 1];
    const b = mp.pts[k];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  // Emphasis effects: the object changes while its step plays, then returns to normal.
  // The preset numbers below follow PowerPoint's own codes; unknown ones show a pulse
  // and are logged to the console (Ctrl+Alt+D) so they can be added.
  function emphasisState(eff, p) {
    const s = { visible: true, alpha: 1, dx: 0, dy: 0, sc: 1, clip: 1, rot: 0, filter: "none" };
    const bump = Math.sin(Math.PI * p); // rises from 0 to 1 and back to 0
    switch (eff.id) {
      case "8": // Spin
        return { ...s, rot: p * 2 * Math.PI };
      case "6": // Grow / Shrink
        return { ...s, sc: 1 + 0.5 * bump };
      case "26": // Pulse
        return { ...s, sc: 1 + 0.25 * bump };
      case "28": // Teeter
        return { ...s, rot: Math.sin(p * Math.PI * 4) * 0.17 * bump };
      case "19": // Transparency
        return { ...s, alpha: 1 - 0.7 * bump };
      case "14": // Desaturate
        return { ...s, filter: `grayscale(${bump})` };
      case "13": // Darken
        return { ...s, filter: `brightness(${1 - 0.5 * bump})` };
      case "15": // Lighten
        return { ...s, filter: `brightness(${1 + 0.5 * bump})` };
      default:
        console.warn("PADA emphasis preset", eff.id, "(shown as Pulse)");
        return { ...s, sc: 1 + 0.25 * bump };
    }
  }

  function itemState(sc, id, step, now, t0) {
    const base = { visible: true, alpha: 1, dx: 0, dy: 0, sc: 1, clip: 1 };
    let eff = null;
    let gi = -1;
    sc.steps.forEach((g, i) =>
      g.forEach((e) => {
        if (e.spid === id) {
          eff = e;
          gi = i;
        }
      })
    );
    if (!eff) return base;
    const shown = gi < step;
    const current = gi === step - 1;
    const p = shown ? (current ? Math.min(1, (now - t0) / Math.max(1, eff.dur)) : 1) : 0;
    if (eff.cls === "entr") {
      if (!shown) return { ...base, visible: false };
      return entranceState(eff, p, sc.W, sc.H);
    }
    if (eff.cls === "exit") {
      if (!shown) return base; // before its click the object is shown
      if (eff.id === "1" || p >= 1) return { ...base, visible: false }; // Disappear, or finished
      deckScene = sc;
      return exitState(eff, p);
    }
    if (eff.cls === "emph") {
      if (!shown) return base; // before its click: normal
      return emphasisState(eff, p);
    }
    if (eff.cls === "path") {
      if (!shown || !eff.path) return base; // stays at its end point once the motion is done
      const q = pointOnPath(motionPoints(eff.path), p);
      return { ...base, dx: q.x * sc.W, dy: q.y * sc.H };
    }
    return base;
  }

  const runKey = (it) => `${it.size}|${it.color}|${it.b}|${it.i}|${it.font}`;

  // Draws one line of text as runs of equal style; a whole run is one fillText, so Bangla letters join correctly
  function drawLineRuns(items, x, y, fallbackColor, fam) {
    let i = 0;
    while (i < items.length) {
      const key = runKey(items[i]);
      let j = i;
      let txt = "";
      while (j < items.length && runKey(items[j]) === key) {
        txt += items[j].t;
        j++;
      }
      const it = items[i];
      setCharFont(it.size, it.font ? `"${it.font}", sans-serif` : fam, it.b, it.i);
      ctx.fillStyle = it.color || fallbackColor;
      ctx.fillText(txt, x, y);
      x += ctx.measureText(txt).width;
      i = j;
    }
  }

  // Text of a text box: paragraphs, bold/italic, fonts, colours, alignment and vertical anchor
  function drawNativeText(it, x, y, w, h, k) {
    const inset = 91440 * k; // 0.1 inch
    let text = "";
    const attrs = [];
    it.paras.forEach((p, pi) => {
      if (pi) {
        text += "\n";
        attrs.push(null);
      }
      for (const r of p.runs) {
        for (const ch of r.t) {
          text += ch;
          attrs.push({
            size: r.sz * 12700 * k,
            color: r.color,
            b: r.b,
            i: r.i,
            font: r.font || (/[\u0980-\u09FF]/.test(ch) ? "Nirmala UI" : null),
            algn: p.algn,
          });
        }
      }
    });
    if (!text.trim()) return;
    const first = it.paras[0].runs[0];
    const obj = { text, attrs, fontSize: (first ? first.sz : 18) * 12700 * k, family: "sans" };
    const avail = w - 2 * inset;
    const lay = layoutRich(obj, avail);
    const top = y + inset;
    const free = h - 2 * inset - lay.height;
    let yy = it.anchor === "ctr" ? top + Math.max(0, free) / 2 : it.anchor === "b" ? top + Math.max(0, free) : top;
    for (const line of lay.lines) {
      const algn = line.items.length ? line.items[0].algn : "l";
      const lineW = line.items.reduce((t, itm) => t + itm.w, 0);
      let xx = x + inset;
      if (algn === "ctr") xx += (avail - lineW) / 2;
      else if (algn === "r") xx += avail - lineW;
      drawLineRuns(line.items, xx, yy + line.base, "#1d1b2e", familyOf(obj));
      yy += line.h;
    }
  }

  function drawNativeItem(it, x, y, w, h, k) {
    if (it.kind === "pic") {
      const img = it.ref && imageFor(IMAGE_STORE.get(it.ref));
      if (img && img.complete && img.naturalWidth) ctx.drawImage(img, x, y, w, h);
      return;
    }
    if (it.fill || it.line) {
      ctx.beginPath();
      if (it.prst === "ellipse") ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      else if (it.prst === "roundRect") ctx.roundRect(x, y, w, h, Math.min(w, h) * 0.1);
      else ctx.rect(x, y, w, h);
      if (it.fill) {
        ctx.fillStyle = it.fill;
        ctx.fill();
      }
      if (it.line) {
        ctx.strokeStyle = it.line.color;
        ctx.lineWidth = Math.max(1, it.line.w * k);
        ctx.stroke();
      }
    }
    if (it.paras && it.paras.length) drawNativeText(it, x, y, w, h, k);
  }

  // The animated objects of the current slide, drawn over its picture as their steps are shown
  function drawDeckOverlays(s, b, w, h) {
    const sc = s.scenes && s.scenes[s.index];
    if (!sc || !sc.items || !sc.items.length) return;
    const k = w / sc.W;
    const t0 = deckStepT.get(s.id) ?? 0;
    const now = performance.now();
    for (const it of sc.items) {
      deckScene = sc;
      const st = itemState(sc, it.id, s.step || 0, now, t0);
      if (!st.visible) continue;
      const x = b.x1 + it.x * k + st.dx * k;
      const y = b.y1 + it.y * k + st.dy * k;
      const iw = it.w * k;
      const ih = it.h * k;
      ctx.save();
      ctx.globalAlpha = st.alpha;
      if (st.clip < 1) {
        ctx.beginPath();
        ctx.rect(x, y, iw * st.clip, ih);
        ctx.clip();
      }
      if (st.sc !== 1 || st.rot) {
        const cx = x + iw / 2;
        const cy = y + ih / 2;
        ctx.translate(cx, cy);
        ctx.rotate(st.rot || 0);
        ctx.scale(st.sc, st.sc);
        ctx.translate(-cx, -cy);
      }
      if (st.filter && st.filter !== "none") ctx.filter = st.filter;
      drawNativeItem(it, x, y, iw, ih, k);
      ctx.restore();
    }
  }

  // Renders each slide of a .pptx (converted to PDF by the desktop app) into the picture store
  async function convertDeck(file) {
    if (!(window.padaDesktop && window.padaDesktop.convertPptx && file.path)) {
      throw new Error("PowerPoint files open only in the desktop app");
    }
    const pr = progressStart("PowerPoint slides");
    try {
      pr.set(0, 1);
      const conv = await window.padaDesktop.convertPptx(file.path);
      const bytes = conv.pdf;
      await loadScript(PDFJS_URL, () => window.pdfjsLib);
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_URL.replace("pdf.min.js", "pdf.worker.min.js");
      const pdf = await window.pdfjsLib.getDocument({ data: bytes }).promise;
      const refs = [];
      let ratio = 16 / 9;
      for (let i = 1; i <= pdf.numPages; i++) {
        pr.set(i - 1, pdf.numPages);
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale: 2.5 });
        const c = document.createElement("canvas");
        c.width = Math.round(vp.width);
        c.height = Math.round(vp.height);
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        const ref = newId();
        IMAGE_STORE.set(ref, c.toDataURL("image/jpeg", 0.9));
        refs.push(ref);
        if (i === 1) ratio = c.width / c.height;
      }
      return { refs, ratio, transitions: conv.transitions || [], scenes: conv.scenes || [] };
    } finally {
      pr.end();
    }
  }

  // Open File > PowerPoint: a new slide-deck shape at the centre of the view
  async function openDeck(file) {
    finishEditing();
    const { refs, ratio, transitions, scenes } = await convertDeck(file);
    const w = 640;
    const h = w / ratio;
    const c = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const before = snapshot();
    const s = {
      id: newId(),
      type: "deck",
      name: file.name,
      slides: refs,
      index: 0,
      ratio,
      transition: "file",
      slideTrans: transitions,
      scenes: prepScenes(scenes),
      step: 0,
      auto: false,
      x0: c.x - w / 2,
      y0: c.y - h / 2,
      x1: c.x + w / 2,
      y1: c.y - h / 2 + h,
      transparency: 0,
      blur: 0,
    };
    shapesOf().push(s);
    selected = new Set([s.id]);
    commit(before);
    render();
  }

  // File > Open File inside the deck's header: replaces the selected deck's slides
  async function replaceDeck(file) {
    const s = selectedDeck();
    if (!s) return;
    const { refs, ratio, transitions, scenes } = await convertDeck(file);
    const before = snapshot();
    s.name = file.name;
    s.slideTrans = transitions;
    s.scenes = prepScenes(scenes);
    s.step = 0;
    s.slides = refs;
    s.index = 0;
    s.ratio = ratio;
    refitVideos();
    commit(before);
    render();
  }

  // Header (×, name, File) above and control bar below the selected deck
  function buildDeckUI() {
    if (duiBuilt) return;
    duiBuilt = true;
    const top = document.createElement("div");
    top.id = "dtop";
    top.innerHTML =
      '<button class="vx" title="Close" aria-label="Close">×</button>' +
      '<span class="vname"></span>' +
      '<div class="vfilewrap"><button class="vfilebtn" title="File">File ▾</button>' +
      '<div class="vfilemenu"><button>Open File</button></div></div>';
    const bottom = document.createElement("div");
    bottom.id = "dbottom";
    bottom.innerHTML =
      '<button data-dact="prev" title="Previous slide">«</button>' +
      '<span class="dcount">1 / 1</span>' +
      '<button data-dact="next" title="Next slide">»</button>' +
      '<button data-dact="auto" class="dauto" title="Auto play">▶ Auto</button>' +
      '<select class="dtrans" title="Transition">' +
      '<option value="file">From file</option><option value="fade">Fade (0.5 s)</option>' +
      '<option value="push-l">Push ← (left)</option><option value="push-r">Push → (right)</option>' +
      '<option value="push-u">Push ↑ (up)</option><option value="push-d">Push ↓ (down)</option>' +
      '<option value="none">None</option>' +
      "</select>";
    document.body.append(top, bottom);

    top.querySelector(".vx").addEventListener("click", () => deleteSelected());
    const menu = top.querySelector(".vfilemenu");
    top.querySelector(".vfilebtn").addEventListener("click", () => menu.classList.toggle("open"));
    menu.addEventListener("click", () => {
      menu.classList.remove("open");
      const input = document.createElement("input");
      input.type = "file";
      input.accept = FILE_ACCEPT.pptx;
      input.addEventListener("change", () => {
        if (input.files[0]) replaceDeck(input.files[0]).catch((err) => alert("Could not open the file: " + err.message));
      });
      input.click();
    });
    bottom.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      const s = selectedDeck();
      if (!b || !s) return;
      if (b.dataset.dact === "prev") {
        setDeckIndex(s, s.index - 1);
        s.step = deckSteps(s).length; // going back shows the earlier slide complete
      } else if (b.dataset.dact === "next") {
        if (!nextDeckStep(s)) setDeckIndex(s, s.index + 1);
      }
      else if (b.dataset.dact === "auto") {
        s.auto = !s.auto;
        deckLast.set(s.id, performance.now());
        if (s.auto) startDeckLoop();
      }
      render();
    });
    bottom.querySelector(".dtrans").addEventListener("change", (e) => {
      const s = selectedDeck();
      if (s) s.transition = e.target.value;
    });
  }

  function placeDeckUI() {
    if (!duiBuilt) return;
    const top = document.getElementById("dtop");
    const bottom = document.getElementById("dbottom");
    const s = selectedDeck();
    if (!s) {
      top.style.display = "none";
      bottom.style.display = "none";
      return;
    }
    const cam = board().camera;
    const z = cam.zoom;
    const b = bounds(s);
    const left = b.x1 * z + cam.x;
    const w = Math.max(360, (b.x2 - b.x1) * z);
    top.style.display = "flex";
    bottom.style.display = "flex";
    top.style.left = left + "px";
    top.style.top = b.y1 * z + cam.y - 40 + "px";
    top.style.width = w + "px";
    bottom.style.left = left + "px";
    bottom.style.top = b.y2 * z + cam.y + 6 + "px";
    bottom.style.width = w + "px";
    top.querySelector(".vname").textContent = s.name;
    bottom.querySelector(".dcount").textContent = `${s.index + 1} / ${s.slides.length}`;
    bottom.querySelector(".dauto").textContent = s.auto ? "❚❚ Auto" : "▶ Auto";
    bottom.querySelector(".dtrans").value = s.transition || "file";
  }

  /* ---------- Calculator (Standard and Scientific; last 10 calculations kept while open) ---------- */

  let calcEl = null;
  let calcFocus = false; // keyboard goes to the calculator after it has been used
  let calcDrag = null;
  const calc = { mode: "standard", expr: "", deg: true, fresh: false, error: false, history: [] };
  const CALC_FUNCS = ["sin", "cos", "tan", "log", "ln", "sqrt"];

  // Evaluates an expression without eval: supports + - * / ^ ( ) ! %, sin cos tan (degrees or radians), log, ln, sqrt, pi, e
  function calcEval(src, deg) {
    const toks = src.replace(/\s+/g, "").match(/\d+\.?\d*|\.\d+|[A-Za-z]+|[+\-*/^()!%]/g) || [];
    const out = [];
    const ops = [];
    const prec = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 3, neg: 4 };
    let prevValue = false;
    for (const t of toks) {
      if (/^[\d.]/.test(t)) {
        out.push(parseFloat(t));
        prevValue = true;
      } else if (/^[A-Za-z]+$/.test(t)) {
        const lt = t.toLowerCase();
        if (lt === "pi") out.push(Math.PI);
        else if (lt === "e") out.push(Math.E);
        else if (CALC_FUNCS.includes(lt)) {
          ops.push({ fn: lt });
          prevValue = false;
          continue;
        } else throw new Error("unknown " + t);
        prevValue = true;
      } else if (t === "(") {
        ops.push("(");
        prevValue = false;
      } else if (t === ")") {
        while (ops.length && ops[ops.length - 1] !== "(") out.push(ops.pop());
        if (!ops.length) throw new Error("brackets");
        ops.pop();
        if (ops.length && typeof ops[ops.length - 1] === "object") out.push(ops.pop());
        prevValue = true;
      } else if (t === "!" || t === "%") {
        out.push(t);
        prevValue = true;
      } else {
        if (t === "-" && !prevValue) {
          ops.push("neg");
          continue;
        }
        if (t === "+" && !prevValue) continue;
        while (ops.length) {
          const top = ops[ops.length - 1];
          if (top === "(" || typeof top === "object") break;
          const rightAssoc = t === "^";
          if (rightAssoc ? prec[t] < prec[top] : prec[t] <= prec[top]) out.push(ops.pop());
          else break;
        }
        ops.push(t);
        prevValue = false;
      }
    }
    while (ops.length) {
      const o = ops.pop();
      if (o === "(") throw new Error("brackets");
      out.push(o);
    }
    const st = [];
    const trig = (f, x) => {
      const a = deg ? (x * Math.PI) / 180 : x;
      return f(a);
    };
    for (const o of out) {
      if (typeof o === "number") st.push(o);
      else if (o === "!") {
        const n = st.pop();
        if (n < 0 || n > 170 || n !== Math.floor(n)) throw new Error("factorial");
        let f = 1;
        for (let k = 2; k <= n; k++) f *= k;
        st.push(f);
      } else if (o === "%") st.push(st.pop() / 100);
      else if (o === "neg") st.push(-st.pop());
      else if (typeof o === "object") {
        const x = st.pop();
        const v =
          o.fn === "sin" ? trig(Math.sin, x)
          : o.fn === "cos" ? trig(Math.cos, x)
          : o.fn === "tan" ? trig(Math.tan, x)
          : o.fn === "log" ? Math.log10(x)
          : o.fn === "ln" ? Math.log(x)
          : Math.sqrt(x);
        st.push(v);
      } else {
        const b = st.pop();
        const a = st.pop();
        st.push(o === "+" ? a + b : o === "-" ? a - b : o === "*" ? a * b : o === "/" ? a / b : Math.pow(a, b));
      }
    }
    if (st.length !== 1 || !isFinite(st[0])) throw new Error("result");
    return st[0];
  }

  function calcFormat(v) {
    const a = Math.abs(v);
    if (a !== 0 && (a >= 1e12 || a < 1e-9)) return v.toExponential(6);
    return String(Number(v.toPrecision(12)));
  }

  function calcPress(k) {
    if (k === "=") {
      calcEquals();
      return;
    }
    calc.error = false;
    if (k === "C") calc.expr = "";
    else if (k === "DEL") calc.expr = calc.expr.slice(0, -1);
    else if (k === "neg") calc.expr = calc.expr.startsWith("-") ? calc.expr.slice(1) : "-" + calc.expr;
    else if (k === "deg") calc.deg = !calc.deg;
    else {
      if (calc.fresh && /^[\d.]$/.test(k)) calc.expr = "";
      calc.expr += k;
    }
    calc.fresh = false;
    renderCalc();
  }

  function calcEquals() {
    if (!calc.expr) return;
    try {
      const text = calcFormat(calcEval(calc.expr, calc.deg));
      calc.history.unshift({ expr: calc.expr, result: text });
      calc.history = calc.history.slice(0, 10);
      calc.expr = text;
      calc.fresh = true;
    } catch {
      calc.error = true;
    }
    renderCalc();
  }

  const CALC_SCI = [
    ["sin(", "sin"], ["cos(", "cos"], ["tan(", "tan"], ["pi", "π"], ["e", "e"],
    ["ln(", "ln"], ["log(", "log"], ["sqrt(", "√"], ["^2", "x²"], ["^", "xʸ"],
    ["!", "n!"], ["(", "("], [")", ")"], ["%", "%"], ["deg", calc.deg ? "DEG" : "RAD"],
  ];
  const CALC_STD = [
    ["C", "C", "fn"], ["DEL", "⌫", "fn"], ["%", "%", "fn"], ["/", "÷", "op"],
    ["7", "7"], ["8", "8"], ["9", "9"], ["*", "×", "op"],
    ["4", "4"], ["5", "5"], ["6", "6"], ["-", "−", "op"],
    ["1", "1"], ["2", "2"], ["3", "3"], ["+", "+", "op"],
    ["neg", "±"], ["0", "0"], [".", "."], ["=", "=", "eq"],
  ];

  function calcPreview() {
    if (!calc.expr || calc.fresh) return "";
    try {
      return calcFormat(calcEval(calc.expr, calc.deg));
    } catch {
      return "";
    }
  }

  function renderCalc() {
    if (!calcEl) return;
    const sci = calc.mode === "scientific";
    const sciKeys = CALC_SCI.map(([k, l]) => {
      const label = k === "deg" ? (calc.deg ? "DEG" : "RAD") : l;
      return `<button data-k="${k}" class="fn">${label}</button>`;
    }).join("");
    const stdKeys = CALC_STD.map(([k, l, c]) => `<button data-k="${k}" class="${c || "num"}">${l}</button>`).join("");
    // Oldest first, numbered (1), (2)...; the newest is at the bottom
    const hist = calc.history.length
      ? calc.history
          .map((h, i) => ({ h, i }))
          .reverse()
          .map(({ h, i }) => {
            const n = calc.history.length - i;
            return `<button class="calc-h" data-h="${i}"><span class="calc-n">(${n})</span><span class="calc-eq">${h.expr} = ${h.result}</span></button>`;
          })
          .join("")
      : '<div class="calc-empty">No calculations yet</div>';
    const shown = calc.error ? "Error" : calc.expr ? calcPreview() : "0";
    calcEl.innerHTML = `
      <div class="calc-head">
        <span>Calculator · ${sci ? "Scientific" : "Standard"}</span>
        <button class="calc-x" title="Close" aria-label="Close">×</button>
      </div>
      <div class="calc-screen">
        <div class="calc-expr">${calc.expr || "&nbsp;"}</div>
        <div class="calc-res">${shown || "0"}</div>
      </div>
      <div class="calc-keys ${sci ? "sci" : ""}">${sci ? sciKeys : ""}${stdKeys}</div>
      <div class="calc-hist">
        <div class="calc-hhead"><span></span><button class="calc-clear">Clear</button></div>
        ${hist}
      </div>`;
  }

  function calcKey(e) {
    const map = { Enter: "=", Escape: "C", Backspace: "DEL", "*": "*", "/": "/" };
    const k = map[e.key] || (/^[0-9.+\-*/^()%!]$/.test(e.key) ? e.key : null);
    if (!k) return false;
    e.preventDefault();
    calcPress(k);
    return true;
  }

  function closeCalculator() {
    if (calcEl) calcEl.remove();
    calcEl = null;
    calcFocus = false;
    calc.history = [];
    calc.expr = "";
    calc.fresh = false;
  }

  function openCalculator(mode) {
    calc.mode = mode;
    if (!calcEl) {
      calcEl = document.createElement("div");
      calcEl.id = "calc";
      calcEl.style.left = Math.max(0, (window.innerWidth - 300) / 2) + "px";
      calcEl.style.top = "72px";
      calcEl.addEventListener("pointerdown", (e) => {
        calcFocus = true;
        if (e.target.closest(".calc-head") && !e.target.closest("button")) {
          calcEl.setPointerCapture(e.pointerId);
          calcDrag = { dx: e.clientX - calcEl.offsetLeft, dy: e.clientY - calcEl.offsetTop };
        }
      });
      calcEl.addEventListener("pointermove", (e) => {
        if (!calcDrag) return;
        calcEl.style.left = Math.min(window.innerWidth - calcEl.offsetWidth, Math.max(0, e.clientX - calcDrag.dx)) + "px";
        calcEl.style.top = Math.min(window.innerHeight - calcEl.offsetHeight, Math.max(0, e.clientY - calcDrag.dy)) + "px";
      });
      calcEl.addEventListener("pointerup", () => {
        calcDrag = null;
      });
      calcEl.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.classList.contains("calc-x")) closeCalculator();
        else if (b.classList.contains("calc-clear")) {
          calc.history = [];
          renderCalc();
        } else if (b.dataset.h !== undefined) {
          calc.expr = calc.history[Number(b.dataset.h)].result;
          calc.fresh = true;
          renderCalc();
        } else if (b.dataset.k !== undefined) calcPress(b.dataset.k);
      });
      document.body.appendChild(calcEl);
    }
    renderCalc();
  }

  /* ---------- Spelling: red wavy underline and suggestions for English words (desktop app) ---------- */

  const spellCache = new Map(); // word -> { ok, sugg }
  const spellWait = new Set();
  let spellHits = []; // underlined words on the board for this frame
  let spellBusy = false;
  let spellOff = false;
  let spellEl = null;

  // Checks words with the desktop spell checker; the board is redrawn when results arrive
  function requestSpell(words) {
    if (spellOff || !window.padaDesktop || !window.padaDesktop.spellCheck) return;
    for (const w of words) if (!spellCache.has(w)) spellWait.add(w);
    if (spellBusy || !spellWait.size) return;
    spellBusy = true;
    const batch = [...spellWait];
    spellWait.clear();
    window.padaDesktop
      .spellCheck(batch)
      .then((res) => {
        for (const r of res) spellCache.set(r.word, r);
        spellBusy = false;
        render();
        if (spellWait.size) requestSpell([]);
      })
      .catch(() => {
        spellOff = true;
        spellBusy = false;
      });
  }

  // Draws a wavy red line under each misspelled word of a text or note, and records where it is
  function drawSpellMarks(s, lay, b, pad) {
    const z = board().camera.zoom;
    const seen = {};
    let y = b.y1 + pad;
    for (const line of lay.lines) {
      let x = b.x1 + pad;
      let cur = null;
      const flush = () => {
        if (!cur) return;
        const word = cur.text.replace(/^'+|'+$/g, "");
        if (word.length >= 2) {
          const c = spellCache.get(word);
          const nth = seen[word] || 0;
          seen[word] = nth + 1;
          if (c && !c.ok) {
            ctx.save();
            ctx.strokeStyle = "#e03131";
            ctx.lineWidth = 1.2 / z;
            ctx.beginPath();
            const yy = cur.y + 3 / z;
            const step = 3 / z;
            ctx.moveTo(cur.x1, yy);
            for (let xw = cur.x1; xw < cur.x2; xw += step * 2) {
              ctx.lineTo(xw + step, yy - 1.6 / z);
              ctx.lineTo(xw + step * 2, yy);
            }
            ctx.stroke();
            ctx.restore();
            spellHits.push({ id: s.id, word, nth, sugg: c.sugg, x1: cur.x1, x2: cur.x2, y0: cur.y - line.h, y1: cur.y + 4 / z });
          }
        }
        cur = null;
      };
      for (const it of line.items) {
        if (/[A-Za-z']/.test(it.t)) {
          if (!cur) cur = { text: "", x1: x, y: y + line.base };
          cur.text += it.t;
          cur.x2 = x + it.w;
        } else flush();
        x += it.w;
      }
      flush();
      y += line.h;
    }
  }

  // Hover over an underlined word: suggestions appear next to the pointer
  let spellTimer = null;

  function spellHoverAt(p) {
    const hit = spellHits.find((h) => p.x >= h.x1 && p.x <= h.x2 && p.y >= h.y0 && p.y <= h.y1);
    if (hit && hit.sugg.length) {
      clearTimeout(spellTimer);
      showSpell(hit);
    } else {
      // Give the pointer time to travel from the word to the suggestions
      clearTimeout(spellTimer);
      spellTimer = setTimeout(hideSpell, 350);
    }
  }

  function showSpell(hit) {
    if (!spellEl) {
      spellEl = document.createElement("div");
      spellEl.id = "spell";
      spellEl.addEventListener("pointerdown", (e) => e.stopPropagation());
      spellEl.addEventListener("pointerenter", () => clearTimeout(spellTimer));
      spellEl.addEventListener("pointerleave", () => {
        spellTimer = setTimeout(hideSpell, 350);
      });
      spellEl.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b || !spellEl.hit) return;
        applySpell(spellEl.hit, b.dataset.s);
        hideSpell();
      });
      document.body.appendChild(spellEl);
    }
    spellEl.hit = hit;
    spellEl.innerHTML =
      '<div class="sp-title">Spelling</div>' +
      hit.sugg.map((s) => `<button data-s="${s}">${s}</button>`).join("");
    // Placed directly under the word, on the screen
    const cam = board().camera;
    spellEl.style.left = hit.x1 * cam.zoom + cam.x + "px";
    spellEl.style.top = hit.y1 * cam.zoom + cam.y + 4 + "px";
    spellEl.style.display = "flex";
  }

  function hideSpell() {
    if (spellEl) spellEl.style.display = "none";
  }

  // Replaces the chosen occurrence of the misspelled word; keeps the formatting of the text
  function applySpell(hit, sugg) {
    const s = shapesOf().find((x) => x.id === hit.id);
    if (!s) return;
    const word = hit.word[0] === hit.word[0].toUpperCase() ? sugg[0].toUpperCase() + sugg.slice(1) : sugg;
    const esc = hit.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![A-Za-z'])${esc}(?![A-Za-z'])`, "g");
    const before = snapshot();
    let n = 0;
    const text = s.text.replace(re, (m) => (n++ === hit.nth ? word : m));
    s.attrs = diffAttrs(s.text, text, s.attrs);
    s.text = text;
    if (s.type === "text" || s.type === "note") fitTextBox(s);
    commit(before);
    render();
  }

  /* ---------- Save board (.mkz), Open board, Auto-save ---------- */

  let autosaveOn = true;
  let lastAutoJson = "";

  // The whole session: every tab with its shapes, and the pictures and videos they use
  function boardsToJson() {
    return JSON.stringify({
      app: "PADA",
      version: 1,
      active,
      boards: boards.map((b) => ({ name: b.name, bg: b.bg || null, grid: b.grid || null, camera: b.camera, shapes: b.shapes })),
      images: Object.fromEntries(IMAGE_STORE),
      videos: Object.fromEntries([...VIDEO_STORE].map(([ref, v]) => [ref, { name: v.name, path: v.path || null }])),
    });
  }

  // Loads a saved session back: pictures, videos (from their files), and the tabs
  async function restoreBoards(data) {
    if (!data || data.app !== "PADA" || !Array.isArray(data.boards)) throw new Error("not a PADA board file");
    finishEditing();
    let maxId = idCounter;
    for (const [ref, src] of Object.entries(data.images || {})) {
      IMAGE_STORE.set(Number(ref), src);
      maxId = Math.max(maxId, Number(ref));
    }
    for (const [ref, v] of Object.entries(data.videos || {})) {
      if (!v.path || !window.padaDesktop) continue;
      try {
        const buf = await window.padaDesktop.readFile(v.path);
        const entry = await loadVideoEntry(new File([buf], v.name || "video"));
        entry.path = v.path;
        VIDEO_STORE.set(Number(ref), entry);
      } catch (err) {
        console.warn("PADA: video not found", v.path);
      }
    }
    boards.length = 0;
    for (const b of data.boards) {
      for (const s of b.shapes || []) maxId = Math.max(maxId, s.id || 0, s.ref || 0);
      boards.push({ name: b.name, shapes: b.shapes || [], camera: b.camera || { x: 0, y: 0, zoom: 1 }, history: [], redo: [], bg: b.bg || undefined, grid: b.grid || undefined });
    }
    idCounter = maxId;
    selected = new Set();
    gesture = null;
    drawing = null;
    polyDraft = null;
    active = Math.min(data.active || 0, boards.length - 1);
    renderTabs();
    render();
  }

  async function saveBoardFile() {
    finishEditing();
    const json = boardsToJson();
    const name = `${(boards[active] ? boards[active].name : "board").replace(/\s+/g, "_")}.mkz`;
    try {
      if (window.padaDesktop && window.padaDesktop.saveBoard) {
        if (await window.padaDesktop.saveBoard(json, name)) lastAutoJson = json;
      } else {
        download(new Blob([json], { type: "application/json" }), name);
      }
    } catch (err) {
      alert("Could not save the board: " + err.message);
    }
  }

  async function openBoardFile() {
    try {
      if (window.padaDesktop && window.padaDesktop.openBoard) {
        const text = await window.padaDesktop.openBoard();
        if (text) await restoreBoards(JSON.parse(text));
        return;
      }
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".mkz,.pada,application/json";
      input.addEventListener("change", async () => {
        const f = input.files[0];
        if (f) await restoreBoards(JSON.parse(await f.text()));
      });
      input.click();
    } catch (err) {
      alert("Could not open the board: " + err.message);
    }
  }

  // Saves the session every 30 seconds when something has changed
  function startAutosave() {
    setInterval(() => {
      if (!autosaveOn || !window.padaDesktop || !window.padaDesktop.autoSave) return;
      const json = boardsToJson();
      if (json === lastAutoJson) return;
      lastAutoJson = json;
      window.padaDesktop.autoSave(json);
    }, 30000);
  }

  // On start: if an auto-saved session exists, ask whether to restore it
  // An in-page question box, used instead of confirm(): in Electron, confirm() leaves the window
  // without keyboard focus, so typing in text and notes stopped working afterwards
  function askBox(message, yesText, noText) {
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.id = "pagebox";
      box.innerHTML =
        '<div class="pb-card"><div>' + message + "</div>" +
        '<div class="pb-row"><button data-r="no">' + noText + '</button><button data-r="yes">' + yesText + "</button></div></div>";
      document.body.appendChild(box);
      const done = (ok) => {
        box.remove();
        window.focus();
        resolve(ok);
      };
      box.addEventListener("click", (e) => {
        const r = e.target.dataset.r;
        if (r) done(r === "yes");
      });
      box.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") done(true);
        else if (e.key === "Escape") done(false);
      });
      box.querySelector('[data-r="yes"]').focus();
    });
  }

  async function offerRestore() {
    if (!window.padaDesktop || !window.padaDesktop.loadAutosave) return;
    const text = await window.padaDesktop.loadAutosave();
    if (text && (await askBox("Restore the last auto-saved session?", "Restore", "Start new"))) {
      try {
        await restoreBoards(JSON.parse(text));
        window.focus();
      } catch (err) {
        alert("Could not restore the session: " + err.message);
      }
    }
  }

  /* ---------- Tables: rows and columns, cell colour, font size, font colour and highlight ---------- */

  let tableCell = null; // { id, r, c }: the cell last clicked (its menu is shown)
  let cellEdit = null; // { id, r, c, el, before } while a cell is being typed in
  let cellMenuEl = null;

  // Asks for the rows and columns, then places a table at the centre of the view
  function openTableDialog() {
    const box = document.createElement("div");
    box.id = "pagebox";
    box.innerHTML =
      '<div class="pb-card"><div><b>Select Rows and Columns</b></div>' +
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:10px">Rows <input id="tb-r" type="number" min="1" max="30" value="3" style="width:90px" /></label>' +
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:10px">Columns <input id="tb-c" type="number" min="1" max="12" value="3" style="width:90px" /></label>' +
      '<div class="pb-row"><button data-r="cancel">Cancel</button><button data-r="ok">Create</button></div></div>';
    document.body.appendChild(box);
    const rowsIn = box.querySelector("#tb-r");
    const colsIn = box.querySelector("#tb-c");
    rowsIn.focus();
    rowsIn.select();
    const clampN = (v, max) => Math.min(max, Math.max(1, parseInt(v, 10) || 1));
    const done = (ok) => {
      const rows = clampN(rowsIn.value, 30);
      const cols = clampN(colsIn.value, 12);
      box.remove();
      if (ok) insertTable(rows, cols);
    };
    box.addEventListener("click", (e) => {
      const r = e.target.dataset.r;
      if (r === "ok") done(true);
      else if (r === "cancel") done(false);
    });
    box.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") done(true);
      else if (e.key === "Escape") done(false);
    });
  }

  // Clip art: simple line drawings (SVG), grouped by subject
  const CLIP_ART = {
    Electrical: (window.PADA_ICONS && window.PADA_ICONS.electrical) || {},
    Mechanical: (window.PADA_ICONS && window.PADA_ICONS.mechanical) || {},
    Civil: (window.PADA_ICONS && window.PADA_ICONS.civil) || {},
    Computer: (window.PADA_ICONS && window.PADA_ICONS.computer) || {},
    "Science & IT": [
      { name: "Atom", svg: '<circle cx="50" cy="50" r="7"/><ellipse cx="50" cy="50" rx="42" ry="16"/><ellipse cx="50" cy="50" rx="42" ry="16" transform="rotate(60 50 50)"/><ellipse cx="50" cy="50" rx="42" ry="16" transform="rotate(-60 50 50)"/>' },
      { name: "Globe", svg: '<circle cx="50" cy="50" r="38"/><ellipse cx="50" cy="50" rx="16" ry="38"/><path d="M12 50h76M18 30h64M18 70h64"/>' },
      { name: "Wi-Fi", svg: '<path d="M18 42a44 44 0 0 1 64 0"/><path d="M30 56a28 28 0 0 1 40 0"/><path d="M42 68a12 12 0 0 1 16 0"/><circle cx="50" cy="82" r="3"/>' },
      { name: "Cloud", svg: '<path d="M28 74h44a18 18 0 0 0 0-36 26 26 0 0 0-50 6 14 14 0 0 0 6 30z"/>' },
    ],
    Chemistry: (window.PADA_ICONS && window.PADA_ICONS.chemistry) || {},
    Physics: (window.PADA_ICONS && window.PADA_ICONS.physics) || {},
  };

  function clipArtSrc(inner) {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100" fill="none" stroke="#1d1b2e" ' +
      'stroke-width="3" stroke-linecap="round" stroke-linejoin="round">' + inner + "</svg>";
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  // Insert > Clip Art > subject > picture
  // Insert > Clip Art > subject > (folder >) picture. A subject with folders gets a sub-sub-menu for each folder.
  function clipArtMenuHtml() {
    const item = (name, path) => '<button data-act="clip" data-path="' + path + '">' + name + "</button>";
    const subjects = Object.keys(CLIP_ART)
      .map((subject) => {
        const v = CLIP_ART[subject];
        let inner;
        if (Array.isArray(v)) {
          inner = v.map((art, i) => item(art.name, subject + "|" + i)).join("");
        } else {
          inner = Object.keys(v)
            .map((group) => {
              const list = v[group];
              const items = list.length
                ? list.map((art, i) => item(art.name, subject + "|" + group + "|" + i)).join("")
                : '<button disabled>No icons yet</button>';
              return '<div class="tm-item"><div class="tm-label">' + group + ' &#9656;</div><div class="tm-sub">' + items + "</div></div>";
            })
            .join("");
        }
        return '<div class="tm-item"><div class="tm-label">' + subject + ' &#9656;</div><div class="tm-sub">' + inner + "</div></div>";
      })
      .join("");
    return '<div class="tm-item"><div class="tm-label">Clip Art &#9656;</div><div class="tm-sub">' + subjects + "</div></div>";
  }

  // Places the picture chosen in the menu (path: "subject|index" or "subject|folder|index")
  function insertClipPath(path) {
    const parts = path.split("|");
    const art = parts.length === 3 ? CLIP_ART[parts[0]][parts[1]][Number(parts[2])] : CLIP_ART[parts[0]][Number(parts[1])];
    if (!art) return;
    const c = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const size = 200;
    const before = snapshot();
    const s = {
      id: newId(),
      type: "clip",
      svg: art.svg,
      stroke: "#1d1b2e",
      x0: c.x - size / 2,
      y0: c.y - size / 2,
      x1: c.x + size / 2,
      y1: c.y + size / 2,
      transparency: 0,
      blur: 0,
    };
    shapesOf().push(s);
    selected = new Set([s.id]);
    commit(before);
    render();
  }

  function clipArtMenuHtmlOld() {
    const subjects = Object.keys(CLIP_ART)
      .map((subject, ci) =>
        `<div class="tm-item"><div class="tm-label">${subject} &#9656;</div><div class="tm-sub">` +
        CLIP_ART[subject].map((art, i) => `<button data-act="clip" data-cat="${ci}" data-i="${i}">${art.name}</button>`).join("") +
        "</div></div>"
      )
      .join("");
    return `<div class="tm-item"><div class="tm-label">Clip Art &#9656;</div><div class="tm-sub">${subjects}</div></div>`;
  }

  function insertClipArt(ci, i) {
    const subject = Object.keys(CLIP_ART)[ci];
    const art = CLIP_ART[subject][i];
    if (!art) return;
    const c = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const size = 200;
    const before = snapshot();
    const s = {
      id: newId(),
      type: "clip",
      svg: art.svg,
      stroke: "#1d1b2e",
      x0: c.x - size / 2,
      y0: c.y - size / 2,
      x1: c.x + size / 2,
      y1: c.y + size / 2,
      transparency: 0,
      blur: 0,
    };
    shapesOf().push(s);
    selected = new Set([s.id]);
    commit(before);
    render();
  }

  function insertTable(rows, cols) {
    const c = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
    const w = cols * 120;
    const h = rows * 40;
    const before = snapshot();
    const s = {
      id: newId(),
      type: "table",
      name: `Table-${String(shapesOf().filter((x) => x.type === "table").length + 1).padStart(2, "0")}`,
      rows,
      cols,
      x0: c.x - w / 2,
      y0: c.y - h / 2,
      x1: c.x + w / 2,
      y1: c.y + h / 2,
      rowH: Array.from({ length: rows }, () => 40),
      colW: Array.from({ length: cols }, () => 120),
      cells: Array.from({ length: rows * cols }, () => ({ t: "", bg: null, color: null, size: null, hl: null, family: null })),
      transparency: 0,
      blur: 0,
    };
    shapesOf().push(s);
    selected = new Set([s.id]);
    tableCell = null;
    commit(before);
    render();
  }

  // Row heights are kept as they were made; they are scaled to the table's current height
  function rowHeights(s) {
    const b = bounds(s);
    const raw = s.rowH || Array.from({ length: s.rows }, () => (b.y2 - b.y1) / s.rows);
    const sum = raw.reduce((t, h) => t + h, 0) || 1;
    const k = (b.y2 - b.y1) / sum;
    return raw.map((h) => h * k);
  }

  function colWidths(s) {
    const b = bounds(s);
    const raw = s.colW || Array.from({ length: s.cols }, () => (b.x2 - b.x1) / s.cols);
    const sum = raw.reduce((t, w) => t + w, 0) || 1;
    const k = (b.x2 - b.x1) / sum;
    return raw.map((w) => w * k);
  }

  function cellRect(s, r, c) {
    const b = bounds(s);
    const hs = rowHeights(s);
    const ws = colWidths(s);
    let y = b.y1;
    for (let i = 0; i < r; i++) y += hs[i];
    let x = b.x1;
    for (let i = 0; i < c; i++) x += ws[i];
    return { x, y, w: ws[c], h: hs[r] };
  }

  function cellAt(s, p) {
    const b = bounds(s);
    if (p.x < b.x1 || p.x > b.x2 || p.y < b.y1 || p.y > b.y2) return null;
    const ws = colWidths(s);
    let c = 0;
    let x = b.x1;
    while (c < s.cols - 1 && p.x >= x + ws[c]) {
      x += ws[c];
      c++;
    }
    const hs = rowHeights(s);
    let y = b.y1;
    let r = 0;
    while (r < s.rows - 1 && p.y >= y + hs[r]) {
      y += hs[r];
      r++;
    }
    return { r, c };
  }

  // A cell's text needs room: its row grows downward (every cell in that row follows)
  const TABLE_ROW_MIN = 36;

  function neededRowHeight(s, r) {
    const ws = colWidths(s);
    let need = TABLE_ROW_MIN;
    for (let c = 0; c < s.cols; c++) {
      const cell = s.cells[r * s.cols + c] || {};
      const obj = { text: cell.t || "", attrs: [], fontSize: cell.size || 14, family: cell.family || "sans" };
      const lay = layoutRich(obj, ws[c] - 10);
      need = Math.max(need, lay.height + 14);
    }
    return need;
  }

  // Sets the row's height to what its text needs; the table's bottom edge moves with it
  function growRow(s, r) {
    const b = bounds(s);
    const sumRaw = (s.rowH || []).reduce((t, h) => t + h, 0);
    if (!s.rowH) s.rowH = Array.from({ length: s.rows }, () => (b.y2 - b.y1) / s.rows);
    const scale = sumRaw ? (b.y2 - b.y1) / sumRaw : 1;
    s.rowH[r] = neededRowHeight(s, r);
    const newRaw = s.rowH.reduce((t, h) => t + h, 0);
    s.y1 = s.y0 + newRaw * scale;
  }

  function drawTable(s) {
    const b = bounds(s);
    const z = board().camera.zoom;
    ctx.save();
    for (let r = 0; r < s.rows; r++) {
      for (let c = 0; c < s.cols; c++) {
        const cell = s.cells[r * s.cols + c] || {};
        const cr = cellRect(s, r, c);
        if (cell.bg) {
          ctx.fillStyle = cell.bg;
          ctx.fillRect(cr.x, cr.y, cr.w, cr.h);
        }
        const typing = cellEdit && cellEdit.id === s.id && cellEdit.r === r && cellEdit.c === c;
        if (cell.t || typing) drawCellText(cell, cr, typing);
      }
    }
    ctx.strokeStyle = "#1d1b2e";
    ctx.lineWidth = 1.2 / z;
    ctx.beginPath();
    const wsDraw = colWidths(s);
    let xx = b.x1;
    for (let c = 0; c <= s.cols; c++) {
      ctx.moveTo(xx, b.y1);
      ctx.lineTo(xx, b.y2);
      if (c < s.cols) xx += wsDraw[c];
    }
    let yy = b.y1;
    const hs = rowHeights(s);
    for (let r = 0; r <= s.rows; r++) {
      ctx.moveTo(b.x1, yy);
      ctx.lineTo(b.x2, yy);
      if (r < s.rows) yy += hs[r];
    }
    ctx.stroke();
    ctx.fillStyle = "#4a4763";
    ctx.font = '13px "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = "alphabetic";
    ctx.fillText(s.name || "Table", b.x1, b.y1 - 6 / z);
    if (tableCell && tableCell.id === s.id) {
      const cr = cellRect(s, tableCell.r, tableCell.c);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 2 / z;
      ctx.strokeRect(cr.x, cr.y, cr.w, cr.h);
    }
    ctx.restore();
  }

  function drawCellText(cell, cr, typing) {
    const pad = 5;
    const obj = { text: cell.t, attrs: [], fontSize: cell.size || 14, family: cell.family || "sans" };
    const lay = layoutRich(obj, cr.w - 2 * pad);
    let yy = cr.y + Math.max(pad, (cr.h - lay.height) / 2);
    let lastW = 0;
    let lastY = yy;
    let lastH = (cell.size || 14) * 1.35;
    for (const line of lay.lines) {
      const lw = line.items.reduce((t, it) => t + it.w, 0);
      if (cell.hl) {
        ctx.fillStyle = cell.hl;
        ctx.fillRect(cr.x + pad, yy, lw, line.h);
      }
      drawLineRuns(line.items, cr.x + pad, yy + line.base, cell.color || "#1d1b2e", familyOf(obj));
      lastW = lw;
      lastY = yy;
      lastH = line.h;
      yy += line.h;
    }
    if (typing && Math.floor(Date.now() / 500) % 2 === 0) {
      const z = board().camera.zoom;
      ctx.fillStyle = "#1d1b2e";
      ctx.fillRect(cr.x + pad + lastW, lastY + 2 / z, 1.5 / z, Math.max(2 / z, lastH - 4 / z));
    }
  }

  // Typing in a cell: the keys go straight to the cell (no text box), with a blinking caret
  let cellBlink = null;

  function beginCellEdit(s, r, c) {
    finishCellEdit();
    cellEdit = { id: s.id, r, c, before: snapshot() };
    tableCell = { id: s.id, r, c };
    cellBlink = setInterval(render, 500);
    render();
  }

  function cellEditKey(e) {
    const t = shapesOf().find((x) => x.id === cellEdit.id);
    if (!t) return finishCellEdit();
    const cell = t.cells[cellEdit.r * t.cols + cellEdit.c];
    if (e.key === "Escape" || e.key === "Tab") {
      finishCellEdit();
      return;
    } else if (e.key === "Backspace") {
      cell.t = cell.t.slice(0, -1);
    } else if (e.key === "Enter") {
      cell.t += "\n";
    } else if (e.key.length === 1) {
      cell.t += e.key;
    } else {
      return; // arrows and other keys do nothing while typing
    }
    growRow(t, cellEdit.r);
    render();
  }

  function finishCellEdit() {
    if (!cellEdit) return;
    const ce = cellEdit;
    cellEdit = null;
    clearInterval(cellBlink);
    cellBlink = null;
    commit(ce.before);
    render();
  }

  // The small menu next to the clicked cell: font, font size, cell colour, font colour, highlight
  function openCellMenu() {
    if (!tableCell) return hideCellMenu();
    const s = shapesOf().find((x) => x.id === tableCell.id);
    if (!s) return hideCellMenu();
    const cell = s.cells[tableCell.r * s.cols + tableCell.c];
    if (!cellMenuEl) {
      cellMenuEl = document.createElement("div");
      cellMenuEl.id = "cellmenu";
      cellMenuEl.addEventListener("pointerdown", (e) => e.stopPropagation());
      cellMenuEl.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        const v = (k) => (b.dataset[k] === "none" ? null : b.dataset[k]);
        if (b.dataset.cc !== undefined) setCellProp("bg", v("cc"));
        else if (b.dataset.cf !== undefined) setCellProp("color", v("cf"));
        else if (b.dataset.ch !== undefined) setCellProp("hl", v("ch"));
      });
      cellMenuEl.addEventListener("change", (e) => {
        if (e.target.dataset.cs !== undefined) setCellProp("size", Number(e.target.value));
        else if (e.target.dataset.cfam !== undefined) setCellProp("family", e.target.value);
      });
      document.body.appendChild(cellMenuEl);
    }
    const sw = (list, attr, cur) =>
      list
        .map((c) => `<button class="csw${c === cur ? " on" : ""}" data-${attr}="${c || "none"}" ${c ? `style="background:${c}"` : ""}></button>`)
        .join("");
    cellMenuEl.innerHTML =
      `<div class="cm-row"><span>Font</span><select data-cfam>${Object.entries(FAMILIES)
        .map(([k, f]) => `<option value="${k}"${k === (cell.family || "sans") ? " selected" : ""}>${f.label}</option>`)
        .join("")}</select></div>` +
      `<div class="cm-row"><span>Font size</span><select data-cs>${FONT_SIZES.map(
        (n) => `<option value="${n}"${n === (cell.size || 14) ? " selected" : ""}>${n}</option>`
      ).join("")}</select></div>` +
      `<div class="cm-row"><span>Cell colour</span><div class="cm-bar">${sw([null, ...FILLS.slice(1)], "cc", cell.bg)}</div></div>` +
      `<div class="cm-row"><span>Font colour</span><div class="cm-bar">${sw(PALETTE, "cf", cell.color)}</div></div>` +
      `<div class="cm-row"><span>Highlight</span><div class="cm-bar">${sw([null, ...FILLS.slice(1)], "ch", cell.hl)}</div></div>`;
    const cam = board().camera;
    const cr = cellRect(s, tableCell.r, tableCell.c);
    const x = (cr.x + cr.w) * cam.zoom + cam.x + 10;
    const y = cr.y * cam.zoom + cam.y;
    cellMenuEl.style.display = "flex";
    cellMenuEl.style.left = Math.min(window.innerWidth - 250, Math.max(8, x)) + "px";
    cellMenuEl.style.top = Math.min(window.innerHeight - 260, Math.max(60, y)) + "px";
  }

  function hideCellMenu() {
    if (cellMenuEl) cellMenuEl.style.display = "none";
  }

  function setCellProp(prop, val) {
    if (!tableCell) return;
    const s = shapesOf().find((x) => x.id === tableCell.id);
    if (!s) return;
    const before = snapshot();
    s.cells[tableCell.r * s.cols + tableCell.c][prop] = val;
    if (prop === "size" || prop === "family") growRow(s, tableCell.r);
    commit(before);
    render();
    openCellMenu();
  }

  // The inner column border under the pointer (a table's columns can be widened or narrowed)
  function tableBorderAt(p) {
    const z = board().camera.zoom;
    const hit = topmostAt(p);
    if (!hit || hit.type !== "table") return null;
    const b = bounds(hit);
    if (p.y < b.y1 || p.y > b.y2) return null;
    const ws = colWidths(hit);
    let x = b.x1;
    for (let i = 0; i < hit.cols - 1; i++) {
      x += ws[i];
      if (Math.abs(p.x - x) <= 5 / z) return { s: hit, idx: i + 1, widths: ws };
    }
    return null;
  }

  // The name label above a table (right-click it to rename)
  function tableLabelAt(p) {
    const z = board().camera.zoom;
    const arr = shapesOf();
    for (let i = arr.length - 1; i >= 0; i--) {
      const s = arr[i];
      if (s.type !== "table") continue;
      const b = bounds(s);
      if (p.x >= b.x1 && p.x <= b.x2 && p.y <= b.y1 && p.y >= b.y1 - 24 / z) return s;
    }
    return null;
  }

  function renameTable(s) {
    const cam = board().camera;
    const z = cam.zoom;
    const b = bounds(s);
    const el = document.createElement("input");
    el.className = "tab-rename";
    el.value = s.name || "Table";
    el.maxLength = 24;
    el.style.position = "fixed";
    el.style.zIndex = "27";
    el.style.width = "150px";
    el.style.left = b.x1 * z + cam.x + "px";
    el.style.top = b.y1 * z + cam.y - 32 + "px";
    document.body.appendChild(el);
    el.focus();
    el.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const v = el.value.trim();
      if (save && v) {
        const before = snapshot();
        s.name = v.slice(0, 24);
        commit(before);
      }
      el.remove();
      render();
    };
    el.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    el.addEventListener("blur", () => finish(true));
  }

  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (tool !== "select") return;
    const p = eventToWorld(e);
    const label = tableLabelAt(p);
    if (label) {
      renameTable(label);
      return;
    }
    const hit = topmostAt(p);
    if (!hit || hit.type !== "table") {
      tableCell = null;
      hideCellMenu();
      return;
    }
    const cc = cellAt(hit, p);
    if (!cc) return;
    selected = new Set([hit.id]);
    tableCell = { id: hit.id, r: cc.r, c: cc.c };
    openCellMenu();
    render();
  });

  /* ---------- Magnifier: an enlarged view of a selected area, in its own window ---------- */

  let magEl = null;
  let magCanvas = null;
  let magRect = null; // the selected area of the board (world units)
  let magM = 1.5; // enlargement: 1.5 times at least
  let magDrag = null;
  let magGrow = null;

  // Window size on the screen: the area as it is seen now, times the enlargement (never wider than the screen)
  // The selected shapes, enlarged in the magnifier window
  function magnifySelection() {
    const sel = shapesOf().filter((s) => selected.has(s.id));
    if (!sel.length) return false;
    let b = null;
    for (const s of sel) {
      const bb = bounds(s);
      if (!b) b = { ...bb };
      else {
        b.x1 = Math.min(b.x1, bb.x1);
        b.y1 = Math.min(b.y1, bb.y1);
        b.x2 = Math.max(b.x2, bb.x2);
        b.y2 = Math.max(b.y2, bb.y2);
      }
    }
    const pad = 12;
    openMagnifier({ x1: b.x1 - pad, y1: b.y1 - pad, x2: b.x2 + pad, y2: b.y2 + pad });
    return true;
  }

  function magSize() {
    const z = board().camera.zoom;
    const rw = (magRect.x2 - magRect.x1) * z;
    const rh = (magRect.y2 - magRect.y1) * z;
    let w = rw * magM;
    let h = rh * magM;
    const maxW = window.innerWidth - 16;
    if (w > maxW) {
      w = maxW;
      h = (w * rh) / rw;
    }
    return { w, h, rw, rh };
  }

  function placeMagnifier() {
    if (!magEl) return;
    const { w, h } = magSize();
    magCanvas.style.width = w + "px";
    magCanvas.style.height = h + "px";
    magEl.querySelector(".mg-name").textContent = `Magnifier ${magM.toFixed(1)}x`;
    if (!magEl.dataset.placed) {
      magEl.style.left = Math.max(8, window.innerWidth - w - 40) + "px";
      magEl.style.top = "84px";
      magEl.dataset.placed = "1";
    }
    magEl.style.left = Math.min(window.innerWidth - w - 8, Math.max(0, parseFloat(magEl.style.left) || 0)) + "px";
  }

  function openMagnifier(r) {
    magRect = r;
    magM = 1.5;
    if (!magEl) buildMagnifier();
    placeMagnifier();
    renderMagnifier();
  }

  // Removes the magnifier window: the canvas is back to normal
  function closeMagnifier() {
    if (magEl) magEl.remove();
    magEl = null;
    magCanvas = null;
    magRect = null;
  }

  function buildMagnifier() {
    magEl = document.createElement("div");
    magEl.id = "magnifier";
    magEl.innerHTML =
      '<div class="mg-head"><button class="mg-x" title="Close" aria-label="Close">×</button>' +
      '<span class="mg-name"></span>' +
      '<div class="mg-zoom"><button data-m="-1" title="Smaller" aria-label="Smaller">−</button>' +
      '<button data-m="1" title="Larger" aria-label="Larger">+</button></div></div>' +
      '<div class="mg-body"><canvas></canvas></div><div class="mg-grip" title="Drag to resize"></div>';
    document.body.appendChild(magEl);
    magCanvas = magEl.querySelector("canvas");

    magEl.querySelector(".mg-x").addEventListener("click", () => closeMagnifier());
    magEl.querySelector(".mg-zoom").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      magM = Math.max(1.5, magM + 0.5 * Number(b.dataset.m));
      placeMagnifier();
      renderMagnifier();
    });

    const head = magEl.querySelector(".mg-head");
    head.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      head.setPointerCapture(e.pointerId);
      magDrag = { dx: e.clientX - magEl.offsetLeft, dy: e.clientY - magEl.offsetTop };
    });
    head.addEventListener("pointermove", (e) => {
      if (!magDrag) return;
      const { w, h } = magSize();
      magEl.style.left = Math.min(window.innerWidth - w - 8, Math.max(0, e.clientX - magDrag.dx)) + "px";
      magEl.style.top = Math.min(window.innerHeight - h - 40, Math.max(0, e.clientY - magDrag.dy)) + "px";
    });
    head.addEventListener("pointerup", () => {
      magDrag = null;
    });

    // Corner handle: resize keeping the proportions; never smaller than 1.5 times, never wider than the screen
    const grip = magEl.querySelector(".mg-grip");
    grip.addEventListener("pointerdown", (e) => {
      grip.setPointerCapture(e.pointerId);
      magGrow = { x: e.clientX, w: magCanvas.clientWidth };
    });
    grip.addEventListener("pointermove", (e) => {
      if (!magGrow) return;
      const { rw } = magSize();
      const minW = rw * 1.5;
      const maxW = window.innerWidth - 16;
      const w = Math.min(maxW, Math.max(minW, magGrow.w + (e.clientX - magGrow.x)));
      magM = w / rw;
      placeMagnifier();
      renderMagnifier();
    });
    grip.addEventListener("pointerup", () => {
      magGrow = null;
    });
  }

  // Draws the selected area, enlarged, into the magnifier window
  function renderMagnifier() {
    if (!magEl || !magRect) return;
    const { w, h } = magSize();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (magCanvas.width !== W) magCanvas.width = W;
    if (magCanvas.height !== H) magCanvas.height = H;
    const mctx = magCanvas.getContext("2d");
    const prev = ctx;
    ctx = mctx;
    try {
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.fillStyle = "#ffffff";
      mctx.fillRect(0, 0, W, H);
      const sx = W / (magRect.x2 - magRect.x1);
      const sy = H / (magRect.y2 - magRect.y1);
      mctx.setTransform(sx, 0, 0, sy, -magRect.x1 * sx, -magRect.y1 * sy);
      mctx.strokeStyle = "#1d1b2e";
      mctx.lineWidth = 2;
      mctx.lineCap = "round";
      mctx.lineJoin = "round";
      for (const s of shapesOf()) drawWithStyle(s);
    } finally {
      ctx = prev;
    }
  }

  /* ---------- Fonts from src/fonts ---------- */

  // Rebuilds the font dropdown in the style panel from FAMILIES
  function populateFamilySelect() {
    const sel = styleEl && styleEl.querySelector('select[data-kind="family"]');
    if (!sel) return;
    sel.innerHTML = Object.entries(FAMILIES)
      .map(([k, f]) => `<option value="${k}">${f.label}</option>`)
      .join("");
  }

  // fonts.js (written from the src/fonts folder) lists the extra fonts; each one is loaded and offered
  function loadFontList() {
    loadScript("src/fonts/fonts.js", () => window.PADA_FONTS)
      .then(() => {
        for (const f of window.PADA_FONTS || []) {
          const family = "PADA " + f.label;
          FAMILIES["font-" + f.key] = { label: f.label, css: `"${family}", system-ui, sans-serif` };
          const face = new FontFace(family, `url("src/fonts/${f.file}")`);
          face
            .load()
            .then((loaded) => {
              document.fonts.add(loaded);
              render();
            })
            .catch(() => {});
        }
        populateFamilySelect();
      })
      .catch(() => {});
  }

  // The Tab menu's Open File items: pick a file and place it on this board
  function openFilePicker(kind) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = FILE_ACCEPT[kind] || "";
    input.addEventListener("change", () => {
      const file = input.files[0];
      if (file) openIntoBoard(file, kind);
    });
    input.click();
  }

  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Minimal single-page PDF that holds the board image as a JPEG
  function buildPdf(jpegBytes, w, h) {
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [];
    let len = 0;
    const push = (x) => {
      const b = typeof x === "string" ? enc.encode(x) : x;
      parts.push(b);
      len += b.length;
    };
    const obj = (n, body) => {
      offsets[n] = len;
      push(`${n} 0 obj\n${body}\nendobj\n`);
    };

    push("%PDF-1.4\n");
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
    obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
    offsets[4] = len;
    push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
    push(jpegBytes);
    push("\nendstream\nendobj\n");
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);

    const xref = len;
    let table = "xref\n0 6\n0000000000 65535 f \n";
    for (let i = 1; i <= 5; i++) table += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
    push(table + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: "application/pdf" });
  }

  // Saves what is currently on the canvas (the visible part of the board) as an image or a PDF
  function saveBoardAs(kind) {
    finishEditing();
    const prev = selected;
    selected = new Set();
    render();
    // Take the snapshot while the selection outline is hidden
    const base = board().name.replace(/\s+/g, "_");
    const png = kind === "image" ? new Promise((res) => canvas.toBlob(res, "image/png")) : null;
    let jpeg = null;
    if (kind === "pdf") {
      // JPEG has no transparency, so draw the board onto white first
      const flat = document.createElement("canvas");
      flat.width = canvas.width;
      flat.height = canvas.height;
      const fctx = flat.getContext("2d");
      fctx.fillStyle = "#ffffff";
      fctx.fillRect(0, 0, flat.width, flat.height);
      fctx.drawImage(canvas, 0, 0);
      jpeg = flat.toDataURL("image/jpeg", 0.92);
    }
    selected = prev;
    render();

    if (kind === "image") {
      png.then((blob) => download(blob, `${base}.png`));
      return;
    }
    const bin = atob(jpeg.split(",")[1]);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    download(buildPdf(bytes, canvas.width, canvas.height), `${base}.pdf`);
  }

  // Clicking anywhere outside the menu closes it
  document.addEventListener("pointerdown", (e) => {
    if (tabMenuEl && !tabMenuEl.contains(e.target)) closeTabMenu();
  });

  // Renames a tab in place. (window.prompt is not available in the desktop app.)
  function renameBoard(index) {
    const wrapEl = tabsEl.querySelectorAll(".tab-wrap")[index];
    const btn = wrapEl && wrapEl.querySelector(".tab");
    if (!btn) return;
    const input = document.createElement("input");
    input.className = "tab-rename";
    input.value = boards[index].name;
    input.maxLength = 20;
    btn.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      if (save && input.value.trim()) boards[index].name = input.value.trim().slice(0, 20);
      renderTabs();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  }

  // Tab bg: colours the tab and the board behind it; "transparent" lets the desktop show through
  function setBoardGrid(index, grid) {
    boards[index].grid = grid;
    render();
  }

  function setBoardBg(index, bg) {
    boards[index].bg = bg;
    if (index !== active) switchBoard(index);
    renderTabs();
    render();
  }

  // Copies a board's shapes with new ids, keeping connections between the copies
  function duplicateBoard(index) {
    finishEditing();
    const src = boards[index];
    const idMap = new Map(src.shapes.map((s) => [s.id, newId()]));
    const shapes = src.shapes.map((s) => {
      const c = JSON.parse(JSON.stringify(s));
      c.id = idMap.get(s.id);
      if (c.bindStart && idMap.has(c.bindStart)) c.bindStart = idMap.get(c.bindStart);
      else {
        delete c.bindStart;
        delete c.bindStartSide;
      }
      if (c.bindEnd && idMap.has(c.bindEnd)) c.bindEnd = idMap.get(c.bindEnd);
      else {
        delete c.bindEnd;
        delete c.bindEndSide;
      }
      return c;
    });
    boards.splice(index + 1, 0, {
      name: nextTabName(),
      shapes,
      camera: { ...src.camera },
      history: [],
    });
    switchBoard(index + 1);
  }

  function renderTabs() {
    tabsEl.querySelectorAll(":scope > .tab-wrap, :scope > .tab-add").forEach((n) => n.remove());
    boards.forEach((b, i) => {
      const wrap = document.createElement("div");
      wrap.className = "tab-wrap" + (i === active ? " active" : "");
      if (b.bg) {
        wrap.style.setProperty("--tab-bg", b.bg === "transparent" ? "rgba(255, 255, 255, 0.3)" : b.bg);
        wrap.style.setProperty("--tab-fg", b.bg === "#000000" ? "#ffffff" : "#000000");
      }

      const btn = document.createElement("button");
      btn.className = "tab";
      btn.textContent = b.name;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(i === active));
      btn.addEventListener("click", () => switchBoard(i));

      const x = document.createElement("button");
      x.className = "tab-x";
      x.title = "Close tab";
      x.setAttribute("aria-label", `Close ${b.name}`);
      x.textContent = "×";
      x.style.display = boards.length > 1 ? "" : "none";
      x.addEventListener("click", (e) => {
        e.stopPropagation();
        removeBoard(i);
      });

      wrap.append(btn, x);
      tabsEl.appendChild(wrap);
    });
    const add = document.createElement("button");
    add.className = "tab-add";
    add.title = "New board";
    add.setAttribute("aria-label", "New board");
    add.textContent = "+";
    add.addEventListener("click", addBoard);
    tabsEl.appendChild(add);
  }

  renderToolbar();
  renderTabs();
  setTool("select");
  buildStylePanel();
  buildRibbon();
  buildVideoUI();
  buildDeckUI();
  resize();
  loadFontList();
  startAutosave();
  setTimeout(offerRestore, 400);

  // Canvas text is drawn once the font is ready, so redraw after it loads
  if (document.fonts) {
    Promise.all([document.fonts.load(`${TEXT_SIZE}px Virgil`), document.fonts.load(`${TEXT_SIZE}px "PADA Mono"`)])
      .then(render)
      .catch(() => {});
  }
})();
