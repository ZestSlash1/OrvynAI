const tabs = {
  upscayl: document.getElementById("tab-upscayl"),
  kandinsky: document.getElementById("tab-kandinsky"),
  "kandinsky-sr": document.getElementById("tab-kandinsky-sr"),
};
const panels = {
  upscayl: document.getElementById("panel-upscayl"),
  kandinsky: document.getElementById("panel-kandinsky"),
  "kandinsky-sr": document.getElementById("panel-kandinsky-sr"),
};

const srGpuPill = document.getElementById("sr-gpu-pill");
const srGpuText = document.getElementById("sr-gpu-text");
const wakeKaggleBtn = document.getElementById("wake-kaggle-btn");
let wakePollId = null;
const progressCard = document.getElementById("progress-card");
const progressPhase = document.getElementById("progress-phase");
const progressTime = document.getElementById("progress-time");
const progressFill = document.getElementById("progress-fill");
const progressGpu = document.getElementById("progress-gpu");
const progressDetail = document.getElementById("progress-detail");

const errorBanner = document.getElementById("error-banner");
const stageEl = document.getElementById("stage");
const stageMeta = document.getElementById("stage-meta");
const emptyState = document.getElementById("empty-state");
const loadingState = document.getElementById("loading-state");
const loadingTimer = document.getElementById("loading-timer");
const resultWrap = document.getElementById("result");
const resultImg = document.getElementById("result-img");
const downloadLink = document.getElementById("download-link");
const compareBtn = document.getElementById("compare-btn");

const uSubmit = document.getElementById("u-submit");
const kSubmit = document.getElementById("k-submit");
const ksrSubmit = document.getElementById("ksr-submit");
const creativityInput = document.getElementById("ksr-creativity");
const creativityVal = document.getElementById("ksr-creativity-val");

let activeTool = "kandinsky-sr";
let timerId = null;
let statusPollId = null;
let jobActive = false;
let currentSrBackend = { backend: "offline", label: "Checking…", remote_online: false, local_online: false, busy: false };
let resultUrl = null;
let lastSourceUrl = null;
let showingOriginal = false;
const sourceUrls = { upscayl: null, "kandinsky-sr": null };
const selectedFiles = { upscayl: null, "kandinsky-sr": null };

function fillSizes(selectEl) {
  for (let v = 512; v <= 1024; v += 64) {
    const opt = document.createElement("option");
    opt.value = String(v);
    opt.textContent = `${v} px`;
    if (v === 768) opt.selected = true;
    selectEl.appendChild(opt);
  }
}
fillSizes(document.getElementById("k-width"));
fillSizes(document.getElementById("k-height"));

function syncCreativitySlider() {
  const val = Number(creativityInput.value);
  const pct = (val / 8) * 100;
  creativityVal.textContent = `${val} / 8`;
  creativityInput.style.background = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${pct}%, var(--surface-elevated) ${pct}%, var(--surface-elevated) 100%)`;
}
creativityInput.value = "4";
syncCreativitySlider();
creativityInput.addEventListener("input", syncCreativitySlider);

document.querySelectorAll(".pill-group").forEach((group) => {
  const targetInput = document.getElementById(group.dataset.target);
  group.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      group.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      targetInput.value = btn.dataset.value;
    });
  });
});

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function wireFileInput(toolKey, zoneId, inputId, nameId, dimsId) {
  const zone = document.getElementById(zoneId);
  const input = document.getElementById(inputId);
  const nameEl = document.getElementById(nameId);
  const dimsEl = document.getElementById(dimsId);

  function handleFile(file) {
    if (!file) return;
    clearError();
    selectedFiles[toolKey] = file;
    nameEl.textContent = file.name || "photo.jpg";
    dimsEl.textContent = `${formatBytes(file.size)} · Ready`;
    zone.classList.add("visible");
  }

  input.addEventListener("change", () => handleFile(input.files && input.files[0]));
}

wireFileInput("upscayl", "u-dropzone", "u-file", "u-fname", "u-fdims");
wireFileInput("kandinsky-sr", "ksr-dropzone", "ksr-file", "ksr-fname", "ksr-fdims");

function selectTool(name) {
  activeTool = name;
  for (const key of Object.keys(tabs)) {
    const isSelected = key === name;
    tabs[key].classList.toggle("active", isSelected);
    tabs[key].setAttribute("aria-selected", String(isSelected));
    panels[key].classList.toggle("hidden", !isSelected);
  }
}

Object.entries(tabs).forEach(([name, btn]) => {
  btn.addEventListener("click", () => {
    if (!btn.disabled) selectTool(name);
  });
});

compareBtn.addEventListener("click", () => {
  if (!resultUrl || !lastSourceUrl) return;
  showingOriginal = !showingOriginal;
  resultImg.src = showingOriginal ? lastSourceUrl : resultUrl;
  compareBtn.textContent = showingOriginal ? "Show enhanced" : "Show original";
  compareBtn.classList.toggle("active", showingOriginal);
});

const colabCuCard = document.getElementById("colab-cu-card");
const cuGpuLabel = document.getElementById("cu-gpu-label");
const cuBalanceVal = document.getElementById("cu-balance-val");
const cuBarFill = document.getElementById("cu-bar-fill");
const cuHoursLeft = document.getElementById("cu-hours-left");
const cuSessionInfo = document.getElementById("cu-session-info");
const cuSyncBtn = document.getElementById("cu-sync-btn");
let lastColabCu = null;

function formatDurationShort(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function renderColabCu(cu) {
  if (!colabCuCard || !cu || typeof cu.available !== "number") return;
  lastColabCu = cu;
  colabCuCard.classList.remove("hidden");
  const gpuLabel = cu.gpu || "Tesla T4";
  cuGpuLabel.textContent = `Colab Pro+ · ${gpuLabel}`;
  cuBalanceVal.textContent = `${cu.available.toFixed(2)} / ${Number(cu.total || 600).toFixed(0)} CU`;
  const pct = Math.max(0, Math.min(100, Number(cu.percent ?? 100)));
  cuBarFill.style.width = `${pct}%`;
  cuBarFill.classList.toggle("warn", pct < 20);
  cuHoursLeft.textContent = `~${Number(cu.est_hours_left || 0).toFixed(1)}h left @ ${Number(cu.rate_per_hr || 1.7).toFixed(1)} CU/hr`;
  if (cu.active) {
    cuSessionInfo.textContent = `Active ${formatDurationShort(cu.session_uptime_sec)} · -${Number(cu.session_burned_cu || 0).toFixed(2)} CU`;
  } else {
    cuSessionInfo.textContent = "Standby · 0 CU/hr";
  }
}

if (cuSyncBtn) {
  cuSyncBtn.addEventListener("click", async () => {
    const current = lastColabCu ? lastColabCu.available.toFixed(2) : "599.96";
    const input = window.prompt("Enter your current Google Colab Compute Units balance:", current);
    if (input === null) return;
    const parsed = parseFloat(input.trim());
    if (!Number.isFinite(parsed) || parsed < 0) {
      showError("Please enter a valid compute unit number (e.g. 599.96).");
      return;
    }
    try {
      const res = await fetch("kandinsky-sr/colab-cu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ available: parsed }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const out = await res.json();
      if (out?.colab_cu) renderColabCu(out.colab_cu);
    } catch (err) {
      showError(err.message || "Failed to update Colab CU balance.");
    }
  });
}

const cuMetricsGrid = document.getElementById("cu-metrics-grid");
const mRamVal = document.getElementById("m-ram-val");
const mVramVal = document.getElementById("m-vram-val");
const mDiskVal = document.getElementById("m-disk-val");
const mRamSvg = document.getElementById("m-ram-svg");
const mVramSvg = document.getElementById("m-vram-svg");
const mDiskSvg = document.getElementById("m-disk-svg");

function sparkColor(pct) {
  if (pct == null) return "#64748b";
  if (pct >= 85) return "#f87171";
  if (pct >= 65) return "#fbbf24";
  return "#34d399";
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
    if (!res.ok) return;
    const data = await res.json();
    currentSrBackend = data;
    if (data.colab_cu) renderColabCu(data.colab_cu);
    renderRemoteMetrics(data.remote_resources, data.remote_history);
    srGpuPill.className = `gpu-pill ${data.backend}${(data.busy || data.waking) ? " busy" : ""}`;
    const stateWord = data.busy ? "Busy" : "Ready";
    if (data.backend === "colab") {
      const gpuShort = data.remote_gpu ? data.remote_gpu.replace(/^Tesla\s+/i, "").replace(/^NVIDIA\s+/i, "") : "GPU";
      srGpuText.textContent = `Colab ${gpuShort} · ${stateWord}`;
      srGpuPill.title = data.local_online ? `Primary: Colab ${data.remote_gpu || "GPU"} | Fallback: Local RTX 3060` : `Primary: Colab ${data.remote_gpu || "GPU"}`;
      wakeKaggleBtn.classList.add("hidden");
      if (wakePollId) { clearInterval(wakePollId); wakePollId = null; }
    } else if (data.backend === "kaggle") {
      srGpuText.textContent = `Kaggle GPU · ${stateWord}`;
      srGpuPill.title = data.local_online ? "Primary: Kaggle GPU | Fallback: Local RTX 3060" : "Primary: Kaggle GPU";
      wakeKaggleBtn.classList.add("hidden");
      if (wakePollId) { clearInterval(wakePollId); wakePollId = null; }
    } else if (data.waking) {
      srGpuText.textContent = data.backend === "rtx3060" ? "RTX 3060 · Waking Kaggle…" : "Waking Kaggle GPU…";
      srGpuPill.title = "Booting on-demand Kaggle GPU (~45-90s)";
      wakeKaggleBtn.classList.remove("hidden");
      wakeKaggleBtn.disabled = true;
      wakeKaggleBtn.textContent = "Waking Kaggle…";
    } else if (data.backend === "rtx3060") {
      srGpuText.textContent = `RTX 3060 · ${stateWord}`;
      srGpuPill.title = "Kaggle sleeping — using Local RTX 3060";
      wakeKaggleBtn.classList.toggle("hidden", !data.wake_available);
      wakeKaggleBtn.disabled = false;
      wakeKaggleBtn.textContent = "Wake Kaggle GPU";
    } else {
      srGpuText.textContent = "GPU Offline";
      srGpuPill.title = "Both Kaggle and Local RTX 3060 are offline";
      wakeKaggleBtn.classList.toggle("hidden", !data.wake_available);
      wakeKaggleBtn.disabled = false;
      wakeKaggleBtn.textContent = "Wake Kaggle GPU";
    }
  } catch {
    srGpuPill.className = "gpu-pill offline";
    srGpuText.textContent = "GPU Offline";
  }
}

wakeKaggleBtn.addEventListener("click", async () => {
  clearError();
  wakeKaggleBtn.disabled = true;
  wakeKaggleBtn.textContent = "Waking Kaggle…";
  try {
    const res = await fetch("kandinsky-sr/wake", { method: "POST" });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); msg = j?.detail || msg; } catch {}
      throw new Error(msg);
    }
    await refreshSrStatus();
    if (!wakePollId) {
      wakePollId = setInterval(refreshSrStatus, 4000);
    }
  } catch (err) {
    showError(err.message || "Could not wake Kaggle GPU.");
    wakeKaggleBtn.disabled = false;
    wakeKaggleBtn.textContent = "Wake Kaggle GPU";
  }
});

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

async function init() {
  refreshSrStatus();
  setInterval(() => {
    if (!jobActive && !document.hidden) refreshSrStatus();
  }, 30000);

  try {
    const res = await fetch("tools");
    if (res.ok) {
      const availability = parseTools(await res.json());
      availability["kandinsky-sr"] = true;
      for (const [name, btn] of Object.entries(tabs)) {
        const available = availability[name] !== false;
        btn.disabled = !available;
        if (!available) {
          const labels = { upscayl: "Upscayl", kandinsky: "Kandinsky", "kandinsky-sr": "Kandinsky SR 2.0" };
          btn.textContent = `${labels[name] || name} (offline)`;
        }
      }
      selectTool("kandinsky-sr");
    } else {
      selectTool("kandinsky-sr");
    }
  } catch {
    selectTool("kandinsky-sr");
  }

  try {
    const res = await fetch("models");
    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data) ? data : (data?.models || []);
      if (list.length > 0) {
        const select = document.getElementById("u-model");
        select.innerHTML = "";
        for (const item of list) {
          const name = typeof item === "string" ? item : (item?.name || item?.id);
          if (!name) continue;
          const opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          if (name === "upscayl-standard-4x") opt.selected = true;
          select.appendChild(opt);
        }
      }
    }
  } catch {
    // Keep default model option if host is unreachable on load.
  }
}

function setBusy(busy) {
  jobActive = busy;
  uSubmit.disabled = busy;
  kSubmit.disabled = busy;
  ksrSubmit.disabled = busy;
}

function showError(msg) {
  errorBanner.textContent = msg;
  errorBanner.classList.add("visible");
}

function clearError() {
  errorBanner.textContent = "";
  errorBanner.classList.remove("visible");
}

function formatClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

function setProgress(phase, detail, gpuName, pct = null) {
  progressPhase.textContent = phase;
  progressDetail.textContent = detail;
  progressGpu.textContent = `GPU: ${gpuName}`;
  if (pct === null) {
    progressFill.classList.add("indeterminate");
    progressFill.style.width = "";
  } else {
    progressFill.classList.remove("indeterminate");
    progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }
}

function stopTimers() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
  if (statusPollId !== null) {
    clearInterval(statusPollId);
    statusPollId = null;
  }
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

async function runJob({ url, body, contentType = null, filename, label, gpuHint, pollSr = false, sourceToolKey = null }) {
  clearError();
  setBusy(true);
  if (pollSr) await refreshSrStatus();

  const gpuName = pollSr ? (currentSrBackend.label || "Auto GPU") : gpuHint;
  emptyState.classList.add("hidden");
  resultWrap.classList.remove("visible");
  compareBtn.classList.add("hidden");
  downloadLink.classList.add("hidden");
  loadingState.classList.add("visible");
  progressCard.classList.add("visible");
  stageMeta.innerHTML = `<span class="badge">${gpuName}</span><span>${label}…</span>`;

  const startedAt = Date.now();
  setProgress(`1/2 · Uploading…`, "Sending input to server", gpuName, 5);
  progressTime.textContent = "0s";
  loadingTimer.textContent = `${label} on ${gpuName} · 0s`;

  timerId = setInterval(() => {
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    const clk = formatClock(sec);
    progressTime.textContent = clk;
    const liveGpu = pollSr ? (currentSrBackend.label || gpuName) : gpuName;
    loadingTimer.textContent = `${label} on ${liveGpu} · ${clk}`;
  }, 500);

  if (pollSr) {
    statusPollId = setInterval(async () => {
      await refreshSrStatus();
      if (currentSrBackend.label) {
        progressGpu.textContent = `GPU: ${currentSrBackend.label}`;
      }
    }, 2500);
  }

  try {
    const { blob, headers } = await sendWithProgress(
      url,
      body,
      contentType,
      (pct) => {
        setProgress(`1/2 · Uploading (${pct}%)`, "Sending image data", gpuName, Math.min(pct, 95));
      },
      () => {
        const liveGpu = pollSr ? (currentSrBackend.label || gpuName) : gpuName;
        setProgress(`2/2 · ${label} on ${liveGpu}`, "Diffusion inference in progress", liveGpu, null);
      }
    );

    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(blob);
    lastSourceUrl = sourceToolKey ? sourceUrls[sourceToolKey] : null;
    showingOriginal = false;

    resultImg.src = resultUrl;
    downloadLink.href = resultUrl;
    downloadLink.download = filename;

    loadingState.classList.remove("visible");
    progressCard.classList.remove("visible");
    resultWrap.classList.add("visible");
    downloadLink.classList.remove("hidden");

    if (lastSourceUrl) {
      compareBtn.textContent = "Show original";
      compareBtn.classList.remove("active");
      compareBtn.classList.remove("hidden");
    }

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    const outW = headers.get("x-output-width");
    const outH = headers.get("x-output-height");
    const backend = headers.get("x-kandinsky-backend");
    const qwenOffload = headers.get("x-qwen-offload");

    const pills = [];
    if (backend) {
      const isRemote = backend === "remote";
      pills.push(`<span class="badge ${isRemote ? "remote" : "local"}">${isRemote ? "Kaggle GPU" : "Local RTX 3060"}</span>`);
    } else if (gpuHint) {
      pills.push(`<span class="badge local">${gpuHint}</span>`);
    }
    if (outW && outH) pills.push(`<span class="badge">${outW} × ${outH}</span>`);
    pills.push(`<span class="badge">${elapsedSec}s</span>`);
    if (qwenOffload) pills.push(`<span class="badge">Qwen: ${qwenOffload}</span>`);
    stageMeta.innerHTML = pills.join("");

    if (window.innerWidth <= 860) {
      stageEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } catch (err) {
    loadingState.classList.remove("visible");
    progressCard.classList.remove("visible");
    if (resultUrl) {
      resultWrap.classList.add("visible");
      downloadLink.classList.remove("hidden");
    } else {
      emptyState.classList.remove("hidden");
    }
    stageMeta.innerHTML = "<span>Preview</span>";
    showError(err.message || "Request failed. Please try again.");
  } finally {
    stopTimers();
    setBusy(false);
    if (pollSr) refreshSrStatus();
  }
}

panels.upscayl.addEventListener("submit", (e) => {
  e.preventDefault();
  const fileInput = document.getElementById("u-file");
  const file = selectedFiles.upscayl || (fileInput.files && fileInput.files[0]);
  if (!file) {
    showError("Please choose an image first.");
    return;
  }
  const form = new FormData();
  form.append("file", file, file.name || "image.png");
  form.append("model", document.getElementById("u-model").value);
  form.append("scale", document.getElementById("u-scale").value);
  runJob({
    url: "upscale",
    body: form,
    filename: "upscaled.png",
    label: "Upscaling",
    gpuHint: "Local RTX 3060",
    sourceToolKey: "upscayl",
  });
});

panels.kandinsky.addEventListener("submit", (e) => {
  e.preventDefault();
  const payload = {
    prompt: document.getElementById("k-prompt").value,
    negative_prompt: document.getElementById("k-negative").value,
    width: Number(document.getElementById("k-width").value),
    height: Number(document.getElementById("k-height").value),
    steps: Number(document.getElementById("k-steps").value),
  };
  const seedVal = document.getElementById("k-seed").value.trim();
  if (seedVal !== "") payload.seed = Number(seedVal);
  runJob({
    url: "generate",
    body: JSON.stringify(payload),
    contentType: "application/json",
    filename: "kandinsky.png",
    label: "Generating",
    gpuHint: "Local RTX 3060",
  });
});

function cleanErrorText(raw, status) {
  if (!raw) return `Request failed (HTTP ${status})`;
  if (raw.includes("<!DOCTYPE html") || raw.includes("<html")) {
    const m = raw.match(/<title>([^<]+)<\/title>/i);
    return m ? m[1].trim() : `Server error (HTTP ${status})`;
  }
  return raw;
}

async function runAsyncKandinskySr(form) {
  clearError();
  setBusy(true);
  await refreshSrStatus();

  const gpuName = currentSrBackend.label || "Kaggle GPU";
  emptyState.classList.add("hidden");
  resultWrap.classList.remove("visible");
  compareBtn.classList.add("hidden");
  downloadLink.classList.add("hidden");
  loadingState.classList.add("visible");
  progressCard.classList.add("visible");
  stageMeta.innerHTML = `<span class="badge">${gpuName}</span><span>Enhancing…</span>`;

  const startedAt = Date.now();
  setProgress("1/3 · Uploading image…", "Sending to server", gpuName, 5);
  progressTime.textContent = "0s";
  loadingTimer.textContent = `Enhancing on ${gpuName} · 0s`;

  timerId = setInterval(() => {
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    const clk = formatClock(sec);
    progressTime.textContent = clk;
    const liveGpu = currentSrBackend.label || gpuName;
    loadingTimer.textContent = `Enhancing on ${liveGpu} · ${clk}`;
  }, 500);

  try {
    const { blob: submitBlob } = await sendWithProgress(
      "kandinsky-sr/jobs",
      form,
      null,
      (pct) => setProgress(`1/3 · Uploading (${pct}%)`, "Sending image data", gpuName, Math.min(pct, 95)),
      () => setProgress("2/3 · Queued on GPU…", "Waiting for worker", gpuName, null)
    );
    const submitJson = JSON.parse(await submitBlob.text());
    const jobId = submitJson.job_id;
    if (!jobId) throw new Error("Server did not return a job_id");

    let jobInfo = null;
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const pollRes = await fetch(`kandinsky-sr/jobs/${jobId}`);
      if (!pollRes.ok) {
        const txt = await pollRes.text();
        throw new Error(cleanErrorText(txt, pollRes.status));
      }
      jobInfo = await pollRes.json();
      const activeGpu = jobInfo.backend === "remote" ? "Kaggle GPU" : (jobInfo.backend === "local" ? "Local RTX 3060" : gpuName);
      if (jobInfo.status === "done") break;
      if (jobInfo.status === "error") throw new Error(jobInfo.error || "Enhancement failed");
      const phaseLabel = jobInfo.status === "queued" ? "2/3 · Queued on GPU" : `2/3 · Enhancing on ${activeGpu}`;
      setProgress(phaseLabel, "No 100s timeout — polling live status", activeGpu, null);
    }

    setProgress("3/3 · Downloading PNG…", "Fetching lossless output", gpuName, 95);
    const res = await fetch(`kandinsky-sr/jobs/${jobId}/result`);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(cleanErrorText(txt, res.status));
    }
    const blob = await res.blob();
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(blob);
    lastSourceUrl = null;
    showingOriginal = false;

    resultImg.src = resultUrl;
    downloadLink.href = resultUrl;
    downloadLink.download = "kandinsky-sr.png";

    loadingState.classList.remove("visible");
    progressCard.classList.remove("visible");
    resultWrap.classList.add("visible");
    downloadLink.classList.remove("hidden");

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    const outW = res.headers.get("x-output-width") || jobInfo.width;
    const outH = res.headers.get("x-output-height") || jobInfo.height;
    const backend = res.headers.get("x-kandinsky-backend") || jobInfo.backend;
    const isRemote = backend === "remote";
    const pills = [
      `<span class="badge ${isRemote ? "remote" : "local"}">${isRemote ? "Kaggle GPU" : "Local RTX 3060"}</span>`,
    ];
    if (outW && outH) pills.push(`<span class="badge">${outW} × ${outH}</span>`);
    pills.push(`<span class="badge">${elapsedSec}s</span>`);
    stageMeta.innerHTML = pills.join("");

    if (window.innerWidth <= 860) {
      stageEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } catch (err) {
    loadingState.classList.remove("visible");
    progressCard.classList.remove("visible");
    if (resultUrl) {
      resultWrap.classList.add("visible");
      downloadLink.classList.remove("hidden");
    } else {
      emptyState.classList.remove("hidden");
    }
    stageMeta.innerHTML = "<span>Preview</span>";
    showError(cleanErrorText(err.message || "Request failed. Please try again.", 500));
  } finally {
    stopTimers();
    setBusy(false);
    refreshSrStatus();
  }
}

panels["kandinsky-sr"].addEventListener("submit", (e) => {
  e.preventDefault();
  const fileInput = document.getElementById("ksr-file");
  const file = selectedFiles["kandinsky-sr"] || (fileInput.files && fileInput.files[0]);
  if (!file) {
    showError("Please choose an image first.");
    return;
  }
  const form = new FormData();
  form.append("file", file, file.name || "image.png");
  form.append("scale", document.getElementById("ksr-scale").value);
  form.append("creativity", document.getElementById("ksr-creativity").value);
  runAsyncKandinskySr(form);
});

init();
