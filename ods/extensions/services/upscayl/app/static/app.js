const tabs = {
  upscayl: document.getElementById("tab-upscayl"),
  kandinsky: document.getElementById("tab-kandinsky"),
};
const panels = {
  upscayl: document.getElementById("panel-upscayl"),
  kandinsky: document.getElementById("panel-kandinsky"),
};
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");
const resultImg = document.getElementById("result-img");
const downloadLink = document.getElementById("download-link");
const uSubmit = document.getElementById("u-submit");
const kSubmit = document.getElementById("k-submit");

let activeTool = "upscayl";
let timerId = null;
let objectUrl = null;

function fillSizes(selectEl) {
  for (let v = 512; v <= 1024; v += 64) {
    const opt = document.createElement("option");
    opt.value = String(v);
    opt.textContent = String(v);
    if (v === 768) opt.selected = true;
    selectEl.appendChild(opt);
  }
}
fillSizes(document.getElementById("k-width"));
fillSizes(document.getElementById("k-height"));

function selectTool(name) {
  activeTool = name;
  for (const key of Object.keys(tabs)) {
    const isSelected = key === name;
    tabs[key].classList.toggle("active", isSelected);
    panels[key].classList.toggle("hidden", !isSelected);
  }
}

Object.entries(tabs).forEach(([name, btn]) => {
  btn.addEventListener("click", () => {
    if (!btn.disabled) selectTool(name);
  });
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
  try {
    const res = await fetch("tools");
    if (res.ok) {
      const availability = parseTools(await res.json());
      let firstAvailable = null;
      for (const [name, btn] of Object.entries(tabs)) {
        const available = availability[name] !== false;
        btn.disabled = !available;
        if (!available) {
          btn.textContent = `${name === "upscayl" ? "Upscayl" : "Kandinsky"} (not installed)`;
        } else if (!firstAvailable) {
          firstAvailable = name;
        }
      }
      selectTool(firstAvailable || "upscayl");
    } else {
      selectTool("upscayl");
    }
  } catch {
    selectTool("upscayl");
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
  uSubmit.disabled = busy;
  kSubmit.disabled = busy;
}

function startTimer() {
  const start = Date.now();
  statusEl.classList.remove("error");
  statusEl.textContent = "Working... 0s";
  timerId = setInterval(() => {
    const sec = Math.floor((Date.now() - start) / 1000);
    statusEl.textContent = `Working... ${sec}s`;
  }, 500);
}

function stopTimer() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

async function extractError(res) {
  const text = await res.text();
  try {
    const json = JSON.parse(text);
    if (json?.detail) return typeof json.detail === "string" ? json.detail : JSON.stringify(json.detail);
  } catch {
    // Non-JSON error response.
  }
  return text || res.statusText || `HTTP ${res.status}`;
}

async function runRequest(fetchPromise, filename) {
  setBusy(true);
  startTimer();
  try {
    const res = await fetchPromise;
    if (!res.ok) {
      throw new Error(await extractError(res));
    }
    const blob = await res.blob();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(blob);
    resultImg.src = objectUrl;
    downloadLink.href = objectUrl;
    downloadLink.download = filename;
    resultEl.classList.add("visible");
    const qwenOffload = res.headers.get("X-Qwen-Offload");
    statusEl.textContent = qwenOffload ? `Done. Qwen: ${qwenOffload}` : "Done.";
  } catch (err) {
    statusEl.classList.add("error");
    statusEl.textContent = err.message || "Request failed";
  } finally {
    stopTimer();
    setBusy(false);
  }
}

panels.upscayl.addEventListener("submit", (e) => {
  e.preventDefault();
  const fileInput = document.getElementById("u-file");
  if (!fileInput.files.length) return;
  const form = new FormData();
  form.append("file", fileInput.files[0]);
  form.append("model", document.getElementById("u-model").value);
  form.append("scale", document.getElementById("u-scale").value);
  runRequest(fetch("upscale", { method: "POST", body: form }), "upscaled.png");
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
  runRequest(
    fetch("generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
    "kandinsky.png"
  );
});

init();
