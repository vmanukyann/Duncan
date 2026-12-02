import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { KINDS, FLOORS, HALLS, QUIRKY } from "./rooms.js";
import { SHEET_CSV_URL, REFRESH_SECONDS, TITLE } from "./config.js";

/* =====================================================================
   Constants
   ===================================================================== */
const FLOOR_GAP = 4.2;      // vertical distance between floors
const ROOM_H = 1.0;         // extruded height of a bedroom
const SPACE_H = 0.42;       // height of lounges, stairs, bathrooms...
const INSET = 0.07;         // gap on each side so walls read between boxes
const SLAB_T = 0.22;
const LIFT = 0.38;          // how far a selected room rises
const SPACE_KINDS = new Set(["COMMON", "FAC", "CHAPEL"]);
const INDEXED_KINDS = new Set(["FY", "RR"]); // non-pickable rooms you can still look up

const AVAIL = {
  open: "#3fae6e",
  planned: "#f0a020",
  conflict: "#e0443e",
  taken: "#5b6b80",
  space: "#e4e0d8",
};
const STATUS_LABEL = {
  open: "Open", planned: "Planned", conflict: "Conflict", taken: "Taken", unavailable: "Unavailable",
};
const TYPE_BUCKETS = [
  { name: "Singles", kinds: ["S"] },
  { name: "Doubles", kinds: ["D", "SD", "ML"] },
  { name: "Triples", kinds: ["T", "ST"] },
  { name: "Quads", kinds: ["Q"] },
];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const key = (label) => String(label ?? "").trim().toUpperCase();

/* =====================================================================
   CSV parsing (RFC 4180-ish: quoted fields, "" escapes, CRLF, newlines in quotes)
   ===================================================================== */
export function parseCSV(text) {
  const rows = [];
  let row = [], field = "", i = 0, inQuotes = false;
  text = text.replace(/^﻿/, "");
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; i++; continue; }
    if (c === "\r") { i++; continue; }
    if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += c; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

const splitList = (v) => (Array.isArray(v) ? v : String(v ?? "").split(";")).map((s) => String(s).trim()).filter(Boolean);

function normStatus(s) {
  s = String(s ?? "").trim().toLowerCase();
  if (s.startsWith("pick")) return "picked";
  if (s.startsWith("plan")) return "planning";
  return "waiting";
}

function normGroup(g) {
  return {
    pick: Number(String(g.pick ?? "").trim()),
    members: splitList(g.members),
    status: normStatus(g.status),
    room: key(g.room),
    backups: splitList(g.backups).map(key),
  };
}

export function csvToData(text) {
  const rows = parseCSV(text);
  if (!rows.length) return { groups: [] };
  const want = ["pick", "members", "status", "room", "backups"];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const hasHeader = header.includes("pick") || header.includes("members");
  const idx = Object.fromEntries(want.map((w, i) => [w, hasHeader ? header.indexOf(w) : i]));
  const body = hasHeader ? rows.slice(1) : rows;
  return {
    groups: body.map((r) => {
      const o = {};
      for (const w of want) o[w] = idx[w] >= 0 ? r[idx[w]] ?? "" : "";
      return o;
    }),
  };
}

/* =====================================================================
   Static room index (from rooms.js)
   ===================================================================== */
let W = 0, D = 0;
for (const f of FLOORS) for (const r of f.rooms) { W = Math.max(W, r[2] + r[4]); D = Math.max(D, r[3] + r[5]); }
for (const h of HALLS) { W = Math.max(W, h[0] + h[2]); D = Math.max(D, h[1] + h[3]); }

const floorIndex = new Map(FLOORS.map((f, i) => [f.id, i]));
const floorY = (id) => floorIndex.get(id) * FLOOR_GAP;

const roomIndex = new Map(); // KEY -> info
for (const f of FLOORS) {
  for (const [label, kind, x, y, w, h] of f.rooms) {
    const k = KINDS[kind];
    if (!k) { console.warn(`rooms.js: unknown kind "${kind}" for ${label}`); continue; }
    if (k.pickable || INDEXED_KINDS.has(kind)) {
      if (roomIndex.has(key(label))) console.warn(`rooms.js: duplicate room label ${label}`);
      roomIndex.set(key(label), { label, kind, floorId: f.id, x, y, w, h, mesh: null });
    }
  }
}

const roomCenter = (info, lifted = 0) =>
  new THREE.Vector3(info.x + info.w / 2 - W / 2, floorY(info.floorId) + lifted, info.y + info.h / 2 - D / 2);

/* =====================================================================
   Derived state
   ===================================================================== */
function derive(raw) {
  const warnings = [];
  const groups = (raw.groups || []).map(normGroup);

  const seen = new Map();
  for (const g of groups) {
    if (!Number.isFinite(g.pick)) warnings.push(`A group (${g.members.join(", ") || "no names"}) has no valid pick number.`);
    else if (seen.has(g.pick)) warnings.push(`Duplicate pick number #${g.pick}.`);
    seen.set(g.pick, g);
  }
  groups.sort((a, b) => (a.pick || 9999) - (b.pick || 9999));

  const rooms = new Map(); // KEY -> { takenBy:[], planners:[], backupOf:[] }
  const slot = (k) => { if (!rooms.has(k)) rooms.set(k, { takenBy: [], planners: [], backupOf: [] }); return rooms.get(k); };

  for (const g of groups) {
    if (g.room) {
      const info = roomIndex.get(g.room);
      if (!info) warnings.push(`#${g.pick}: room "${g.room}" isn't in rooms.js.`);
      else {
        const kind = KINDS[info.kind];
        if (!kind.pickable) warnings.push(`#${g.pick}: room ${info.label} is ${kind.name} (not pickable).`);
        else if (g.members.length > kind.cap) warnings.push(`#${g.pick}: ${g.members.length} people in ${info.label}, a ${kind.name} for ${kind.cap}.`);
      }
      if (g.status === "picked") slot(g.room).takenBy.push(g);
      else if (g.status === "planning") slot(g.room).planners.push(g);
    }
    for (const b of g.backups) {
      if (!roomIndex.has(b)) warnings.push(`#${g.pick}: backup room "${b}" isn't in rooms.js.`);
      slot(b).backupOf.push(g);
    }
  }
  for (const [k, s] of rooms) if (s.takenBy.length > 1) warnings.push(`Room ${k} is picked by ${s.takenBy.map((g) => "#" + g.pick).join(" and ")}.`);

  // Room status
  const roomStatus = new Map();
  for (const [k, info] of roomIndex) {
    const s = rooms.get(k);
    let st;
    if (!KINDS[info.kind].pickable) st = "unavailable";
    else if (!s || (!s.takenBy.length && !s.planners.length)) st = "open";
    else if (s.planners.length >= 2 || (s.takenBy.length && s.planners.length) || s.takenBy.length > 1) st = "conflict";
    else if (s.takenBy.length) st = "taken";
    else st = "planned";
    roomStatus.set(k, st);
  }

  // Group flags
  const groupInfo = new Map();
  for (const g of groups) {
    const gi = { conflict: false, firstInLine: false, atRisk: false, rivals: [] };
    if (g.status === "planning" && g.room && roomStatus.get(g.room) === "conflict") {
      const s = rooms.get(g.room);
      gi.conflict = true;
      const minPick = Math.min(...s.planners.map((p) => p.pick));
      gi.firstInLine = !s.takenBy.length && g.pick === minPick;
      gi.atRisk = !gi.firstInLine;
      gi.rivals = [...s.takenBy, ...s.planners].filter((o) => o !== g).sort((a, b) => a.pick - b.pick);
    }
    groupInfo.set(g.pick, gi);
  }

  const clock = groups.find((g) => g.status !== "picked") || null;

  const left = TYPE_BUCKETS.map((b) => {
    let open = 0, planned = 0;
    for (const [k, info] of roomIndex) {
      if (!b.kinds.includes(info.kind)) continue;
      const st = roomStatus.get(k);
      if (st === "open") open++;
      else if (st === "planned" || (st === "conflict" && !rooms.get(k)?.takenBy.length)) planned++;
    }
    return { ...b, open, planned };
  });

  return {
    title: raw.title || TITLE,
    updated: raw.updated || null,
    groups, rooms, roomStatus, groupInfo, clock, left, warnings,
    byPick: new Map(groups.map((g) => [g.pick, g])),
  };
}

/* =====================================================================
   Data loading
   ===================================================================== */
let state = null;
let source = { kind: "json", fallback: false, fetchedAt: null };

async function fetchJSON() {
  const res = await fetch("data/picks.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`picks.json: HTTP ${res.status}`);
  return res.json();
}

async function loadData() {
  if (SHEET_CSV_URL) {
    try {
      const res = await fetch(SHEET_CSV_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (/^\s*</.test(text)) throw new Error("got HTML instead of CSV (is the sheet published as CSV?)");
      source = { kind: "sheet", fallback: false, fetchedAt: new Date() };
      return csvToData(text);
    } catch (err) {
      console.warn("Sheet fetch failed, falling back to data/picks.json:", err);
      source = { kind: "json", fallback: true, fetchedAt: new Date(), error: String(err.message || err) };
      return fetchJSON();
    }
  }
  source = { kind: "json", fallback: false, fetchedAt: new Date() };
  return fetchJSON();
}

let lastWarnKey = "";
async function refresh() {
  try {
    const raw = await loadData();
    state = derive(raw);
    const wk = state.warnings.join("|");
    if (wk !== lastWarnKey) { state.warnings.forEach((w) => console.warn("[data]", w)); lastWarnKey = wk; }
    applyState();
  } catch (err) {
    console.error("Could not load lottery data:", err);
    $("#updated").textContent = "Couldn't load data. Retrying…";
  } finally {
    setTimeout(refresh, Math.max(5, REFRESH_SECONDS) * 1000);
  }
}

/* =====================================================================
   Three.js scene
   ===================================================================== */
const stage = $("#stage");
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 600);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
stage.prepend(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.domElement.className = "labels-layer";
stage.insertBefore(labelRenderer.domElement, renderer.domElement.nextSibling);

scene.add(new THREE.HemisphereLight(0xffffff, 0xc9d2de, 2.0));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(-12, 30, 18);
scene.add(sun);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.minDistance = 5;
controls.maxDistance = 140;
controls.maxPolarAngle = Math.PI / 2 - 0.06;
controls.screenSpacePanning = true;

const root = new THREE.Group();
root.position.set(-W / 2, 0, -D / 2);
scene.add(root);

const floorGroups = new Map(); // floorId -> Group
const meshes = [];             // every room/space mesh
const labels = [];             // { obj, kind: room|space|small|floor|hall, floorId, mesh }
const occluders = [];          // meshes + slabs for label occlusion tests

const edgeMat = new THREE.LineBasicMaterial({ color: 0x1d2633, transparent: true, opacity: 0.55 });

function makeLabel(text, cls, pos, parent) {
  const el = document.createElement("div");
  el.className = "lbl " + cls;
  if (cls.includes("vertical")) { const s = document.createElement("span"); s.textContent = text; el.append(s); }
  else el.textContent = text;
  const obj = new CSS2DObject(el);
  obj.position.copy(pos);
  parent.add(obj);
  return obj;
}

const prettyName = (label) => label.replace(/ \(/, "\n(");

function buildScene() {
  for (const f of FLOORS) {
    const g = new THREE.Group();
    g.userData.floorId = f.id;
    const y0 = floorY(f.id);
    root.add(g);
    floorGroups.set(f.id, g);

    // Slab
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(W + 1.0, SLAB_T, D + 1.0),
      new THREE.MeshLambertMaterial({ color: 0xffffff })
    );
    slab.position.set(W / 2, y0 - SLAB_T / 2, D / 2);
    g.add(slab);
    const slabEdge = new THREE.LineSegments(new THREE.EdgesGeometry(slab.geometry), new THREE.LineBasicMaterial({ color: 0xb8c2cf }));
    slab.add(slabEdge);
    occluders.push(slab);

    // Hallways
    const hallMat = new THREE.MeshLambertMaterial({ color: 0xd9d3c6 });
    for (const [x, y, w, h] of HALLS) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.05, h - 0.04), hallMat);
      m.position.set(x + w / 2, y0 + 0.025, y + h / 2);
      g.add(m);
    }

    // Rooms and spaces
    for (const [label, kind, x, y, w, h] of f.rooms) {
      if (!KINDS[kind]) continue;
      const isSpace = SPACE_KINDS.has(kind);
      const height = isSpace ? SPACE_H : ROOM_H;
      const geo = new THREE.BoxGeometry(w - INSET * 2, height, h - INSET * 2);
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0 });
      const mesh = new THREE.Mesh(geo, mat);
      const baseY = y0 + height / 2 + 0.05;
      mesh.position.set(x + w / 2, baseY, y + h / 2);
      const info = !isSpace ? roomIndex.get(key(label)) : null;
      mesh.userData = { label, kind, floorId: f.id, isSpace, baseY, height, info, w, h };
      if (info && info.floorId === f.id) info.mesh = mesh;
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
      g.add(mesh);
      meshes.push(mesh);
      occluders.push(mesh);

      const pickable = KINDS[kind].pickable || INDEXED_KINDS.has(kind);
      const small = w * h <= 1;
      const cls = pickable && /^\d/.test(label) ? "room" : small ? "space small" : "space";
      const lbl = makeLabel(prettyName(label), cls, new THREE.Vector3(0, height / 2 + 0.02, 0), mesh);
      lbl.element.style.whiteSpace = "pre";
      lbl.element.style.textAlign = "center";
      labels.push({ obj: lbl, kind: cls.split(" ").pop(), floorId: f.id, mesh });
    }

    // Floor tag
    const tag = makeLabel(f.name, "floor", new THREE.Vector3(-0.6, y0 + 0.1, D * 0.62), g);
    tag.center.set(1, 0.5);
    labels.push({ obj: tag, kind: "floor", floorId: f.id });

    // Hallway labels (first-year counts)
    for (const [text, x, y] of f.hallLabels || []) {
      const vertical = HALLS.some(([hx, hy, hw, hh]) => hh > hw && x >= hx && x < hx + hw && y >= hy && y < hy + hh);
      const l = makeLabel(text, "hall" + (vertical ? " vertical" : ""), new THREE.Vector3(x + 0.5, y0 + 0.12, y + 0.5), g);
      labels.push({ obj: l, kind: "hall", floorId: f.id });
    }
  }
}

/* ---------- Colors ---------- */
let colorMode = "avail";
const tmpA = new THREE.Color(), tmpB = new THREE.Color();
const PALE = new THREE.Color("#f2f0eb");

function meshColor(ud) {
  const kind = KINDS[ud.kind];
  if (colorMode === "type") return tmpA.set(kind.color);
  if (ud.isSpace) return tmpA.set(AVAIL.space);
  if (!kind.pickable || !ud.info) return tmpA.set(kind.color).lerp(PALE, 0.72);
  const st = state?.roomStatus.get(key(ud.label)) || "open";
  return tmpA.set(AVAIL[st]);
}

function applyColors() {
  for (const m of meshes) {
    m.material.color.copy(meshColor(m.userData));
    const st = state?.roomStatus.get(key(m.userData.label));
    const dark = colorMode === "avail" && (st === "taken" || st === "conflict");
    const lbl = m.children.find((c) => c.isCSS2DObject);
    if (lbl) lbl.element.classList.toggle("dark", dark);
  }
  renderLegend();
  dirty = true;
}

function renderLegend() {
  const item = (c, t) => `<span><i style="background:${c}"></i>${t}</span>`;
  if (colorMode === "avail") {
    $("#legend").innerHTML =
      item(AVAIL.open, "Open") + item(AVAIL.planned, "Planned") + item(AVAIL.conflict, "Conflict") +
      item(AVAIL.taken, "Taken") + item(tmpB.set(KINDS.FY.color).lerp(PALE, 0.72).getStyle(), "Unavailable") +
      item(AVAIL.space, "Common / facilities");
  } else {
    const ks = [["S"], ["D", "Double / Meat Locker"], ["SD"], ["T"], ["ST"], ["Q"], ["FY"], ["RR"], ["STAFF", "Staff / Chapel"], ["COMMON"], ["FAC"]];
    $("#legend").innerHTML = ks.map(([k, t]) => item(KINDS[k].color, t || KINDS[k].name)).join("");
  }
}

/* ---------- Camera ---------- */
let floorMode = "all";
let viewMode = "orbit";
let anim = null;
let dirty = true;
const DEFAULT_DIR = new THREE.Vector3(-0.38, 0.8, 1).normalize();

function fitDistance(extraHeight = 0) {
  const v = THREE.MathUtils.degToRad(camera.fov) / 2;
  const h = Math.atan(Math.tan(v) * camera.aspect);
  const pad = viewMode === "top" ? 2.4 : 1.2;
  return Math.max((D / 2 + pad + extraHeight * 0.5) / Math.tan(v), (W / 2 + pad) / Math.tan(h));
}

function viewDir() {
  if (viewMode === "top") return new THREE.Vector3(0, 1, 0.0008).normalize();
  const d = camera.position.clone().sub(controls.target).normalize();
  // coming from top-down (or something too flat): use the default angle
  if (d.y > 0.97 || d.y < 0.25) return DEFAULT_DIR.clone();
  return d;
}

function flyTo(target, position, ms = 850) {
  anim = { t0: performance.now(), ms, p0: camera.position.clone(), t0v: controls.target.clone(), p1: position, t1: target };
}

function frameFloor(instant = false) {
  const n = FLOORS.length;
  let target, dist;
  if (floorMode === "all") {
    target = new THREE.Vector3(0, ((n - 1) * FLOOR_GAP) / 2, 0);
    dist = fitDistance((n - 1) * FLOOR_GAP) * (viewMode === "top" ? 1.0 : 0.9);
    if (viewMode === "top") target.y = (n - 1) * FLOOR_GAP;
  } else {
    target = new THREE.Vector3(0, floorY(Number(floorMode)), 0);
    dist = fitDistance() * (viewMode === "top" ? 1.0 : 0.92);
  }
  const pos = target.clone().addScaledVector(viewDir(), dist);
  if (instant) { camera.position.copy(pos); controls.target.copy(target); controls.update(); dirty = true; }
  else flyTo(target, pos);
}

function flyToRoom(info) {
  const target = roomCenter(info, 0.5);
  const dist = viewMode === "top" ? fitDistance() * 0.62 : fitDistance() * 0.62;
  flyTo(target, target.clone().addScaledVector(viewDir(), dist));
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function setFloor(f, { reframe = true } = {}) {
  floorMode = String(f);
  for (const [id, g] of floorGroups) g.visible = floorMode === "all" || String(id) === floorMode;
  document.querySelectorAll("#floorSeg button").forEach((b) => b.classList.toggle("on", b.dataset.floor === floorMode));
  hideTooltip();
  if (reframe) frameFloor();
  dirty = true;
}

function setView(v) {
  viewMode = v;
  document.querySelectorAll("#viewSeg button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  const top = v === "top";
  controls.enableRotate = !top;
  controls.mouseButtons.LEFT = top ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  controls.touches.ONE = top ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  // keep the focus point, only swing the camera
  const sel = selectedInfo();
  if (sel && (floorMode === "all" || String(sel.floorId) === floorMode)) flyToRoom(sel);
  else frameFloor();
}

/* ---------- Labels: fade with distance, hide when occluded ---------- */
const FADE = { room: [36, 52], space: [36, 48], small: [15, 20] };
const raycaster = new THREE.Raycaster();
const _p = new THREE.Vector3(), _dir = new THREE.Vector3();
let lastOcclusion = 0, occlusionStale = true;

function updateLabels(doOcclusion) {
  const camPos = camera.position;
  if (doOcclusion) scene.updateMatrixWorld();
  const visibleOccluders = doOcclusion && floorMode === "all" ? occluders.filter((o) => o.parent.visible) : null;
  for (const l of labels) {
    if (!floorGroups.get(l.floorId).visible) continue;
    if (l.kind === "floor") { l.obj.visible = true; continue; }
    const fade = FADE[l.kind];
    l.obj.getWorldPosition(_p);
    const d = _p.distanceTo(camPos);
    const o = fade ? THREE.MathUtils.clamp((fade[1] - d) / (fade[1] - fade[0]), 0, 1) : 1;
    let show = o > 0.02;
    if (show && floorMode === "all") {
      if (visibleOccluders) {
        _dir.copy(_p).sub(camPos).normalize();
        raycaster.set(camPos, _dir);
        raycaster.far = d - 0.05;
        const hit = raycaster.intersectObjects(visibleOccluders, false)[0];
        l.occluded = !!hit && hit.object !== l.mesh;
      }
      if (l.occluded) show = false;
    } else l.occluded = false;
    l.obj.visible = show;
    if (show) l.obj.element.style.opacity = o.toFixed(2);
  }
  if (doOcclusion) { lastOcclusion = performance.now(); occlusionStale = false; }
}

/* ---------- Selection highlight ---------- */
let mainMeshes = [], backupMeshes = [], markers = [];
const planeGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const ringGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));

// Gold footprint + gold outline around a highlighted room (keeps the room's own color readable)
function addMarker(m, strong) {
  const { w, h, floorId, height } = m.userData;
  const g = new THREE.Group();
  const pad = strong ? 0.34 : 0.2;
  const plate = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({
    color: 0xd4a017, transparent: true, opacity: strong ? 0.75 : 0.45, depthWrite: false,
  }));
  plate.scale.set(w + pad - INSET * 2, 1, h + pad - INSET * 2);
  plate.position.y = 0.065;
  g.add(plate);
  if (strong) {
    const ring = new THREE.LineSegments(ringGeo, new THREE.LineBasicMaterial({ color: 0xd4a017 }));
    ring.scale.set(w - INSET * 2 + 0.04, height + 0.04, h - INSET * 2 + 0.04);
    ring.position.y = m.position.y - floorY(floorId);
    g.add(ring);
  }
  g.position.set(m.position.x, floorY(floorId), m.position.z);
  floorGroups.get(floorId).add(g);
  markers.push(g);
  return plate;
}

function setHighlight(main, backups) {
  for (const mk of markers) { mk.removeFromParent(); mk.traverse((o) => o.material?.dispose()); }
  markers = [];
  for (const m of meshes) {
    m.position.y = m.userData.baseY;
    m.material.emissiveIntensity = 0;
  }
  mainMeshes = main.filter(Boolean);
  backupMeshes = backups.filter(Boolean).filter((m) => !mainMeshes.includes(m));
  for (const m of backupMeshes) { m.position.y = m.userData.baseY + 0.14; addMarker(m, false); }
  for (const m of mainMeshes) { m.position.y = m.userData.baseY + LIFT; m.userData.plate = addMarker(m, true); }
  dirty = true;
}

/* ---------- Render loop ---------- */
function tick(now) {
  requestAnimationFrame(tick);
  let changed = controls.update();
  if (anim) {
    const t = Math.min(1, (now - anim.t0) / anim.ms), k = ease(t);
    camera.position.lerpVectors(anim.p0, anim.p1, k);
    controls.target.lerpVectors(anim.t0v, anim.t1, k);
    camera.lookAt(controls.target);
    if (t >= 1) { anim = null; controls.update(); }
    changed = true;
  }
  if (mainMeshes.length) {
    const s = Math.sin(now / 260);
    for (const m of mainMeshes) {
      m.material.emissiveIntensity = 0.06 + 0.06 * s;
      if (m.userData.plate) m.userData.plate.material.opacity = 0.6 + 0.3 * s;
    }
    dirty = true;
  }
  if (hoverPending) { hoverPending = false; doHover(); }
  if (changed) occlusionStale = true;
  const occl = occlusionStale && (!changed || now - lastOcclusion > 160);
  if (changed || dirty || occl) {
    updateLabels(occl);
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
    dirty = false;
  }
}

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h);
  labelRenderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  dirty = true;
}

/* =====================================================================
   Picking: hover tooltip + click select
   ===================================================================== */
const tooltip = $("#tooltip");
const mouse = new THREE.Vector2();
let mousePx = { x: 0, y: 0 }, hoverPending = false, hovering = null;
let downAt = null;

function pickAt(px, py) {
  const r = renderer.domElement.getBoundingClientRect();
  mouse.set((px / r.width) * 2 - 1, -(py / r.height) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
  raycaster.far = Infinity;
  const vis = meshes.filter((m) => floorGroups.get(m.userData.floorId).visible);
  return raycaster.intersectObjects(vis, false)[0]?.object || null;
}

function namesFor(k) {
  const s = state?.rooms.get(k);
  if (!s) return [];
  return [...s.takenBy, ...s.planners].sort((a, b) => a.pick - b.pick).map((g) => `#${g.pick} ${g.members.join(", ")}`);
}

function doHover() {
  const m = pickAt(mousePx.x, mousePx.y);
  hovering = m;
  renderer.domElement.style.cursor = m && m.userData.info ? "pointer" : "";
  if (!m) return hideTooltip();
  const ud = m.userData, kind = KINDS[ud.kind];
  let html;
  if (ud.info) {
    const k = key(ud.label);
    const st = state?.roomStatus.get(k) || "open";
    const names = namesFor(k);
    html = `<b>${esc(ud.label)}</b> <span class="tt-sub">· ${esc(kind.name)}${kind.cap ? ` · ${kind.cap}` : ""}</span>
      <div>${STATUS_LABEL[st]}</div>${names.length ? `<div class="tt-names">${names.map(esc).join("<br>")}</div>` : ""}`;
  } else {
    html = `<b style="font-family:var(--font)">${esc(ud.label)}</b> <span class="tt-sub">· ${esc(kind.name)}</span>`;
  }
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  const sw = stage.clientWidth;
  const tw = tooltip.offsetWidth;
  const x = mousePx.x + 14 + tw > sw ? mousePx.x - tw - 14 : mousePx.x + 14;
  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${mousePx.y + 14}px`;
}

function hideTooltip() { tooltip.hidden = true; }

renderer.domElement.addEventListener("pointermove", (e) => {
  const r = renderer.domElement.getBoundingClientRect();
  mousePx = { x: e.clientX - r.left, y: e.clientY - r.top };
  if (e.pointerType === "mouse" && !e.buttons) hoverPending = true; else hideTooltip();
});
renderer.domElement.addEventListener("pointerleave", () => { hideTooltip(); renderer.domElement.style.cursor = ""; });
renderer.domElement.addEventListener("pointerdown", (e) => { downAt = { x: e.clientX, y: e.clientY }; anim = null; });
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return;
  const r = renderer.domElement.getBoundingClientRect();
  const m = pickAt(e.clientX - r.left, e.clientY - r.top);
  if (m && m.userData.info) select({ type: "room", label: m.userData.info.label });
  else if (!m) select(null);
});

/* =====================================================================
   Selection
   ===================================================================== */
let selection = null;

function selectedInfo() {
  if (!selection || !state) return null;
  if (selection.type === "room") return roomIndex.get(key(selection.label)) || null;
  const g = state.byPick.get(selection.pick);
  return g?.room ? roomIndex.get(g.room) || null : null;
}

function select(sel, { fly = true, updateUrl = true } = {}) {
  selection = sel;
  if (updateUrl) {
    const u = new URL(location.href);
    u.searchParams.delete("room"); u.searchParams.delete("group");
    if (sel?.type === "room") u.searchParams.set("room", sel.label);
    if (sel?.type === "group") u.searchParams.set("group", sel.pick);
    history.replaceState(null, "", u);
  }
  applySelection(fly);
}

function applySelection(fly) {
  if (selection?.type === "group" && !state?.byPick.has(selection.pick)) selection = null;
  if (selection?.type === "room" && !roomIndex.has(key(selection.label))) selection = null;

  const info = selectedInfo();
  let backups = [];
  if (selection?.type === "group") {
    backups = state.byPick.get(selection.pick).backups.map((b) => roomIndex.get(b)?.mesh);
  }
  setHighlight([info?.mesh], backups);
  renderDetail();
  renderList();

  if (fly && info) {
    if (floorMode !== "all" && String(info.floorId) !== floorMode) setFloor(info.floorId, { reframe: false });
    else if (floorMode === "all" && floorY(info.floorId) < (FLOORS.length - 1) * FLOOR_GAP) setFloor(info.floorId, { reframe: false });
    flyToRoom(info);
  }
}

/* =====================================================================
   Sidebar + detail panel
   ===================================================================== */
let filter = "all";
let query = "";

function groupChip(g) {
  const gi = state.groupInfo.get(g.pick);
  if (g.status === "picked") return `<span class="pill picked">Picked</span>`;
  if (gi?.conflict) return `<span class="pill conflict">Conflict</span>`;
  if (g.status === "planning") return `<span class="pill planning">Planning</span>`;
  return `<span class="pill waiting">Waiting</span>`;
}

function roomLine(g) {
  const b = g.backups.length ? ` · backups ${g.backups.map(esc).join(", ")}` : "";
  if (g.status === "picked") return `Room <b>${esc(g.room || "?")}</b>`;
  if (g.status === "planning" && g.room) return `Plans <b>${esc(g.room)}</b>${b}`;
  return g.backups.length ? `Eyeing ${g.backups.map(esc).join(", ")}` : "No plan yet";
}

function fmtTime(d) {
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function renderHeader() {
  document.title = state.title;
  $("#title").textContent = state.title;
  const when = state.updated ? new Date(state.updated) : source.fetchedAt;
  const fetched = source.fetchedAt ? source.fetchedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" }) : "";
  $("#updated").textContent = `Updated ${isNaN(when) ? state.updated : fmtTime(when)} · checked ${fetched}`;

  const sb = $("#sourceBadge");
  sb.hidden = false;
  sb.classList.toggle("fallback", source.fallback);
  sb.textContent = source.kind === "sheet" ? "● Live from Google Sheet" : source.fallback ? "⚠ Sheet unreachable, showing picks.json" : "Data: picks.json";
  sb.title = source.error || "";

  const wb = $("#warnBadge");
  const n = state.warnings.length;
  wb.hidden = !n;
  wb.textContent = `⚠ ${n} data warning${n === 1 ? "" : "s"}`;
  $("#warnList").innerHTML = state.warnings.map((w) => `<li>${esc(w)}</li>`).join("");
  if (!n) $("#warnList").hidden = true;
}

function renderClock() {
  const c = state.clock, el = $("#clock");
  el.classList.toggle("done", !c);
  if (!c) { el.innerHTML = `<div class="k">Lottery complete</div><div class="plan">Every group has picked.</div>`; return; }
  const gi = state.groupInfo.get(c.pick);
  let plan = c.room && c.status === "planning" ? `Plans <b>${esc(c.room)}</b>${roomIndex.get(c.room) ? ` (${KINDS[roomIndex.get(c.room).kind].name})` : ""}` : "No plan yet";
  if (c.backups.length) plan += ` · backups <b>${c.backups.map(esc).join(", ")}</b>`;
  if (gi?.conflict) plan += `<br>${gi.firstInLine ? "First in line; also wanted by" : "At risk: wanted by"} ${gi.rivals.map((r) => "#" + r.pick).join(", ")}`;
  el.innerHTML = `<div class="k">On the clock</div>
    <div class="who"><span class="num">#${c.pick}</span><span class="names">${c.members.map(esc).join(", ")}</span></div>
    <div class="plan">${plan}</div>`;
}

function renderLeft() {
  $("#roomsLeft").innerHTML = state.left
    .map((b) => `<div class="stat"><div class="n">${b.open}</div><div class="t">${b.name}</div><div class="p">${b.planned ? `${b.planned} planned` : ""}</div></div>`)
    .join("");
}

function matches(g) {
  const gi = state.groupInfo.get(g.pick);
  if (filter === "picked" && g.status !== "picked") return false;
  if (filter === "planning" && g.status !== "planning") return false;
  if (filter === "conflict" && !gi?.conflict) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return g.members.some((m) => m.toLowerCase().includes(q)) || g.room.toLowerCase().includes(q) ||
    g.backups.some((b) => b.toLowerCase().includes(q)) || `#${g.pick}` === q || String(g.pick) === q;
}

function renderList() {
  if (!state) return;
  const counts = {
    all: state.groups.length,
    picked: state.groups.filter((g) => g.status === "picked").length,
    planning: state.groups.filter((g) => g.status === "planning").length,
    conflict: state.groups.filter((g) => state.groupInfo.get(g.pick)?.conflict).length,
  };
  document.querySelectorAll("#filterChips button").forEach((b) => {
    const f = b.dataset.filter;
    b.classList.toggle("on", f === filter);
    b.innerHTML = `${{ all: "All", picked: "Picked", planning: "Planning", conflict: "Conflicts" }[f]}<span class="count">${counts[f]}</span>`;
  });
  const selPick = selection?.type === "group" ? selection.pick : null;
  const rows = state.groups.filter(matches).map((g) => {
    const cls = ["group", g.status, g === state.clock ? "clock-row" : "", g.pick === selPick ? "sel" : ""].join(" ");
    return `<li class="${cls}" data-pick="${g.pick}" tabindex="0">
      <span class="pk">${Number.isFinite(g.pick) ? g.pick : "?"}</span>
      <span class="mem">${g.members.map(esc).join(", ") || "<i>No names</i>"}</span>
      <span class="chip">${groupChip(g)}</span>
      <span class="rm">${roomLine(g)}</span>
    </li>`;
  });
  $("#groupList").innerHTML = rows.join("") || `<li class="none">No groups match.</li>`;
  const selRow = $("#groupList .sel");
  if (selRow) selRow.scrollIntoView({ block: "nearest" });
}

function holderLi(g, note) {
  return `<li data-pick="${g.pick}">
    <div class="top"><span class="pk">#${g.pick}</span>${note}</div>
    <div class="names">${g.members.map(esc).join(", ")}</div></li>`;
}

function roomSection(info) {
  const k = key(info.label);
  const kind = KINDS[info.kind];
  const st = state.roomStatus.get(k);
  const s = state.rooms.get(k) || { takenBy: [], planners: [], backupOf: [] };
  const floor = FLOORS.find((f) => f.id === info.floorId);
  const quirk = QUIRKY[info.label];
  const holders = [...s.takenBy.map((g) => [g, "picked"]), ...s.planners.map((g) => [g, "planning"])].sort((a, b) => a[0].pick - b[0].pick);
  const items = holders.map(([g, how]) => {
    if (how === "picked") return holderLi(g, `<span class="pill taken">Picked</span>`);
    const gi = state.groupInfo.get(g.pick);
    if (gi?.conflict) return holderLi(g, gi.firstInLine ? `<span class="pill first">Planning · 1st in line</span>` : `<span class="pill risk">Planning · at risk</span>`);
    return holderLi(g, `<span class="pill planned">Planning</span>`);
  }).join("");
  const backupOf = s.backupOf.slice().sort((a, b) => a.pick - b.pick);
  return `
    <h3>${esc(info.label)}</h3>
    <span class="pill ${st}">${STATUS_LABEL[st]}</span>
    <dl class="meta">
      <dt>Floor</dt><dd>${esc(floor?.name || info.floorId)}</dd>
      <dt>Type</dt><dd>${esc(kind.name)}</dd>
      <dt>Capacity</dt><dd>${kind.cap || "—"}</dd>
    </dl>
    ${quirk ? `<div class="quirk">${esc(quirk)}</div>` : ""}
    ${kind.pickable ? `<h4>Groups (pick order)</h4>${items ? `<ul class="holders">${items}</ul>` : `<p class="empty">Nobody has claimed this room yet.</p>`}` : `<p class="empty">Not part of the room pick.</p>`}
    ${backupOf.length ? `<h4>Backup for</h4><ul class="holders">${backupOf.map((g) => holderLi(g, groupChip(g))).join("")}</ul>` : ""}`;
}

function renderDetail() {
  const el = $("#detail");
  if (!selection || !state) { el.hidden = true; return; }
  let html = `<button class="close" aria-label="Close">×</button>`;
  if (selection.type === "group") {
    const g = state.byPick.get(selection.pick);
    const gi = state.groupInfo.get(g.pick);
    html += `<div class="eyebrow">Pick #${g.pick}${g === state.clock ? " · On the clock" : ""}</div>
      <h3 style="font-family:var(--font);font-size:19px">${g.members.map(esc).join(", ")}</h3>
      <div style="margin-top:8px">${groupChip(g)}</div>
      <dl class="meta">
        <dt>${g.status === "picked" ? "Room" : "Plan"}</dt><dd>${esc(g.room || "None yet")}</dd>
        <dt>Backups</dt><dd>${g.backups.length ? g.backups.map(esc).join(", ") : "—"}</dd>
        <dt>People</dt><dd>${g.members.length}</dd>
      </dl>
      ${gi?.conflict ? `<div class="quirk">${gi.firstInLine ? "First in line for this room. Also wanted by" : "At risk: this room is also wanted by"} ${gi.rivals.map((r) => `#${r.pick}${r.status === "picked" ? " (already picked)" : ""}`).join(", ")}.</div>` : ""}`;
    const info = g.room ? roomIndex.get(g.room) : null;
    if (info) html += `<hr class="sep"><h4>Room</h4>${roomSection(info)}`;
  } else {
    html += roomSection(roomIndex.get(key(selection.label)));
  }
  el.innerHTML = html;
  el.hidden = false;
  el.scrollTop = 0;
}

function applyState() {
  $("#loading")?.remove();
  renderHeader();
  renderClock();
  renderLeft();
  applyColors();
  applySelection(false);
}

/* =====================================================================
   UI wiring
   ===================================================================== */
$("#floorSeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setFloor(b.dataset.floor); });
$("#colorSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  colorMode = b.dataset.color;
  document.querySelectorAll("#colorSeg button").forEach((x) => x.classList.toggle("on", x === b));
  applyColors();
});
$("#viewSeg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setView(b.dataset.view); });
$("#filterChips").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { filter = b.dataset.filter; renderList(); } });
$("#search").addEventListener("input", (e) => { query = e.target.value.trim(); renderList(); });
$("#groupList").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-pick]"); if (li) select({ type: "group", pick: Number(li.dataset.pick) });
});
$("#groupList").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const li = e.target.closest("li[data-pick]"); if (li) select({ type: "group", pick: Number(li.dataset.pick) });
});
$("#clock").addEventListener("click", () => { if (state?.clock) select({ type: "group", pick: state.clock.pick }); });
$("#warnBadge").addEventListener("click", () => { $("#warnList").hidden = !$("#warnList").hidden; });
$("#detail").addEventListener("click", (e) => {
  if (e.target.closest(".close")) return select(null);
  const li = e.target.closest("li[data-pick]");
  if (li) select({ type: "group", pick: Number(li.dataset.pick) });
});
window.addEventListener("keydown", (e) => { if (e.key === "Escape" && selection) select(null); });

/* =====================================================================
   Boot
   ===================================================================== */
buildScene();
new ResizeObserver(resize).observe(stage);
resize();
setFloor("all", { reframe: false });
frameFloor(true);
renderLegend();
requestAnimationFrame(tick);

await refresh();

// Deep links: ?room=146A or ?group=6
const params = new URLSearchParams(location.search);
if (params.get("group")) select({ type: "group", pick: Number(params.get("group")) }, { updateUrl: false });
else if (params.get("room")) {
  const info = roomIndex.get(key(params.get("room")));
  if (info) select({ type: "room", label: info.label }, { updateUrl: false });
  else console.warn(`Deep link: room "${params.get("room")}" not found`);
}

// handy for debugging from the console
window.duncan = { get state() { return state; }, parseCSV, csvToData, select, setFloor, setView };
