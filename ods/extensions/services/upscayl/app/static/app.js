const byId = (id) => document.getElementById(id);

// Uploads above this are refused by the dashboard proxy (client_max_body_size).
const MAX_UPLOAD_BYTES = 29 * 1024 * 1024;
const POLL_MS = 2000;
// A long job survives brief network drops; its result stays on the server.
const MAX_POLL_FAILURES = 5;

const MAX_RESULTS = 12;

const TOOLS = {
  "kandinsky-sr": { prefix: "ksr", takesImage: true, usesHost: false, title: "Drop a picture here to enhance it", empty: "It comes back larger, with fine detail redrawn. You can compare it with the original." },
  upscayl: { prefix: "u", takesImage: true, usesHost: true, title: "Drop a picture here to upscale it", empty: "Fast, and best for sharp lines and illustrations." },
  kandinsky: { prefix: "k", takesImage: false, usesHost: true, title: "Describe a picture to generate it", empty: "" },
  h3: { prefix: "v", takesImage: false, usesHost: false, title: "Describe a video to make it", empty: "A short clip with matching sound, made on a Google Colab GPU." },
};
const tabFor = (name) => byId(`tab-${name}`);
const panelFor = (name) => byId(`panel-${name}`);

let activeTool = "kandinsky-sr";
let job = null; // { source, startedAt } while a job runs
const results = []; // newest first: { url, source, filename, caption }
let result = null; // the one on the table
let showSource = false; // the chosen image is shown instead of the last result
let hostReady = null; // null until the first check finishes
let hostTools = {};
let srStatus = null; // null while unknown
const sources = { upscayl: null, "kandinsky-sr": null }; // { file, url, width, height }

/* ---------- small helpers ---------- */

function showError(message) {
  byId("error-banner").textContent = message;
  byId("error-banner").classList.add("visible");
}

function clearError() {
  byId("error-banner").textContent = "";
  byId("error-banner").classList.remove("visible");
}

function releaseUrl(url) {
  const inUse = [...results.flatMap((r) => [r.url, r.source?.url]), job?.source?.url, ...Object.values(sources).map((s) => s?.url)];
  if (url && !inUse.includes(url)) URL.revokeObjectURL(url);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

function cleanErrorText(raw, status) {
  if (!raw) return `Request failed (HTTP ${status})`;
  if (raw.includes("<!DOCTYPE html") || raw.includes("<html")) {
    const m = raw.match(/<title>([^<]+)<\/title>/i);
    return m ? m[1].trim() : `Server error (HTTP ${status})`;
  }
  return raw;
}

/* ---------- stage ---------- */

function renderStage() {
  const source = job ? job.source : sources[activeTool];
  const showResult = !job && result && !showSource;
  const image = showResult ? result.url : source?.url;
  const comparing = Boolean(showResult && result.source?.url);

  byId("empty-title").textContent = TOOLS[activeTool].title;
  byId("empty-text").textContent = TOOLS[activeTool].empty;
  byId("empty-pick").classList.toggle("hidden", !TOOLS[activeTool].takesImage);
  byId("empty-state").classList.toggle("hidden", Boolean(image || job));
  byId("progress-card").classList.toggle("hidden", !job);

  const viewer = byId("viewer");
  viewer.classList.toggle("hidden", !image);
  viewer.classList.toggle("pending", Boolean(job));
  viewer.classList.toggle("comparing", comparing);
  const video = byId("main-video");
  const showVideo = Boolean(showResult && result.video);
  video.classList.toggle("hidden", !showVideo);
  byId("main-img").classList.toggle("hidden", showVideo);
  if (!showVideo) video.pause();
  if (showVideo) {
    if (video.src !== image) video.src = image;
  } else if (image) {
    if (byId("main-img").src !== image) byId("main-img").src = image;
    byId("main-img").alt = showResult ? "Result" : "Source image";
  }
  if (comparing && byId("before-img").src !== result.source.url) byId("before-img").src = result.source.url;
  if (!showResult) setActualSize(false);

  byId("download-link").classList.toggle("hidden", !showResult);
  byId("zoom-btn").classList.toggle("hidden", !showResult || showVideo);
  if (showResult) {
    byId("download-link").href = result.url;
    byId("download-link").download = result.filename;
  }

  let caption = "";
  if (showResult) caption = result.caption;
  else if (source && !job) caption = source.width ? `Original, ${source.width} × ${source.height}` : "Original";
  byId("stage-meta").textContent = caption;
  byId("caption").classList.toggle("hidden", !caption);
  renderHistory(showResult);
}

function renderHistory(showResult) {
  byId("history").classList.toggle("hidden", !results.length);
  byId("table").classList.toggle("has-history", results.length > 0);
  byId("history").replaceChildren(...results.map((entry) => {
    const button = document.createElement("button");
    const thumb = document.createElement(entry.video ? "video" : "img");
    thumb.src = entry.url;
    if (entry.video) thumb.muted = true;
    else thumb.alt = "";
    button.type = "button";
    button.setAttribute("aria-label", `${entry.filename}, ${entry.caption}`);
    button.setAttribute("aria-current", String(showResult && entry === result));
    button.append(thumb);
    button.addEventListener("click", () => {
      result = entry;
      showSource = false;
      setActualSize(false);
      setComparePosition(50);
      renderStage();
    });
    return button;
  }));
}

function setActualSize(on) {
  byId("viewer").classList.toggle("actual", on);
  byId("zoom-btn").setAttribute("aria-pressed", String(on));
  byId("zoom-btn").textContent = on ? "Fit to view" : "Actual size";
}

function setComparePosition(value) {
  byId("compare-range").value = String(value);
  byId("viewer").style.setProperty("--pos", `${value}%`);
}

byId("compare-range").addEventListener("input", (e) => setComparePosition(e.target.value));
byId("zoom-btn").addEventListener("click", () => setActualSize(byId("zoom-btn").getAttribute("aria-pressed") !== "true"));
byId("empty-pick").addEventListener("click", () => byId(`${TOOLS[activeTool].prefix}-file`).click());

/* ---------- controls ---------- */

// Why the tool cannot run right now, or "" when it can.
function blockedReason(name) {
  if (job) return "A job is already running.";
  if (TOOLS[name].usesHost && hostReady === false) return "Your home PC is offline.";
  if (TOOLS[name].usesHost && hostTools[name] === false) return "This tool is not installed on your home PC.";
  if (name === "kandinsky-sr" && colabLeaving()) return "Switching GPUs after stopping Colab. This takes about a minute.";
  if (name === "kandinsky-sr" && srStatus?.backend === "offline") return "No GPU is online. Start one from the GPU menu.";
  if (TOOLS[name].takesImage && !sources[name]) return "Choose an image first.";
  if (name === "h3") return videoBlockedReason();
  return "";
}

function renderControls() {
  for (const [name, tool] of Object.entries(TOOLS)) {
    const reason = blockedReason(name);
    byId(`${tool.prefix}-submit`).disabled = Boolean(reason);
    // Only say what the page does not already show: a running job, an empty
    // image slot and an offline host are all visible.
    byId(`${tool.prefix}-note`).textContent = job || (tool.takesImage && !sources[name] && reason.startsWith("Choose")) || (tool.usesHost && hostReady === false) ? "" : reason || (name === "h3" ? videoCost() : "");

    if (tool.usesHost) panelFor(name).querySelector("[data-host-notice]").classList.toggle("hidden", hostReady !== false);
    if (tool.takesImage) {
      const source = sources[name];
      const scale = Number(byId(`${tool.prefix}-scale`).value);
      byId(`${tool.prefix}-output`).textContent = source?.width ? `${source.width * scale} × ${source.height * scale}` : "";
    }
  }
}

function render() {
  renderStage();
  renderControls();
}

function selectTool(name) {
  activeTool = name;
  for (const key of Object.keys(TOOLS)) {
    const selected = key === name;
    tabFor(key).classList.toggle("active", selected);
    tabFor(key).setAttribute("aria-selected", String(selected));
    tabFor(key).tabIndex = selected ? 0 : -1;
    panelFor(key).classList.toggle("hidden", !selected);
  }
  clearError();
  render();
  renderMachines();
}

const toolNames = Object.keys(TOOLS);
toolNames.forEach((name, index) => {
  tabFor(name).addEventListener("click", () => selectTool(name));
  tabFor(name).addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = toolNames[(index + step + toolNames.length) % toolNames.length];
    selectTool(next);
    tabFor(next).focus();
  });
});

document.querySelectorAll(".segments").forEach((group) => {
  const buttons = [...group.querySelectorAll("button")];
  const mark = (active) => buttons.forEach((b) => {
    b.classList.toggle("active", b === active);
    b.setAttribute("aria-pressed", String(b === active));
  });
  mark(group.querySelector(".active"));
  buttons.forEach((btn) => btn.addEventListener("click", () => {
    mark(btn);
    byId(group.dataset.target).value = btn.dataset.value;
    renderControls();
  }));
});

for (const id of ["k-width", "k-height"]) {
  for (let v = 512; v <= 1024; v += 64) byId(id).add(new Option(String(v), String(v), v === 768, v === 768));
}

function syncCreativity() {
  const input = byId("ksr-creativity");
  const value = Number(input.value);
  const words = value <= 2 ? "Faithful" : value <= 5 ? "Balanced" : "Creative";
  byId("ksr-creativity-val").textContent = `${words}, ${value} of 8`;
  input.style.setProperty("--fill", `${(value / 8) * 100}%`);
}
byId("ksr-creativity").addEventListener("input", syncCreativity);
syncCreativity();

/* ---------- source image ---------- */

function readSize(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    // Formats this browser cannot show (HEIC, for example) may still be accepted.
    img.onerror = () => resolve({});
    img.src = url;
  });
}

async function chooseImage(name, file) {
  if (!file) return;
  clearError();
  if (file.type && !file.type.startsWith("image/")) { showError("That file is not an image."); return; }
  if (file.size > MAX_UPLOAD_BYTES) { showError(`That image is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_UPLOAD_BYTES)}.`); return; }

  const previous = sources[name];
  const source = { file, url: URL.createObjectURL(file) };
  sources[name] = source;
  showSource = true;
  releaseUrl(previous?.url);

  const zone = byId(`${TOOLS[name].prefix}-dropzone`);
  zone.classList.add("has-file");
  zone.querySelector(".thumb").src = source.url;
  zone.querySelector(".file-name").textContent = file.name || "Pasted image";
  zone.querySelector(".file-dims").textContent = formatBytes(file.size);
  render();

  Object.assign(source, await readSize(source.url));
  if (sources[name] !== source) return;
  zone.querySelector(".file-dims").textContent = source.width
    ? `${source.width} × ${source.height}, ${formatBytes(file.size)}`
    : `${formatBytes(file.size)}, no preview here`;
  render();
}

for (const [name, tool] of Object.entries(TOOLS)) {
  if (!tool.takesImage) continue;
  byId(`${tool.prefix}-file`).addEventListener("change", (e) => {
    void chooseImage(name, e.target.files[0]);
    e.target.value = ""; // choosing the same file again must still fire
  });
}

const hasFiles = (transfer) => [...(transfer?.types || [])].includes("Files");
function markDrag(on) {
  byId("stage").classList.toggle("dragover", on);
  if (TOOLS[activeTool].takesImage) byId(`${TOOLS[activeTool].prefix}-dropzone`).classList.toggle("dragover", on);
}
document.addEventListener("dragover", (e) => {
  if (!hasFiles(e.dataTransfer)) return;
  e.preventDefault(); // otherwise the browser opens the file
  if (TOOLS[activeTool].takesImage && !job) markDrag(true);
});
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) markDrag(false); });
document.addEventListener("drop", (e) => {
  if (!hasFiles(e.dataTransfer)) return;
  e.preventDefault();
  markDrag(false);
  if (TOOLS[activeTool].takesImage && !job) void chooseImage(activeTool, e.dataTransfer.files[0]);
});
document.addEventListener("paste", (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/"));
  if (!file || !TOOLS[activeTool].takesImage || job) return;
  e.preventDefault();
  void chooseImage(activeTool, file);
});

/* ---------- compute status ---------- */

let colab = null; // this server's own Colab control; null while unknown
let h3 = null; // the Colab machine for Video; null while unknown

const machineBusyHere = () => Boolean(job) && srStatus?.backend === "colab";
const colabOnline = () => srStatus?.remote_online && srStatus.remote_provider === "colab";
// The proxy still lists the worker that was just stopped, so jobs would be lost.
const colabLeaving = () => colab?.phase === "stopping" || (colabOnline() && colab?.phase === "off" && colab.just_stopped);
const kaggleOnline = () => srStatus?.remote_online && srStatus.remote_provider !== "colab";

// Colab's own balance when signed in, otherwise the figure saved by hand.
function readBalance() {
  const saved = srStatus?.colab_cu;
  const total = Number(saved?.total || 600);
  if (colab?.usage) return { available: colab.usage.available, total, rate: colab.usage.rate || Number(saved?.rate_per_hr || 0), live: true };
  if (typeof saved?.available === "number") return { available: saved.available, total, rate: Number(saved.rate_per_hr || 0), live: false };
  return null;
}

function renderBalance() {
  const balance = readBalance();
  byId("cu-balance").classList.toggle("hidden", !balance);
  if (!balance) return;
  const hours = balance.rate ? `, about ${Math.round(balance.available / balance.rate)} hours` : "";
  byId("cu-balance-val").textContent = `${balance.available.toFixed(2)} compute units left${hours}`;
  byId("cu-edit-btn").classList.toggle("hidden", balance.live || !byId("cu-form").classList.contains("hidden"));
  const pct = Math.max(0, Math.min(100, (balance.available / balance.total) * 100));
  byId("cu-bar-fill").style.width = `${pct}%`;
  byId("cu-bar-fill").className = pct < 20 ? "low" : "";
}

function describeColab() {
  if (!colab) return { dot: "", text: "Status unavailable." };
  const cost = `Uses about ${readBalance()?.rate || 4} compute units an hour and stops after ${colab.idle_minutes} idle minutes.`;
  if (colab.phase === "off" && h3 && h3.phase !== "off") return { dot: "", text: "Not available while Video is using Colab." };
  if (colab.phase === "starting") return { dot: "wait", text: `Starting, ${formatClock(colab.elapsed)}. Loading the model can take several minutes.`, action: "Cancel" };
  if (colab.phase === "stopping") return { dot: "wait", text: "Stopping…", action: "Stopping…", disabled: true };
  if (colab.phase === "ready") return { dot: "good", text: `Running for ${formatClock(colab.elapsed)}. ${cost}`, action: "Stop Colab", disabled: machineBusyHere() };
  if (colabLeaving()) return { dot: "wait", text: "Stopped. Switching to another GPU, which takes about a minute." };
  if (colabOnline()) return { dot: "good", text: "Running. It was started outside this page, so stop it in Colab." };
  if (colab.missing.length) return { dot: "", text: "Needs a one-time setup before it can start from here.", setup: true };
  return { dot: "", text: `${colab.notice || "Off."} ${cost}`, action: "Start Colab" };
}

function renderColab() {
  const view = describeColab();
  byId("colab-title").textContent = `Google Colab, ${colab?.gpu || "GPU"}`;
  byId("colab-dot").className = `dot ${view.dot}`;
  byId("colab-text").textContent = view.text;
  byId("colab-btn").classList.toggle("hidden", !view.action);
  byId("colab-btn").textContent = view.action || "";
  byId("colab-btn").disabled = Boolean(view.disabled);
  byId("colab-setup").classList.toggle("hidden", !view.setup);
  for (const step of document.querySelectorAll("[data-step]")) step.classList.toggle("done", !colab?.missing.includes(step.dataset.step));
  const error = colab?.error || colab?.usage_error || "";
  byId("colab-error").textContent = error;
  byId("colab-error").classList.toggle("hidden", !error);
  renderBalance();
}

function describeHome() {
  const enhance = srStatus?.local_online;
  if (!srStatus && hostReady === null) return ["", "Checking…"];
  if (enhance && hostReady) return ["good", "Ready for all three tools."];
  if (enhance) return ["wait", "Ready for Enhance. The service for Upscale and Generate is not reachable."];
  if (hostReady) return ["wait", "Ready for Upscale and Generate. Enhance is not reachable."];
  return ["bad", "Not reachable."];
}

function describeVideo() {
  if (!h3) return { dot: "", text: "Status unavailable." };
  if (h3.phase === "starting") return { dot: "wait", text: `Starting, ${formatClock(h3.elapsed)}. ${h3.job?.phase || ""}`, stop: "Cancel" };
  if (h3.phase === "stopping") return { dot: "wait", text: "Stopping…" };
  if (h3.phase === "ready") return { dot: "good", text: `Running for ${formatClock(h3.elapsed)}. Stops after ${h3.idle_minutes} idle minutes.`, stop: "Stop" };
  if (h3.missing.length) return { dot: "", text: "Needs a one-time setup before it can make videos.", setup: true };
  return { dot: "", text: `${h3.notice || "Off."} Starts when you make a video.` };
}

function renderVideoMachine() {
  const view = describeVideo();
  byId("h3-dot").className = `dot ${view.dot}`;
  byId("h3-text").textContent = view.text;
  byId("h3-stop").classList.toggle("hidden", !view.stop);
  byId("h3-stop").textContent = view.stop || "Stop";
  byId("h3-setup").classList.toggle("hidden", !view.setup);
  for (const step of document.querySelectorAll("[data-h3-step]")) step.classList.toggle("done", !h3?.missing.includes(step.dataset.h3Step));
  byId("h3-error").textContent = h3?.error || "";
  byId("h3-error").classList.toggle("hidden", !h3?.error);
}

function videoBlockedReason() {
  if (!h3) return "The video service is not answering.";
  if (h3.missing.length) return "Video needs a one-time setup. Open the GPU menu for the steps.";
  if (colab && colab.phase !== "off") return "Enhance is using Colab. Stop it in the GPU menu first.";
  if (h3.phase === "stopping") return "The video machine is stopping. This takes a few seconds.";
  return "";
}

function videoCost() {
  const quick = byId("v-seconds").value === "2" || byId("v-size").value === "small";
  const start = h3?.phase === "ready" ? "" : " Starting Colab first adds a few more.";
  return `Takes about ${quick ? "2 to 4" : "7"} minutes and uses compute units.${start}`;
}

function describeActive() {
  if (activeTool === "h3") {
    if (!h3) return ["", "Video status unavailable"];
    if (h3.phase === "starting") return ["wait", `Colab starting, ${formatClock(h3.elapsed)}`];
    if (h3.phase === "stopping") return ["wait", "Colab stopping"];
    return h3.phase === "ready" ? ["good", "Colab L4"] : ["", "Colab off"];
  }
  if (TOOLS[activeTool].usesHost) return hostReady ? ["good", "Home PC"] : hostReady === null ? ["", "Checking GPUs…"] : ["bad", "Home PC offline"];
  if (colab?.phase === "starting") return ["wait", `Colab starting, ${formatClock(colab.elapsed)}`];
  if (colabLeaving()) return ["wait", "Switching GPUs"];
  if (srStatus?.waking) return ["wait", "Kaggle starting"];
  if (!srStatus) return ["", "GPU status unavailable"];
  if (srStatus.backend === "offline") return ["bad", "No GPU online"];
  const name = srStatus.backend === "rtx3060" ? "Home PC" : srStatus.label;
  return srStatus.busy ? ["wait", `${name}, busy`] : ["good", name];
}

function renderMachines() {
  const [activeDot, activeText] = describeActive();
  byId("gpu-dot").className = `dot ${activeDot}`;
  byId("gpu-text").textContent = activeText;
  const [homeDot, homeText] = describeHome();
  byId("home-dot").className = `dot ${homeDot}`;
  byId("home-text").textContent = homeText;
  renderColab();
  renderVideoMachine();

  const waking = Boolean(srStatus?.waking);
  byId("kaggle-dot").className = `dot ${kaggleOnline() ? "good" : waking ? "wait" : ""}`;
  byId("kaggle-text").textContent = !srStatus ? "Status unavailable." : kaggleOnline() ? "Running." : waking ? "Starting…" : "Off.";
  byId("wake-kaggle-btn").classList.toggle("hidden", !srStatus?.wake_available || kaggleOnline() || waking);
  renderRemoteMetrics(srStatus?.remote_resources, srStatus?.remote_history);
}

function toggleGpuPanel(open) {
  byId("gpu-panel").classList.toggle("hidden", !open);
  byId("gpu-toggle").setAttribute("aria-expanded", String(open));
}
byId("gpu-toggle").addEventListener("click", () => toggleGpuPanel(byId("gpu-panel").classList.contains("hidden")));
document.addEventListener("pointerdown", (e) => { if (!byId("gpu").contains(e.target)) toggleGpuPanel(false); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || byId("gpu-panel").classList.contains("hidden")) return;
  toggleGpuPanel(false);
  byId("gpu-toggle").focus();
});

let colabTimer = 0;
async function refreshColab(path = "status", options = {}) {
  clearTimeout(colabTimer);
  try {
    const res = await fetch(`colab/${path}`, options);
    if (res.ok) colab = await res.json();
    else if (path === "status") colab = null;
    else throw new Error(cleanErrorText(await res.text(), res.status));
  } catch (err) {
    if (path === "status") colab = null;
    else showError(`Colab did not respond as expected. ${err.message}`);
  }
  renderMachines();
  renderControls();
  const changing = colab && ["starting", "stopping"].includes(colab.phase);
  colabTimer = setTimeout(() => void refreshColab(), changing ? 3000 : 10000);
}

byId("colab-btn").addEventListener("click", async () => {
  clearError();
  const starting = colab.phase === "off";
  byId("colab-btn").disabled = true;
  byId("colab-btn").textContent = starting ? "Starting…" : "Stopping…";
  await refreshColab(starting ? "start" : "stop", { method: "POST" });
  void refreshSrStatus();
});

let h3Timer = 0;
async function refreshVideo(path = "status", options = {}) {
  clearTimeout(h3Timer);
  try {
    const res = await fetch(`h3/${path}`, options);
    h3 = res.ok ? await res.json() : null;
  } catch {
    h3 = null;
  }
  renderMachines();
  renderControls();
  const changing = h3 && ["starting", "stopping"].includes(h3.phase);
  h3Timer = setTimeout(() => void refreshVideo(), changing ? 3000 : 10000);
}

byId("h3-stop").addEventListener("click", async () => {
  byId("h3-stop").disabled = true;
  await refreshVideo("stop", { method: "POST" });
  byId("h3-stop").disabled = false;
});

function toggleBalanceForm(open) {
  byId("cu-form").classList.toggle("hidden", !open);
  renderBalance();
  if (!open) return;
  byId("cu-input").value = readBalance().available.toFixed(2);
  byId("cu-input").select();
}
byId("cu-edit-btn").addEventListener("click", () => toggleBalanceForm(true));
byId("cu-cancel").addEventListener("click", () => toggleBalanceForm(false));
byId("cu-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearError();
  try {
    const res = await fetch("kandinsky-sr/colab-cu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ available: Number(byId("cu-input").value) }),
    });
    if (!res.ok) throw new Error(cleanErrorText(await res.text(), res.status));
    srStatus.colab_cu = (await res.json()).colab_cu;
    toggleBalanceForm(false);
  } catch (err) {
    showError(`Could not update the balance. ${err.message}`);
  }
});

const cuMetricsGrid = document.getElementById("cu-metrics-grid");
const mRamVal = document.getElementById("m-ram-val");
const mVramVal = document.getElementById("m-vram-val");
const mDiskVal = document.getElementById("m-disk-val");
const mRamSvg = document.getElementById("m-ram-svg");
const mVramSvg = document.getElementById("m-vram-svg");
const mDiskSvg = document.getElementById("m-disk-svg");

function sparkColor(pct) {
  return pct >= 90 ? "#f19a91" : "#b4b6b9";
}

function drawSparkline(svgEl, values, fallbackPct) {
  if (!svgEl) return;
  const pts = (values || []).filter((v) => typeof v === "number" && Number.isFinite(v));
  const series = pts.length >= 2 ? pts : (typeof fallbackPct === "number" ? [fallbackPct, fallbackPct] : []);
  if (series.length === 0) {
    svgEl.innerHTML = "";
    return;
  }
  const w = 120;
  const h = 36;
  const padY = 4;
  const step = series.length > 1 ? w / (series.length - 1) : w;
  const coords = series.map((v, i) => {
    const clamped = Math.max(0, Math.min(100, v));
    const x = (i * step).toFixed(1);
    const y = (h - padY - (clamped / 100) * (h - padY * 2)).toFixed(1);
    return `${x},${y}`;
  });
  const latest = series[series.length - 1];
  const color = sparkColor(latest);
  const poly = coords.join(" ");
  const area = `0,${h} ${poly} ${w},${h}`;
  svgEl.innerHTML =
    `<polygon points="${area}" fill="${color}" fill-opacity="0.12"></polygon>` +
    `<polyline points="${poly}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"></polyline>`;
}

function fmtGbPair(used, total) {
  if (typeof used !== "number" || typeof total !== "number" || total <= 0) return "—";
  return `${used.toFixed(1)} / ${total.toFixed(1)} GB`;
}

function renderRemoteMetrics(res, history) {
  if (!cuMetricsGrid) return;
  if (!res) {
    cuMetricsGrid.classList.add("hidden");
    return;
  }
  cuMetricsGrid.classList.remove("hidden");
  mRamVal.textContent = fmtGbPair(res.ram_used_gb, res.ram_total_gb);
  mVramVal.textContent = fmtGbPair(res.vram_used_gb, res.vram_total_gb);
  mDiskVal.textContent = fmtGbPair(res.disk_used_gb, res.disk_total_gb);
  const hist = Array.isArray(history) ? history : [];
  drawSparkline(mRamSvg, hist.map((p) => p.ram_pct), res.ram_pct);
  drawSparkline(mVramSvg, hist.map((p) => p.vram_pct), res.vram_pct);
  drawSparkline(mDiskSvg, hist.map((p) => p.disk_pct), res.disk_pct);
}

async function refreshSrStatus() {
  try {
    const res = await fetch("kandinsky-sr/status");
    srStatus = res.ok ? await res.json() : null;
  } catch {
    srStatus = null; // unknown is not the same as offline: jobs may still run
  }
  renderMachines();
  renderControls();
}

byId("wake-kaggle-btn").addEventListener("click", async (e) => {
  clearError();
  e.target.disabled = true;
  e.target.textContent = "Starting…";
  try {
    const res = await fetch("kandinsky-sr/wake", { method: "POST" });
    if (!res.ok) throw new Error(cleanErrorText(await res.text(), res.status));
  } catch (err) {
    showError(`Could not start Kaggle. ${err.message}`);
  }
  e.target.disabled = false;
  e.target.textContent = "Start Kaggle";
  await refreshSrStatus();
});

async function refreshHost() {
  try {
    const res = await fetch("tools");
    hostReady = res.ok;
    hostTools = res.ok ? parseTools(await res.json()) : {};
  } catch {
    hostReady = false;
    hostTools = {};
  }
  renderControls();
  renderMachines();
  if (hostReady) await loadModels();
}

let modelsLoaded = false;
async function loadModels() {
  if (modelsLoaded) return;
  const res = await fetch("models");
  if (!res.ok) return; // the default model stays selected
  const data = await res.json();
  const names = (Array.isArray(data) ? data : data?.models || []).map((m) => (typeof m === "string" ? m : m?.name || m?.id)).filter(Boolean);
  if (!names.length) return;
  byId("u-model").replaceChildren(...names.map((n) => new Option(n, n, false, n === "upscayl-standard-4x")));
  modelsLoaded = true;
}

document.querySelectorAll("[data-host-retry]").forEach((btn) => btn.addEventListener("click", async () => {
  btn.disabled = true;
  await refreshHost();
  btn.disabled = false;
}));

function parseTools(data) {
  const availability = {};
  const list = Array.isArray(data) ? data : (Array.isArray(data?.tools) ? data.tools : null);
  if (list) {
    for (const item of list) {
      const id = item?.name || item?.id;
      if (id) availability[id] = Boolean(item.available);
    }
  } else if (data && typeof data === "object") {
    for (const [key, val] of Object.entries(data)) {
      availability[key] = typeof val === "boolean" ? val : Boolean(val?.available);
    }
  }
  return availability;
}

/* ---------- jobs ---------- */

function setProgress(phase, pct = null) {
  if (byId("progress-phase").textContent !== phase) byId("progress-phase").textContent = phase;
  const fill = byId("progress-fill");
  fill.classList.toggle("indeterminate", pct === null);
  fill.style.width = pct === null ? "" : `${pct}%`;
}

function sendWithProgress(url, body, contentType, onUploadProgress, onUploadComplete) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.responseType = "blob";
    if (contentType) xhr.setRequestHeader("content-type", contentType);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onUploadProgress) {
        onUploadProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.upload.onload = () => {
      if (onUploadComplete) onUploadComplete();
    };
    xhr.onerror = () => reject(new Error("Network error while contacting server."));
    xhr.ontimeout = () => reject(new Error("Request timed out."));
    xhr.onload = async () => {
      const headers = new Headers();
      const rawHeaders = xhr.getAllResponseHeaders().trim().split(/[\r\n]+/);
      for (const line of rawHeaders) {
        const idx = line.indexOf(":");
        if (idx > 0) headers.append(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ blob: xhr.response, headers });
      } else {
        let msg = `HTTP ${xhr.status}`;
        try {
          const text = await xhr.response.text();
          try {
            const parsed = JSON.parse(text);
            msg = typeof parsed?.detail === "string" ? parsed.detail : (text || msg);
          } catch {
            msg = text || msg;
          }
        } catch {
          // ignore
        }
        reject(new Error(msg));
      }
    };
    xhr.send(body);
  });
}

function srBackendLabel(backend) {
  if (backend === "local") return "Home PC";
  // The job only says "remote"; the live status knows which cloud that is.
  return ["colab", "kaggle"].includes(srStatus?.backend) ? srStatus.label : "Cloud GPU";
}

const upload = (url, body, contentType, next) => sendWithProgress(url, body, contentType,
  (pct) => setProgress(`Uploading ${pct}%`, pct), () => setProgress(next));

// Runs one job from click to result. `work` returns { blob, width, height, gpu, notes }.
async function runJob({ source = null, filename, gpu, work }) {
  clearError();
  job = { source, startedAt: Date.now() };
  setProgress("Starting…");
  byId("progress-gpu").textContent = gpu;
  byId("progress-time").textContent = "0s";
  render();
  if (window.innerWidth <= 760) byId("table").scrollIntoView({ block: "start" });

  const clock = setInterval(() => {
    byId("progress-time").textContent = formatClock(Math.floor((Date.now() - job.startedAt) / 1000));
  }, 500);
  try {
    const done = await work();
    const seconds = Math.round((Date.now() - job.startedAt) / 1000);
    const size = done.width && done.height ? `${done.width} × ${done.height}, ` : "";
    result = {
      url: URL.createObjectURL(done.blob),
      source,
      filename,
      video: Boolean(done.video),
      caption: [`${size}made in ${formatClock(seconds)} on ${done.gpu}`, ...(done.notes || [])].join(". "),
    };
    results.unshift(result);
    for (const old of results.splice(MAX_RESULTS)) [old.url, old.source?.url].forEach(releaseUrl);
    showSource = false;
    setComparePosition(50);
  } catch (err) {
    showError(cleanErrorText(err.message, 500));
  } finally {
    clearInterval(clock);
    job = null;
    render();
  }
  void refreshSrStatus();
}

const outputName = (source, suffix) => `${(source.file.name || "image").replace(/\.[^.]+$/, "")}-${suffix}.png`;

async function hostResult(url, body, contentType, phase) {
  const { blob, headers } = await upload(url, body, contentType, phase);
  const offload = headers.get("x-qwen-offload");
  return {
    blob, width: headers.get("x-output-width"), height: headers.get("x-output-height"),
    gpu: "Home PC", notes: offload ? [`Qwen: ${offload}`] : [],
  };
}

panelFor("upscayl").addEventListener("submit", (e) => {
  e.preventDefault();
  const source = sources.upscayl;
  const form = new FormData();
  form.append("file", source.file, source.file.name || "image.png");
  form.append("model", byId("u-model").value);
  form.append("scale", byId("u-scale").value);
  void runJob({
    source, filename: outputName(source, "upscaled"), gpu: "Home PC",
    work: () => hostResult("upscale", form, null, "Upscaling…"),
  });
});

panelFor("kandinsky").addEventListener("submit", (e) => {
  e.preventDefault();
  const payload = {
    prompt: byId("k-prompt").value,
    negative_prompt: byId("k-negative").value,
    width: Number(byId("k-width").value),
    height: Number(byId("k-height").value),
    steps: Number(byId("k-steps").value),
  };
  if (byId("k-seed").value !== "") payload.seed = Number(byId("k-seed").value);
  void runJob({
    filename: "kandinsky.png", gpu: "Home PC",
    work: () => hostResult("generate", JSON.stringify(payload), "application/json", "Generating…"),
  });
});

// Asks for a job's state until it ends. `show` gets every state in between.
async function waitForJob(url, show) {
  let failures = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    let info;
    try {
      const res = await fetch(url);
      if (res.status === 404) throw Object.assign(new Error("The server no longer has this job. Please run it again."), { final: true });
      if (!res.ok) throw new Error(cleanErrorText(await res.text(), res.status));
      info = await res.json();
      failures = 0;
    } catch (err) {
      failures += 1;
      if (err.final || failures >= MAX_POLL_FAILURES) throw err;
      setProgress("Reconnecting…");
      continue;
    }
    if (info.status === "error") throw new Error(info.error || "The job failed.");
    if (info.status === "done") return info;
    show(info);
  }
}

const waitForSrJob = (jobId) => waitForJob(`kandinsky-sr/jobs/${encodeURIComponent(jobId)}`, (info) => {
  if (info.status === "queued") { setProgress("Waiting for the GPU…"); return; }
  setProgress("Enhancing…");
  byId("progress-gpu").textContent = srBackendLabel(info.backend);
});

function followVideo(jobId) {
  void runJob({
    filename: "video.mp4", gpu: "Colab L4",
    work: async () => {
      const info = await waitForJob(`h3/jobs/${jobId}`, ({ phase, step, steps }) => {
        if (step === null) setProgress(`${phase}…`);
        else setProgress(`${phase}, step ${step} of ${steps}`, (step / steps) * 100);
      });
      setProgress("Downloading the video…");
      const res = await fetch(`h3/jobs/${jobId}/result`);
      if (!res.ok) throw new Error(cleanErrorText(await res.text(), res.status));
      return { blob: await res.blob(), video: true, width: info.width, height: info.height, gpu: "Colab L4", notes: [`Seed ${info.seed}`] };
    },
  }).finally(() => void refreshVideo());
}

panelFor("h3").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearError();
  byId("v-submit").disabled = true; // a second click must not send a second job
  const payload = { prompt: byId("v-prompt").value, size: byId("v-size").value, seconds: Number(byId("v-seconds").value), quality: byId("v-quality").value };
  if (byId("v-seed").value !== "") payload.seed = Number(byId("v-seed").value);
  try {
    const res = await fetch("h3/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body = await res.json();
    if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Check the settings and try again.");
    followVideo(body.id);
  } catch (err) {
    showError(`Could not start the video. ${err.message}`);
  }
  void refreshVideo();
});
byId("v-size").addEventListener("change", renderControls);

panelFor("kandinsky-sr").addEventListener("submit", (e) => {
  e.preventDefault();
  const source = sources["kandinsky-sr"];
  const form = new FormData();
  form.append("file", source.file, source.file.name || "image.png");
  form.append("scale", byId("ksr-scale").value);
  form.append("creativity", byId("ksr-creativity").value);
  void runJob({
    source, filename: outputName(source, "enhanced"), gpu: srBackendLabel(srStatus?.backend === "rtx3060" ? "local" : "remote"),
    work: async () => {
      const { blob: accepted } = await upload("kandinsky-sr/jobs", form, null, "Waiting for the GPU…");
      const { job_id: jobId } = JSON.parse(await accepted.text());
      const info = await waitForSrJob(jobId);
      setProgress("Downloading the result…");
      const res = await fetch(`kandinsky-sr/jobs/${encodeURIComponent(jobId)}/result`);
      if (!res.ok) throw new Error(cleanErrorText(await res.text(), res.status));
      return {
        blob: await res.blob(),
        width: res.headers.get("x-output-width") || info.width,
        height: res.headers.get("x-output-height") || info.height,
        gpu: srBackendLabel(res.headers.get("x-kandinsky-backend") || info.backend),
      };
    },
  });
});

/* ---------- start ---------- */

selectTool("kandinsky-sr");
void refreshSrStatus();
void refreshHost();
void refreshColab();
void refreshVideo().then(() => {
  // A video takes minutes, so pick it up again after the page was reloaded.
  if (job || !["queued", "running"].includes(h3?.job?.status)) return;
  selectTool("h3");
  followVideo(h3.job.id);
});
setInterval(() => { if (!document.hidden) void refreshSrStatus(); }, 10000);
setInterval(() => { if (!document.hidden && !job) void refreshHost(); }, 60000);
