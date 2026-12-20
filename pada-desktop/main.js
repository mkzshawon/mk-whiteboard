// PADA desktop overlay: a transparent, frameless, always-on-top window that shows the PADA whiteboard.
// This folder lives inside the pada repository, so the whiteboard is one folder up: ../index.html
const { app, BrowserWindow, globalShortcut, screen, ipcMain, dialog, shell, session, desktopCapturer } = require("electron");
const path = require("path");
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const AdmZip = require("adm-zip");
const { pathToFileURL } = require("url");

// ffmpeg bundled with the app (inside the installer, it is unpacked from app.asar)
const ffmpegPath = require("ffmpeg-static").replace("app.asar", "app.asar.unpacked");

let win = null;
let passThrough = false; // when true, mouse clicks go through the overlay to the apps underneath
let fullOverlay = true; // true: covers the whole screen; false: a smaller, movable window

// File types offered by the Tab menu's "Open File" sub-menu
const FILE_FILTERS = {
  pdf: [{ name: "PDF", extensions: ["pdf"] }],
  image: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "bmp", "webp"] }],
  word: [{ name: "Word", extensions: ["doc", "docx"] }],
};

function setPassThrough(on) {
  passThrough = on;
  if (win) win.setIgnoreMouseEvents(on, { forward: true });
}

function createWindow() {
  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;

  win = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: true,
    alwaysOnTop: true,
    backgroundColor: "#00000000",
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  // Stay above other windows, including full-screen apps such as Zoom
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.loadFile(path.join(__dirname, "www", "index.html"));
  win.on("closed", () => {
    win = null;
  });
}

// The page asks for a file: show the native dialog, then open the chosen file in its default program
ipcMain.handle("pada:open-file", async (_event, kind) => {
  const result = await dialog.showOpenDialog(win, {
    properties: ["openFile"],
    filters: FILE_FILTERS[kind] || [{ name: "All files", extensions: ["*"] }],
  });
  if (!result.canceled && result.filePaths.length) {
    await shell.openPath(result.filePaths[0]);
  }
});

// Converts a video the browser cannot play (e.g. MKV with unsupported codecs) to H.264/AAC MP4
ipcMain.handle("pada:transcode", (_event, srcPath) => {
  return new Promise((resolve, reject) => {
    const out = path.join(app.getPath("temp"), `pada-${Date.now()}.mp4`);
    const args = [
      "-y",
      "-i", srcPath,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "160k",
      "-movflags", "+faststart",
      out,
    ];
    const proc = spawn(ffmpegPath, args);
    let log = "";
    proc.stderr.on("data", (d) => (log += d));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve(pathToFileURL(out).href);
      else reject(new Error(`ffmpeg stopped (code ${code}): ${log.slice(-300)}`));
    });
  });
});


// LibreOffice location: the saved path first, then the usual places.
// If it is not found, the user is asked to point to soffice.exe, and that choice is remembered.
const settingsFile = () => path.join(app.getPath("userData"), "pada-settings.json");

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf-8"));
  } catch {
    return {};
  }
}

function writeSettings(obj) {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(obj, null, 2));
}

function findSoffice() {
  const candidates = [
    readSettings().sofficePath,
    path.join(__dirname, "libreoffice", "program", "soffice.exe"),
    path.join(process.resourcesPath || __dirname, "libreoffice", "program", "soffice.exe"),
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function askSoffice() {
  const result = await dialog.showOpenDialog(win, {
    title: "Choose soffice.exe (usually in ...\\LibreOffice\\program\\soffice.exe)",
    properties: ["openFile"],
    filters: [{ name: "soffice", extensions: ["exe"] }],
  });
  if (result.canceled || !result.filePaths.length) return null;
  writeSettings({ ...readSettings(), sofficePath: result.filePaths[0] });
  return result.filePaths[0];
}


// Reads each slide's transition from the .pptx file (Fade, Push with direction, or none), in slide order
function readPptxTransitions(srcPath) {
  const zip = new AdmZip(srcPath);
  const text = (name) => {
    const e = zip.getEntry(name);
    return e ? e.getData().toString("utf8") : "";
  };
  const pres = text("ppt/presentation.xml");
  const rels = text("ppt/_rels/presentation.xml.rels");
  const slideIds = [...pres.matchAll(/<p:sldId [^>]*r:id="([^"]+)"/g)].map((m) => m[1]);
  const target = (rid) => {
    const m =
      rels.match(new RegExp(`<Relationship[^>]*Id="${rid}"[^>]*Target="([^"]+)"`)) ||
      rels.match(new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${rid}"`));
    return m ? "ppt/" + m[1] : null;
  };
  return slideIds.map((rid) => {
    const file = target(rid);
    const xml = file ? text(file) : "";
    const t = xml.match(/<p:transition[\s\S]*?(?:<\/p:transition>|\/>)/);
    if (!t) return { kind: "none" };
    const body = t[0];
    if (/<p:fade/.test(body)) return { kind: "fade" };
    const push = body.match(/<p:push[^>]*dir="([lrud])"/);
    if (push) return { kind: "push", dir: push[1] };
    if (/<p:push/.test(body)) return { kind: "push", dir: "l" };
    return { kind: "fade" }; // other transitions are shown as Fade
  });
}


// ---- Animated objects of each slide, read from the .pptx XML ----
function attrsOf(s) {
  const o = {};
  for (const m of s.matchAll(/([\w:]+)="([^"]*)"/g)) o[m[1]] = m[2];
  return o;
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// Each click (step) lists the animated objects that start with it, in order
function parseSteps(xml) {
  const tm = xml.match(/<p:timing>[\s\S]*<\/p:timing>/);
  if (!tm) return [];
  const t = tm[0];
  const starts = [...t.matchAll(/<p:cTn ([^>]*presetClass="[^"]*"[^>]*)>/g)];
  const steps = [];
  let cur = null;
  starts.forEach((m, i) => {
    const a = attrsOf(m[1]);
    const seg = t.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : t.length);
    const spid = (seg.match(/<p:spTgt spid="(\d+)"/) || [])[1];
    if (!spid) return;
    const dur = +((seg.match(/<p:(?:animEffect|animMotion)[^>]*>[\s\S]*?<p:cTn dur="(\d+)"/) || [])[1] || 500);
    const motion = (seg.match(/<p:animMotion[^>]*\bpath="([^"]+)"/) || [])[1] || null;
    const eff = { spid, cls: a.presetClass, id: a.presetID, sub: +(a.presetSubtype || 0), dur, path: motion };
    if (!cur || a.nodeType === "clickEffect") {
      cur = [];
      steps.push(cur);
    }
    cur.push(eff);
  });
  return steps;
}

// Default text sizes of the master (titles, body text and other text boxes), in points x 100
function readStyleSizes(zip) {
  const e = zip.getEntry("ppt/slideMasters/slideMaster1.xml");
  const xml = e ? e.getData().toString("utf8") : "";
  const size = (tag, fallback) => {
    const m = xml.match(new RegExp(`<p:${tag}>[\\s\\S]*?<a:lvl1pPr[^>]*>[\\s\\S]*?<a:defRPr[^>]*\\bsz="(\\d+)"`));
    return m ? +m[1] : fallback;
  };
  return { title: size("titleStyle", 4400), body: size("bodyStyle", 2800), other: size("otherStyle", 1800) };
}

// Parses one shape or picture element into positions (EMU), geometry, fill, line and text
function parseItem(block, layoutBoxes, styles) {
  const idm = block.match(/<p:cNvPr[^>]*\bid="(\d+)"/);
  if (!idm) return null;
  const item = { id: idm[1], kind: block.startsWith("<p:pic") ? "pic" : "shape" };
  const xf = block.match(/<a:xfrm[^>]*>\s*<a:off x="(-?\d+)" y="(-?\d+)"\s*\/>\s*<a:ext cx="(\d+)" cy="(\d+)"/);
  let box = xf ? xf.slice(1).map(Number) : null;
  if (!box) {
    const ph = block.match(/<p:ph([^>]*)\/?>/);
    if (!ph) return null;
    const pa = attrsOf(ph[1]);
    box = layoutBoxes[pa.idx] || layoutBoxes[pa.type || "body"] || null;
    if (!box) return null;
  }
  [item.x, item.y, item.w, item.h] = box;
  const spPr = (block.match(/<p:spPr[\s\S]*?<\/p:spPr>/) || [""])[0];
  item.prst = (spPr.match(/<a:prstGeom prst="(\w+)"/) || [])[1] || "rect";
  const noLine = spPr.replace(/<a:ln[\s\S]*?<\/a:ln>/, "");
  const fill = noLine.match(/<a:solidFill>\s*<a:srgbClr val="(\w{6})"/);
  item.fill = fill ? "#" + fill[1] : null;
  const ln = spPr.match(/<a:ln[^>]*w="(\d+)"[\s\S]*?<a:srgbClr val="(\w{6})"/);
  item.line = ln ? { w: +ln[1], color: "#" + ln[2] } : null;
  if (item.kind === "pic") {
    const emb = block.match(/r:embed="([^"]+)"/);
    item.rid = emb ? emb[1] : null;
  } else {
    const tb = block.match(/<p:txBody>[\s\S]*?<\/p:txBody>/);
    const ph = block.match(/<p:ph([^>]*)\/?>/);
    const pt = ph ? attrsOf(ph[1]).type : null;
    const defSz = !ph ? styles.other : pt === "title" || pt === "ctrTitle" ? styles.title : styles.body;
    item.anchor = tb ? (tb[0].match(/<a:bodyPr[^>]*\banchor="(\w+)"/) || [])[1] || "t" : "t";
    item.paras = tb ? parseParas(tb[0], defSz) : [];
  }
  return item;
}

function parseParas(tb, defSz) {
  const paras = [];
  for (const pm of tb.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)) {
    const p = pm[0];
    const algn = (p.match(/<a:pPr[^>]*algn="(\w+)"/) || [])[1] || "l";
    const runs = [];
    for (const rm of p.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)) {
      const r = rm[1];
      const rPr = attrsOf((r.match(/<a:rPr([^>]*)>/) || ["", ""])[1]);
      const color = (r.match(/<a:srgbClr val="(\w{6})"/) || [])[1];
      const latin = (r.match(/<a:latin typeface="([^"]+)"/) || [])[1];
      runs.push({
        t: decodeXml((r.match(/<a:t>([\s\S]*?)<\/a:t>/) || [])[1] || ""),
        sz: (rPr.sz ? +rPr.sz : defSz) / 100,
        color: color ? "#" + color : null,
        b: rPr.b === "1",
        i: rPr.i === "1",
        font: latin && !latin.startsWith("+") ? latin : null,
      });
    }
    paras.push({ algn: algn === "just" ? "l" : algn, runs });
  }
  return paras;
}

// For every slide: its animation steps and the animated objects (their text, shapes and pictures)
function readAnimatedScenes(zip, slideFiles, W, H) {
  const text = (name) => {
    const e = zip.getEntry(name);
    return e ? e.getData().toString("utf8") : "";
  };
  const styles = readStyleSizes(zip);
  const relsOf = (file) => {
    const out = {};
    for (const m of text(file.replace(/([^/]+)$/, "_rels/$1.rels")).matchAll(/<Relationship ([^>]*)\/>/g)) {
      const a = attrsOf(m[1]);
      out[a.Id] = a.Target;
    }
    return out;
  };
  const resolve = (base, target) => require("path").posix.normalize(require("path").posix.join(base, target));

  return slideFiles.map((file) => {
    const xml = text(file);
    const steps = parseSteps(xml);
    const ids = new Set(steps.flat().map((e) => e.spid));
    const rels = relsOf(file);
    const dir = file.replace(/[^/]+$/, "");
    // Placeholder positions from the slide's layout (used when a shape has no position of its own)
    const layoutFile = Object.values(rels).find((t) => t.includes("slideLayout"));
    const layoutBoxes = {};
    if (layoutFile) {
      for (const b of text(resolve(dir, layoutFile)).matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)) {
        const ph = b[0].match(/<p:ph([^>]*)\/?>/);
        const xf = b[0].match(/<a:off x="(-?\d+)" y="(-?\d+)"\s*\/>\s*<a:ext cx="(\d+)" cy="(\d+)"/);
        if (!ph || !xf) continue;
        const pa = attrsOf(ph[1]);
        const box = xf.slice(1).map(Number);
        if (pa.idx) layoutBoxes[pa.idx] = box;
        if (pa.type) layoutBoxes[pa.type] = box;
      }
    }
    const items = [];
    for (const m of xml.matchAll(/<p:(sp|pic)>[\s\S]*?<\/p:\1>/g)) {
      const idm = m[0].match(/<p:cNvPr[^>]*\bid="(\d+)"/);
      if (!idm || !ids.has(idm[1])) continue;
      const it = parseItem(m[0], layoutBoxes, styles);
      if (it && it.kind === "pic" && it.rid && rels[it.rid]) {
        const media = resolve(dir, rels[it.rid]);
        const e = zip.getEntry(media);
        if (e) {
          const ext = media.split(".").pop().toLowerCase();
          const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "gif" ? "image/gif" : "image/png";
          it.src = `data:${mime};base64,${e.getData().toString("base64")}`;
        }
      }
      if (it) items.push(it);
    }
    return { W, H, steps, items, removeIds: [...ids] };
  });
}

// Removes the animated objects from a slide, so the PDF shows the static parts only
function removeAnimated(xml, ids) {
  return xml.replace(/<p:(sp|pic)>[\s\S]*?<\/p:\1>/g, (block) => {
    const m = block.match(/<p:cNvPr[^>]*\bid="(\d+)"/);
    return m && ids.includes(m[1]) ? "" : block;
  });
}

// Slide size and the slide files, in presentation order
function pptxSlideFiles(zip) {
  const text = (name) => {
    const e = zip.getEntry(name);
    return e ? e.getData().toString("utf8") : "";
  };
  const pres = text("ppt/presentation.xml");
  const rels = text("ppt/_rels/presentation.xml.rels");
  const sz = pres.match(/<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
  const W = sz ? +sz[1] : 9144000;
  const H = sz ? +sz[2] : 5143500;
  const files = [...pres.matchAll(/<p:sldId [^>]*r:id="([^"]+)"/g)].map((m) => {
    const r = m[1];
    const t =
      (rels.match(new RegExp(`<Relationship[^>]*Id="${r}"[^>]*Target="([^"]+)"`)) ||
        rels.match(new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${r}"`)) ||
        [])[1];
    return t ? "ppt/" + t : null;
  });
  return { W, H, files: files.filter(Boolean) };
}

// Converts a .pptx/.ppt to PDF (one page per slide). Animated objects are taken out of the
// PDF and returned as native scenes, so the app can draw them and animate them itself.
ipcMain.handle("pada:pptx", async (_event, srcPath) => {
  let soffice = findSoffice();
  if (!soffice) soffice = await askSoffice();
  if (!soffice) throw new Error("LibreOffice was not found. Install it from libreoffice.org.");

  const zip = new AdmZip(srcPath);
  const { W, H, files } = pptxSlideFiles(zip);
  let scenes = [];
  try {
    scenes = readAnimatedScenes(zip, files, W, H);
  } catch {
    scenes = [];
  }

  // A copy of the presentation with the animated objects removed (converted to PDF below)
  const work = path.join(app.getPath("temp"), `pada-pptx-${Date.now()}`);
  fs.mkdirSync(work, { recursive: true });
  const copyPath = path.join(work, "slides.pptx");
  const copy = new AdmZip(srcPath);
  scenes.forEach((sc, i) => {
    if (!sc.removeIds.length) return;
    const e = copy.getEntry(files[i]);
    copy.updateFile(files[i], Buffer.from(removeAnimated(e.getData().toString("utf8"), sc.removeIds), "utf8"));
  });
  copy.writeZip(copyPath);

  const outDir = path.join(work, "pdf");
  fs.mkdirSync(outDir, { recursive: true });
  const { code, log } = await new Promise((resolve, reject) => {
    const proc = spawn(soffice, ["--headless", "--convert-to", "pdf", "--outdir", outDir, copyPath]);
    let log = "";
    proc.stderr.on("data", (d) => (log += d));
    proc.on("error", reject);
    proc.on("close", (code) => resolve({ code, log }));
  });
  const pdf = path.join(outDir, "slides.pdf");
  if (code !== 0 || !fs.existsSync(pdf)) throw new Error(`Conversion failed (code ${code}) ${log.slice(-200)}`);

  let transitions = [];
  try {
    transitions = readPptxTransitions(srcPath);
  } catch {
    transitions = [];
  }
  return {
    pdf: fs.readFileSync(pdf),
    transitions,
    scenes: scenes.map((sc) => ({ W: sc.W, H: sc.H, steps: sc.steps, items: sc.items })),
  };
});

// Converts a .docx to PDF (one page per Word page), so it is shown exactly like a PDF file
ipcMain.handle("pada:docx", async (_event, srcPath) => {
  let soffice = findSoffice();
  if (!soffice) soffice = await askSoffice();
  if (!soffice) throw new Error("LibreOffice was not found. Install it from libreoffice.org.");

  const work = path.join(app.getPath("temp"), `pada-docx-${Date.now()}`);
  fs.mkdirSync(work, { recursive: true });
  const copyPath = path.join(work, "document.docx");
  fs.copyFileSync(srcPath, copyPath);
  const outDir = path.join(work, "pdf");
  fs.mkdirSync(outDir, { recursive: true });
  const { code, log } = await new Promise((resolve, reject) => {
    const proc = spawn(soffice, ["--headless", "--convert-to", "pdf", "--outdir", outDir, copyPath]);
    let log = "";
    proc.stderr.on("data", (d) => (log += d));
    proc.on("error", reject);
    proc.on("close", (code) => resolve({ code, log }));
  });
  const pdf = path.join(outDir, "document.pdf");
  if (code !== 0 || !fs.existsSync(pdf)) throw new Error(`Conversion failed (code ${code}) ${log.slice(-200)}`);
  return fs.readFileSync(pdf);
});

// English spelling: a dictionary is loaded once, then words are checked and suggestions made
let spellPromise = null;
function spellChecker() {
  if (!spellPromise) {
    spellPromise = new Promise((resolve, reject) => {
      try {
        require("dictionary-en")((err, dict) => {
          if (err) return reject(err);
          resolve(require("nspell")(dict.aff, dict.dic));
        });
      } catch (e) {
        reject(e);
      }
    });
  }
  return spellPromise;
}

ipcMain.handle("pada:spell", async (_event, words) => {
  const sp = await spellChecker();
  return words.map((w) => {
    const ok = sp.correct(w);
    return { word: w, ok, sugg: ok ? [] : sp.suggest(w).slice(0, 5) };
  });
});

// Save board / Open board (.pada files), reading media files, and auto-save
const autosavePath = () => path.join(app.getPath("userData"), "autosave.pada");

ipcMain.handle("pada:saveBoard", async (_event, json, name) => {
  const r = await dialog.showSaveDialog(win, {
    title: "Save board",
    defaultPath: name.endsWith(".mkz") ? name : name.replace(/\.pada$/, "") + ".mkz",
    filters: [{ name: "MK Whiteboard board", extensions: ["mkz"] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, json, "utf8");
  return r.filePath;
});

ipcMain.handle("pada:openBoard", async () => {
  const r = await dialog.showOpenDialog(win, {
    title: "Open board",
    properties: ["openFile"],
    filters: [{ name: "MK Whiteboard board", extensions: ["mkz", "pada"] }],
  });
  if (r.canceled || !r.filePaths.length) return null;
  return fs.readFileSync(r.filePaths[0], "utf8");
});

ipcMain.handle("pada:readFile", (_event, filePath) => fs.readFileSync(filePath));

ipcMain.handle("pada:autoSave", (_event, json) => {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(autosavePath(), json, "utf8");
  return true;
});

ipcMain.handle("pada:loadAutosave", () => (fs.existsSync(autosavePath()) ? fs.readFileSync(autosavePath(), "utf8") : null));

// Moves the overlay window by the mouse movement on the ribbon (used when the window is not full screen)
ipcMain.on("pada:move", (_event, dx, dy) => {
  if (!win || win.isMaximized() || win.isFullScreen()) return;
  const b = win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  // the full-screen state covers the whole work area: it is not moved
  if (b.width >= area.width - 4 && b.height >= area.height - 4) return;
  // the window stays on the screen (at least 80 px of it remains visible)
  const nx = Math.min(area.x + area.width - 80, Math.max(area.x + 80 - b.width, b.x + Math.round(dx)));
  const ny = Math.min(area.y + area.height - 40, Math.max(area.y, b.y + Math.round(dy)));
  win.setPosition(nx, ny);
});

// Window buttons in the ribbon: minimize, resize (full screen <-> smaller window), close
ipcMain.on("pada:window", (_event, action) => {
  if (!win) return;
  if (action === "minimize") {
    win.minimize();
  } else if (action === "close") {
    app.quit();
  } else if (action === "resize") {
    const display = screen.getDisplayMatching(win.getBounds()).bounds;
    if (fullOverlay) {
      win.setBounds({
        x: display.x + Math.round(display.width * 0.15),
        y: display.y + Math.round(display.height * 0.15),
        width: Math.round(display.width * 0.7),
        height: Math.round(display.height * 0.7),
      });
    } else {
      win.setBounds({ x: display.x, y: display.y, width: display.width, height: display.height });
    }
    fullOverlay = !fullOverlay;
  }
});

// ---------- Voice to Text (offline): whisper.cpp runs on one WAV file at a time ----------
// In the installed app these folders are next to the program (process.resourcesPath); in the project, next to main.js
const appDataDir = app.isPackaged ? process.resourcesPath : __dirname;
const whisperExe = path.join(appDataDir, "whisper", "whisper-cli.exe");
// English uses the small model (fast). Bangla uses the medium model (much better for Bangla).
// If a model file is missing, the other one is used.
function modelFor(lang) {
  const base = path.join(appDataDir, "models", "ggml-base.en.bin");
  const small = path.join(appDataDir, "models", "ggml-small.bin");
  const medium = path.join(appDataDir, "models", "ggml-medium.bin");
  const baseMulti = path.join(appDataDir, "models", "ggml-base.bin");
  const smallQ = path.join(appDataDir, "models", "ggml-small-q5_1.bin");
  const first = (list) => list.find((f) => fs.existsSync(f)) || list[list.length - 1];
  if (lang === "en") return first([base, small, medium]);
  // Bangla -> English (fast): the multilingual base model (about 1 s per piece)
  if (lang === "bn-fast") return first([baseMulti, smallQ, small, medium]);
  // Bangla -> English (accurate): the quantized small model (about 2.5 s per piece)
  return first([smallQ, small, medium, baseMulti]);
}

// Bangla speech: a sentence written in Bangla script tells Whisper to write Bangla letters, not Latin spelling
function promptFor(lang) {
  if (lang === "bn" || lang === "auto") return ["--prompt", "এটি বাংলায় একটি কথোপকথন।"];
  return [];
}

// Bangla script (faster-whisper): a small Python server, started once and kept running
let asrProcess = null;
function ensureBanglaServer() {
  if (asrProcess) return;
  const script = path.join(appDataDir, "asr", "bangla_server.py");
  // "small" writes Bangla letters (the base model writes Bangla as Latin letters); 5-second pieces keep up with it
  // the server's messages (timing, errors) go to a log file: %APPDATA%\mk-whiteboard\bangla-server.log
  const logFile = fs.openSync(path.join(app.getPath("userData"), "bangla-server.log"), "a");
  asrProcess = spawn(process.env.PADA_PYTHON || "python", [script, process.env.PADA_BANGLA_MODEL || "small", "8765"], { windowsHide: true, stdio: ["ignore", logFile, logFile] });
  asrProcess.on("exit", () => { asrProcess = null; });
}

async function transcribeBangla(wavData) {
  ensureBanglaServer();
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch("http://127.0.0.1:8765/transcribe?lang=bn", {
        method: "POST",
        body: Buffer.from(wavData),
        headers: { "Content-Type": "audio/wav" },
      });
      if (r.ok) return ((await r.json()).text || "").replace(/\s+/g, " ").trim();
    } catch (err) {
      // the server is still starting (the model is loading)
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("The Bangla server did not start. Install Python and faster-whisper (see the guide).");
}

app.on("will-quit", () => {
  if (asrProcess) asrProcess.kill();
});

ipcMain.handle("pada:transcribe", async (_event, wavData, lang) => {
  if (lang === "bn-bn") return transcribeBangla(wavData);
  const whisperModel = modelFor(lang);
  if (!fs.existsSync(whisperExe) || !fs.existsSync(whisperModel)) {
    throw new Error("Whisper program or model not found: pada-desktop\\whisper and pada-desktop\\models");
  }
  const tmpWav = path.join(app.getPath("temp"), "pada-voice-" + Date.now() + ".wav");
  fs.writeFileSync(tmpWav, Buffer.from(wavData));
  const base = tmpWav.replace(/\.wav$/, "");
  const jsonFile = base + ".json";
  const startedAt = Date.now();
  try {
    // The result is written as JSON (-oj) to a file, and read as UTF-8 here
    await new Promise((resolve, reject) => {
      execFile(
        whisperExe,
        // "bn-en": the Bangla speech is translated into English text (Whisper translate, -tr)
        ["-m", whisperModel, "-f", tmpWav, "-l", lang.startsWith("bn") ? "bn" : lang,
          ...(lang.startsWith("bn") ? ["-tr"] : []), "-nt", "-np", "-oj", "-of", base,
          "-bs", "1", "-bo", "1", "-t", String(Math.max(2, os.cpus().length)), ...promptFor(lang)],
        { windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 },
        (err) => (err ? reject(err) : resolve())
      );
    });
    console.log("[whisper] took " + (Date.now() - startedAt) + " ms (" + lang + ", " + require("path").basename(whisperModel) + ")");
    if (!fs.existsSync(jsonFile)) return "";
    const raw = fs.readFileSync(jsonFile, "utf8");
    // diagnostic (terminal): file size, the start of the JSON, and the character codes of the text
    let text = "";
    try {
      const data = JSON.parse(raw);
      text = (data.transcription || []).map((s) => s.text || "").join(" ");
    } catch (err) {
      console.log("[whisper] JSON could not be read: " + err.message);
    }
    console.log("[whisper] json bytes:", Buffer.byteLength(raw, "utf8"), "start:", JSON.stringify(raw.slice(0, 160)));
    console.log("[whisper] text codes:", [...text.slice(0, 24)].map((c) => c.codePointAt(0).toString(16)).join(" "));
    return text.replace(/\s+/g, " ").trim();
  } finally {
    fs.unlink(jsonFile, () => {});
    fs.unlink(tmpWav, () => {});
  }
});

app.whenReady().then(() => {
  createWindow();

  // Speaker: the system sound (loopback) of the whole screen; the picture itself is not used
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ["screen"] }).then((sources) => {
      callback({ video: sources[0], audio: "loopback" });
    });
  });

  // Ctrl+Alt+P: switch between drawing mode and click-through mode
  globalShortcut.register("CommandOrControl+Alt+P", () => setPassThrough(!passThrough));
  // Ctrl+Alt+Q: close the overlay
  globalShortcut.register("CommandOrControl+Alt+Q", () => app.quit());
  // Ctrl+Alt+1..8: choose a palette colour (works even while Zoom has focus)
  for (let i = 1; i <= 8; i++) {
    globalShortcut.register(`CommandOrControl+Alt+${i}`, () => {
      if (win) win.webContents.send("pada:color", i);
    });
  }
  // Ctrl+Alt+D: open or close the developer console (for diagnosing problems)
  globalShortcut.register("CommandOrControl+Alt+D", () => {
    if (win) win.webContents.toggleDevTools();
  });
});

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
