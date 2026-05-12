const state = {
  entries: [], // {name,path,handle,lastModified,createdAt}
  plans: [],
  undoMap: {}
};

const $ = (id) => document.getElementById(id);

$("pickFolder").onclick = pickFolder;
$("pickFiles").onclick = pickFiles;
$("previewBtn").onclick = preview;
$("applyBtn").onclick = applyRenames;
$("downloadUndo").onclick = downloadUndo;

async function pickFolder() {
  if (!window.showDirectoryPicker) return alert("This browser does not support local folder access.");
  const dir = await window.showDirectoryPicker();
  const recursive = $("recursive").checked;
  state.entries = [];
  await walkDirectory(dir, dir.name, recursive);
  $("summary").textContent = `${state.entries.length} files selected from folder.`;
}

async function walkDirectory(dirHandle, pathPrefix, recursive) {
  for await (const [name, handle] of dirHandle.entries()) {
    const p = `${pathPrefix}/${name}`;
    if (handle.kind === "file") {
      const f = await handle.getFile();
      state.entries.push({
        name: f.name,
        path: p,
        handle,
        dirHandle,
        lastModified: f.lastModified,
        createdAt: f.lastModified
      });
    } else if (recursive) {
      await walkDirectory(handle, p, recursive);
    }
  }
}

async function pickFiles() {
  if (!window.showOpenFilePicker) return alert("This browser does not support file picker API.");
  const files = await window.showOpenFilePicker({ multiple: true });
  state.entries = [];
  for (const handle of files) {
    const f = await handle.getFile();
    state.entries.push({ name: f.name, path: f.name, handle, dirHandle: null, lastModified: f.lastModified, createdAt: f.lastModified });
  }
  $("summary").textContent = `${state.entries.length} files selected.`;
}

function formatDate(ts, pattern) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return pattern
    .replace("YYYY", String(d.getFullYear()))
    .replace("MM", pad(d.getMonth() + 1))
    .replace("DD", pad(d.getDate()));
}

function sentenceCase(str) { return str ? str[0].toUpperCase() + str.slice(1).toLowerCase() : str; }

async function maybeExifDate(entry) {
  try {
    const file = await entry.handle.getFile();
    const buf = await file.slice(0, 128 * 1024).arrayBuffer();
    const exif = parseExifDate(new DataView(buf));
    return exif ? exif.getTime() : null;
  } catch { return null; }
}

function parseExifDate(view) {
  if (view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 < view.byteLength) {
    const marker = view.getUint16(offset); offset += 2;
    const length = view.getUint16(offset); offset += 2;
    if (marker === 0xffe1) {
      const exifHeader = String.fromCharCode(...new Uint8Array(view.buffer, offset, 6));
      if (!exifHeader.startsWith("Exif")) return null;
      const tiff = offset + 6;
      const little = view.getUint16(tiff) === 0x4949;
      const get16 = (o) => view.getUint16(o, little);
      const get32 = (o) => view.getUint32(o, little);
      const ifd0 = tiff + get32(tiff + 4);
      const n = get16(ifd0);
      for (let i = 0; i < n; i++) {
        const e = ifd0 + 2 + i * 12;
        if (get16(e) === 0x8769) {
          const exifIfd = tiff + get32(e + 8);
          const m = get16(exifIfd);
          for (let j = 0; j < m; j++) {
            const x = exifIfd + 2 + j * 12;
            if (get16(x) === 0x9003) {
              const count = get32(x + 4);
              const ptr = tiff + get32(x + 8);
              const txt = new TextDecoder().decode(new Uint8Array(view.buffer, ptr, count - 1));
              const [date, time] = txt.split(" ");
              if (!date || !time) return null;
              const [Y, M, D] = date.split(":").map(Number);
              const [h, m2, s] = time.split(":").map(Number);
              return new Date(Y, M - 1, D, h, m2, s);
            }
          }
        }
      }
    }
    offset += length - 2;
  }
  return null;
}

function validateName(name, osType) {
  if (!name || name === "." || name === "..") return "empty or reserved name";
  if (name.length > 255) return "name too long";
  if (osType === "windows") {
    if (/[<>:"/\\|?*]/.test(name)) return "invalid Windows characters";
    if (/[. ]$/.test(name)) return "trailing dot/space invalid on Windows";
    const stem = name.split(".")[0].toUpperCase();
    if (["CON","PRN","AUX","NUL","COM1","COM2","COM3","COM4","COM5","COM6","COM7","COM8","COM9","LPT1","LPT2","LPT3","LPT4","LPT5","LPT6","LPT7","LPT8","LPT9"].includes(stem)) return "reserved Windows device name";
  } else if (name.includes("/")) return "contains /";
  return null;
}

async function preview() {
  if (!state.entries.length) return alert("Select files first.");
  const cfg = readConfig();
  state.plans = [];
  for (let i = 0; i < state.entries.length; i++) {
    const entry = state.entries[i];
    const newName = await transformedName(entry, i, cfg);
    state.plans.push({ entry, oldName: entry.name, newName, warning: validateName(newName, cfg.osType) });
  }
  detectConflicts(state.plans);
  renderPreview();
}

function readConfig() {
  return {
    prefix: $("prefix").value,
    suffix: $("suffix").value,
    replaceFrom: $("replaceFrom").value,
    replaceTo: $("replaceTo").value,
    removeText: $("removeText").value,
    spacesMode: $("spacesMode").value,
    caseMode: $("caseMode").value,
    cleanSpecial: $("cleanSpecial").checked,
    dateMode: $("dateMode").value,
    dateFormat: $("dateFormat").value || "YYYY-MM-DD",
    seqStart: $("seqStart").value === "" ? null : Number($("seqStart").value),
    seqPad: Number($("seqPad").value || 3),
    seqPos: $("seqPos").value,
    osType: $("osType").value
  };
}

async function transformedName(entry, idx, cfg) {
  const dot = entry.name.lastIndexOf(".");
  let stem = dot > 0 ? entry.name.slice(0, dot) : entry.name;
  const ext = dot > 0 ? entry.name.slice(dot) : "";

  if (cfg.dateMode !== "none") {
    let ts = cfg.dateMode === "created" ? entry.createdAt : entry.lastModified;
    if (cfg.dateMode === "exif") ts = (await maybeExifDate(entry)) || entry.lastModified;
    stem = formatDate(ts, cfg.dateFormat);
  }
  if (cfg.replaceFrom) stem = stem.split(cfg.replaceFrom).join(cfg.replaceTo);
  if (cfg.removeText) stem = stem.split(cfg.removeText).join("");
  if (cfg.spacesMode === "hyphen") stem = stem.replaceAll(" ", "-");
  if (cfg.spacesMode === "underscore") stem = stem.replaceAll(" ", "_");
  if (cfg.caseMode === "lower") stem = stem.toLowerCase();
  if (cfg.caseMode === "upper") stem = stem.toUpperCase();
  if (cfg.caseMode === "title") stem = stem.replace(/\w\S*/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
  if (cfg.caseMode === "sentence") stem = sentenceCase(stem);
  if (cfg.cleanSpecial) stem = stem.replace(/[^\w\-. ]+/g, "").trim();
  if (cfg.seqStart !== null && Number.isFinite(cfg.seqStart)) {
    const seq = String(cfg.seqStart + idx).padStart(cfg.seqPad, "0");
    stem = cfg.seqPos === "prefix" ? `${seq}_${stem}` : `${stem}_${seq}`;
  }
  return `${cfg.prefix}${stem}${cfg.suffix}${ext}`;
}

function detectConflicts(plans) {
  const seen = new Map();
  for (const p of plans) {
    const key = p.newName.toLowerCase();
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(p);
  }
  for (const arr of seen.values()) {
    if (arr.length > 1) arr.forEach(p => p.warning = p.warning ? `${p.warning}; duplicate target` : "duplicate target");
  }
}

function renderPreview() {
  const tbody = $("previewBody");
  tbody.innerHTML = "";
  let warnings = 0;
  let changes = 0;
  state.plans.forEach(p => {
    if (p.oldName !== p.newName) changes++;
    if (p.warning) warnings++;
    const tr = document.createElement("tr");
    tr.innerHTML = `<td class="${p.warning ? "status-warn" : "status-ok"}">${p.warning ? "WARN" : "OK"}</td><td>${p.oldName}</td><td>${p.newName}</td><td>${p.warning || ""}</td>`;
    tbody.appendChild(tr);
  });
  $("summary").textContent = `Total: ${state.plans.length} | Changes: ${changes} | Warnings: ${warnings}. Dry-run preview only.`;
}

async function applyRenames() {
  if (!state.plans.length) await preview();
  if (!state.plans.length) return;
  if (!confirm("Apply safe renames now?")) return;

  state.undoMap = {};
  let renamed = 0;
  let skipped = 0;

  for (const p of state.plans) {
    if (p.warning || p.oldName === p.newName) { skipped++; continue; }
    const h = p.entry.handle;
    if (typeof h.move !== "function") {
      p.warning = "Browser does not support direct rename API for this file.";
      skipped++;
      continue;
    }
    try {
      await h.move(p.newName);
      state.undoMap[p.newName] = p.oldName;
      renamed++;
    } catch (e) {
      p.warning = `rename failed: ${e.message}`;
      skipped++;
    }
  }
  renderPreview();
  $("summary").textContent += ` Applied: ${renamed}, skipped: ${skipped}.`;
  if ($("saveUndo").checked && Object.keys(state.undoMap).length) $("downloadUndo").disabled = false;
}

function downloadUndo() {
  const blob = new Blob([JSON.stringify(state.undoMap, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `undo-map-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}
