/* The Generate tab: new pictures and photo edits on Colab or the home PC, and a chat model that
   writes the prompt. Also the GPU strip that Generate and Enhance share. Uses app.js. */

const COMBINE_MAX = 4;
const LONGEST_SIDE = 1536; // the model works at about one megapixel, so more only slows the upload
const WRITERS = { qwen: "Qwen", glimmer: "Muse Glimmer" };
const STOP_PATHS = { Enhance: "colab/stop", Create: "images/stop", Video: "h3/stop", "Muse Glimmer": "glimmer/stop" };
const SHOWN_AS = { Create: "Generate" };

const QUICK_EDITS = {
  "New background": "Replace the background with a softly lit, tidy studio backdrop. Keep the subject, its edges and its colours exactly the same.",
  "Golden hour": "Change the light to warm, low golden hour sun with long soft shadows. Keep everything in the photo where it is.",
  "Remove clutter": "Remove the distracting objects and people in the background and fill the space naturally. Keep the main subject unchanged.",
  "Restore an old photo": "Restore this old photo: remove scratches, dust and stains, and bring back natural contrast. Keep every face exactly as it is.",
  "Add colour": "Colour this black and white photo with natural, believable colours. Keep all details and faces unchanged.",
  "Product shot": "Turn this into a clean product photo on a plain light surface with a soft shadow. Keep the product, its shape and its label unchanged.",
  "Watercolour": "Repaint this photo as a loose watercolour on textured paper. Keep the composition and make the subject easy to recognise.",
  "Make it night": "Change the scene to night, lit by lamps and a little moonlight. Keep the subject and the framing the same.",
};

/* ---------- which GPU ---------- */

let images = null; // the Colab machine for Generate; null while unknown
let glimmer = null; // only looked at while Muse Glimmer is chosen as the writer
let engine = "colab";
let imagesTimer = 0;

async function call(path, options = {}) {
  const res = await fetch(path, options);
  const text = await res.text();
  if (res.ok) return JSON.parse(text);
  let detail = text;
  try { detail = JSON.parse(text).detail; } catch { /* the proxy answers with a page, which cleanErrorText reads */ }
  throw new Error(typeof detail === "string" ? cleanErrorText(detail, res.status) : "Check the settings and try again.");
}
const postJson = (path, body) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function refreshImages() {
  clearTimeout(imagesTimer);
  try { images = await call("images/status"); } catch { images = null; }
  if (byId("k-writer").value === "glimmer") {
    try { glimmer = await call("glimmer/status"); } catch { glimmer = null; }
  }
  renderMachines();
  renderControls();
  const changing = [images, glimmer].some((machine) => ["starting", "stopping"].includes(machine?.phase));
  imagesTimer = setTimeout(() => void refreshImages(), changing ? 3000 : 10000);
}

// Each strip controls one Colab machine: Generate has its own, Enhance has the Kandinsky SR worker.
const STRIPS = {
  k: { machine: () => images, path: "images", refresh: refreshImages, on: () => engine === "colab" },
  ksr: { machine: () => colab, path: "colab", refresh: () => Promise.all([refreshColab(), refreshSrStatus()]), on: () => true },
};

function describeStrip(prefix, machine) {
  if (!machine) return { dot: "", title: "Google Colab", text: "Status unavailable." };
  const enhance = prefix === "ksr";
  if (machine.phase === "off" && machine.taken_by) {
    const user = SHOWN_AS[machine.taken_by] || machine.taken_by;
    return { dot: "wait", title: `${user} is using Colab`, text: "Google gives you one GPU at a time, so they take turns.", action: "Switch to here", takeover: machine.taken_by };
  }
  if (machine.phase === "starting") {
    const step = machine.step || (enhance ? "Loading the model" : "Starting");
    return { dot: "wait", title: `${step}${machine.percent === null ? "" : `, ${machine.percent}%`}`, text: `${formatClock(machine.elapsed)} so far. ${machine.waiting_for_gpu ? "You can choose another GPU meanwhile." : "This takes a few minutes the first time."}`, percent: machine.percent, action: "Cancel" };
  }
  if (machine.phase === "stopping") return { dot: "wait", title: "Stopping Colab", text: "This takes a few seconds." };
  if (machine.phase === "ready") return { dot: "good", title: `Colab ${machine.gpu} is ready`, text: `Stops by itself after ${machine.idle_minutes} idle minutes.`, action: "Stop", busy: Boolean(job) };
  if (enhance && colabLeaving()) return { dot: "wait", title: "Switching GPUs", text: "Colab has stopped. This takes about a minute." };
  if (enhance && colabOnline()) return { dot: "good", title: "Colab is running", text: "It was started outside this page, so stop it in Colab." };
  if (machine.missing.length) return { dot: "", title: "Google Colab", text: "Needs a one-time setup. The GPU menu shows the steps." };
  if (machine.out_of_units) return { dot: "bad", title: "Your Colab units are used up", text: enhance ? "Enhance uses your home PC while it is on." : "New pictures use your home PC while it is on." };
  const home = enhance && srStatus?.backend === "rtx3060";
  const text = machine.error || (home ? "Enhance uses your home PC now. Colab is quicker and leaves your PC free."
    : enhance ? "Start it to enhance on a cloud GPU." : "Starts by itself when you press the button below, or start it now.");
  return { dot: machine.error ? "bad" : "", title: "Colab is off", text, action: "Start Colab" };
}

function describeUnits(machine) {
  const usage = machine?.usage;
  if (!usage) return "";
  const gpu = machine.gpu;
  const rate = usage.rates?.[gpu] || usage.rate;
  const hours = rate ? usage.available / rate : 0;
  return `${usage.available.toFixed(0)} units left${hours ? `, about ${hours < 10 ? hours.toFixed(1) : Math.round(hours)} hours on ${gpu}` : ""}`;
}

function renderStrips() {
  for (const [prefix, strip] of Object.entries(STRIPS)) {
    const machine = strip.machine();
    const view = describeStrip(prefix, machine);
    const box = byId(`${prefix}-strip`);
    const part = (name) => box.querySelector(`[data-part="${name}"]`);
    box.classList.toggle("hidden", !strip.on());
    part("dot").className = `dot ${view.dot}`;
    part("title").textContent = view.title;
    part("text").textContent = view.text;
    part("units").textContent = describeUnits(machine);
    const button = part("action");
    button.classList.toggle("hidden", !view.action);
    button.textContent = view.action || "";
    button.disabled = Boolean(view.busy) || button.dataset.waiting === "true";
    button.dataset.takeover = view.takeover || "";
    const select = part("gpu");
    if (machine?.gpus && select.options.length !== machine.gpus.length) {
      select.replaceChildren(...machine.gpus.map(({ id }) => new Option(id === "any" ? "Any free GPU" : id, id)));
    }
    select.disabled = !machine || !(machine.phase === "off" || machine.waiting_for_gpu);
    if (machine && machine.phase !== "off" && document.activeElement !== select) select.value = machine.gpu_choice;
    select.title = machine?.gpus?.find(({ id }) => id === select.value)?.note || "";
    const usage = machine?.usage;
    const left = usage ? Math.min(100, (usage.available / usage.total) * 100) : 0;
    const percent = view.percent ?? null;
    part("meter").classList.toggle("hidden", !usage && percent === null);
    part("fill").style.width = `${percent ?? left}%`;
    part("fill").classList.toggle("low", percent === null && left < 10);
  }
}

for (const [prefix, strip] of Object.entries(STRIPS)) {
  const box = byId(`${prefix}-strip`);
  const button = box.querySelector('[data-part="action"]');
  const select = box.querySelector('[data-part="gpu"]');
  const start = () => postJson(`${strip.path}/start`, { gpu: select.value || "any" });
  const act = async (work) => {
    clearError();
    button.dataset.waiting = "true";
    button.disabled = true;
    try { await work(); } catch (err) { showError(err.message); }
    button.dataset.waiting = "false";
    await strip.refresh();
  };
  button.addEventListener("click", () => {
    const user = button.dataset.takeover;
    if (user) {
      const effect = user === "Muse Glimmer" ? "Chats and tasks that use it go on with Qwen at home." : "Work it is doing now is lost.";
      if (!window.confirm(`Stop ${SHOWN_AS[user] || user} and use Colab here? ${effect}`)) return;
      void act(async () => { await call(STOP_PATHS[user], { method: "POST" }); await start(); });
      return;
    }
    void act(() => (strip.machine().phase === "off" ? start() : call(`${strip.path}/stop`, { method: "POST" })));
  });
  select.addEventListener("change", () => {
    if (strip.machine()?.waiting_for_gpu) void act(start);
    else renderStrips();
  });
}

function describeCreate() {
  if (engine === "home") return hostReady ? ["good", "Home PC"] : hostReady === null ? ["", "Checking GPUs…"] : ["bad", "Home PC offline"];
  if (!images) return ["", "Colab status unavailable"];
  if (images.phase === "starting") return ["wait", `Colab starting, ${formatClock(images.elapsed)}`];
  if (images.phase === "stopping") return ["wait", "Colab stopping"];
  return images.phase === "ready" ? ["good", `Colab ${images.gpu}`] : ["", "Colab off"];
}

function createBlockedReason() {
  const photos = sources.kandinsky;
  if (engine === "home") {
    if (photos.length) return "Your home PC can only make new pictures. Choose Colab to edit photos.";
    if (hostReady === false) return "Your home PC is offline.";
    return hostTools.kandinsky === false ? "This tool is not installed on your home PC." : "";
  }
  if (!images) return "The picture service is not answering.";
  if (images.missing.length) return "Colab needs a one-time setup. The GPU menu shows the steps.";
  if (images.phase === "stopping") return "Colab is stopping. This takes a few seconds.";
  if (images.taken_by) return `${SHOWN_AS[images.taken_by] || images.taken_by} is using Colab. Switch it over above.`;
  if (images.out_of_units && (photos.length || !hostReady)) return "Your Colab units are used up.";
  if (combining() && photos.length > COMBINE_MAX) return `Up to ${COMBINE_MAX} photos can be combined. Remove some, or edit each on its own.`;
  return "";
}

const combining = () => sources.kandinsky.length > 1 && byId("k-mode").value === "combine";

function plannedPictures() {
  const photos = sources.kandinsky.length;
  return Number(byId("k-count").value) * (photos && !combining() ? photos : 1);
}

function renderCreate() {
  const photos = sources.kandinsky.length;
  const colabHere = engine === "colab";
  byId("k-colab-options").classList.toggle("hidden", !colabHere);
  byId("k-home-options").classList.toggle("hidden", colabHere);
  byId("k-mode-field").classList.toggle("hidden", photos < 2 || !colabHere);
  byId("k-quick").classList.toggle("hidden", !photos);
  byId("k-prompt-label").textContent = photos ? "What should change?" : "Describe the picture";
  byId("k-prompt").placeholder = photos ? "Make it autumn, with fallen leaves on the ground" : "A lighthouse at dusk, heavy rain, seen from the water";
  const same = byId("k-shape").options[0];
  same.hidden = same.disabled = !photos;
  if (!photos && byId("k-shape").value === "photo") byId("k-shape").value = "square";
  const count = plannedPictures();
  const verb = combining() ? "Combine" : photos ? "Edit" : "Generate";
  byId("k-submit").textContent = !colabHere || count === 1 ? verb : `${verb} ${count} pictures`;
  renderWriter();
}

document.querySelectorAll("[data-engine]").forEach((button) => button.addEventListener("click", () => {
  engine = button.dataset.engine;
  document.querySelectorAll("[data-engine]").forEach((other) => {
    other.classList.toggle("active", other === button);
    other.setAttribute("aria-pressed", String(other === button));
  });
  renderControls();
  renderMachines();
}));

// A photo that was just added keeps its shape unless another one is chosen.
function photosChanged(name, before) {
  if (name === "kandinsky" && !before && sources.kandinsky.length) byId("k-shape").value = "photo";
}

/* ---------- the prompt writer ---------- */

let writing = null; // { controller, startedAt, model } while a model writes
let earlierPrompts = [];

function renderWriter() {
  const model = byId("k-writer").value;
  const away = model === "glimmer" && !(glimmer?.phase === "ready" && !glimmer.out_of_units);
  const typed = Boolean(byId("k-prompt").value.trim());
  for (const button of document.querySelectorAll("[data-write]")) {
    const action = button.dataset.write;
    const lacking = (action === "photos" && !sources.kandinsky.length) || (["improve", "shorter"].includes(action) && !typed);
    button.classList.toggle("hidden", action === "photos" && !sources.kandinsky.length);
    button.disabled = Boolean(writing) || away || lacking;
  }
  byId("k-undo").classList.toggle("hidden", !earlierPrompts.length || Boolean(writing));
  byId("k-write-stop").classList.toggle("hidden", !writing);
  byId("k-prompt").classList.toggle("being-written", Boolean(writing));
  byId("k-writer").disabled = Boolean(writing);

  const start = byId("k-glimmer-start");
  start.classList.toggle("hidden", !away || !glimmer || glimmer.phase !== "off");
  let note = "";
  if (writing) note = `${WRITERS[writing.model]} is writing, ${formatClock(Math.floor((Date.now() - writing.startedAt) / 1000))}`;
  else if (away && !glimmer) note = "Checking Muse Glimmer…";
  else if (away && glimmer.phase === "starting") note = `Muse Glimmer: ${glimmer.step || "starting"}${glimmer.percent === null ? "" : `, ${glimmer.percent}%`}`;
  else if (away && glimmer.phase === "stopping") note = "Muse Glimmer is stopping.";
  else if (away) note = "Muse Glimmer is off. It needs the same Colab GPU as the pictures, so they take turns.";
  byId("k-writer-note").textContent = note;
}

function setPrompt(text) {
  earlierPrompts.push(byId("k-prompt").value);
  byId("k-prompt").value = text;
  byId("k-ideas").replaceChildren();
  fitPrompt();
  renderControls();
}

function fitPrompt() {
  const box = byId("k-prompt");
  box.style.height = "auto";
  box.style.height = `${Math.min(280, Math.max(76, box.scrollHeight + 2))}px`;
}

const chosenLook = () => ["k-style", "k-light", "k-view"].map((id) => byId(id).value).filter(Boolean).join(", ");

async function write(action) {
  clearError();
  const model = byId("k-writer").value;
  writing = { controller: new AbortController(), startedAt: Date.now(), model };
  const clock = setInterval(renderWriter, 1000);
  renderWriter();
  try {
    const form = new FormData();
    form.append("model", model);
    form.append("action", action);
    form.append("goal", !sources.kandinsky.length ? "make" : combining() ? "combine" : "edit");
    form.append("text", byId("k-prompt").value);
    form.append("style", chosenLook());
    if (action === "photos") {
      for (const source of sources.kandinsky.slice(0, COMBINE_MAX)) form.append("photos", await shrink(source, 896), "photo.jpg");
    }
    const { prompts } = await call("prompts", { method: "POST", body: form, signal: writing.controller.signal });
    if (prompts.length === 1) setPrompt(prompts[0]);
    else showIdeas(prompts);
    // The model worked the look into the text, so it must not be added a second time.
    for (const id of ["k-style", "k-light", "k-view"]) byId(id).value = "";
  } catch (err) {
    if (err.name !== "AbortError") showError(err.message);
  } finally {
    clearInterval(clock);
    writing = null;
    renderWriter();
  }
}

function showIdeas(prompts) {
  byId("k-ideas").replaceChildren(...prompts.map((text) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", () => { setPrompt(text); byId("k-prompt").focus(); });
    return button;
  }));
}

document.querySelectorAll("[data-write]").forEach((button) => button.addEventListener("click", () => void write(button.dataset.write)));
byId("k-write-stop").addEventListener("click", () => writing?.controller.abort());
byId("k-undo").addEventListener("click", () => {
  byId("k-prompt").value = earlierPrompts.pop();
  fitPrompt();
  renderControls();
});
byId("k-prompt").addEventListener("input", () => { fitPrompt(); renderWriter(); });
byId("k-writer").addEventListener("change", () => { renderWriter(); void refreshImages(); });
byId("k-glimmer-start").addEventListener("click", async () => {
  const user = images?.phase !== "off" ? "Create" : images?.taken_by;
  if (user && user !== "Muse Glimmer") {
    if (!window.confirm(`Stop ${SHOWN_AS[user] || user} and start Muse Glimmer? Work it is doing now is lost.`)) return;
  }
  byId("k-glimmer-start").disabled = true;
  try {
    if (user && user !== "Muse Glimmer") await call(STOP_PATHS[user], { method: "POST" });
    glimmer = await postJson("glimmer/start", { gpu: "any" });
  } catch (err) { showError(err.message); }
  byId("k-glimmer-start").disabled = false;
  await refreshImages();
});
byId("k-quick").append(...Object.entries(QUICK_EDITS).map(([name, text]) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chip";
  button.textContent = name;
  button.addEventListener("click", () => setPrompt(text));
  return button;
}));
for (const id of ["k-shape"]) byId(id).addEventListener("change", renderControls);

/* ---------- making pictures ---------- */

// Upright, not larger than needed, and in a format the server takes.
async function shrink(source, longest = LONGEST_SIDE) {
  const img = new Image();
  img.src = source.url;
  try { await img.decode(); } catch { throw new Error(`This browser cannot read ${source.file.name || "that photo"}. Save it as JPEG or PNG first.`); }
  const scale = Math.min(1, longest / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; // JPEG has no transparency
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("That photo is too large for this browser."))), "image/jpeg", 0.93));
}

async function followPicture(jobId) {
  const info = await waitForJob(`images/jobs/${jobId}`, ({ phase, step }) => setProgress(step === null ? phase : `${phase}, ${step}%`, step));
  setProgress("Downloading the picture…");
  const res = await fetch(`images/jobs/${jobId}/result`);
  if (!res.ok) throw new Error(cleanErrorText(await res.text(), res.status));
  return { blob: await res.blob(), width: info.width, height: info.height, gpu: `Colab ${images?.gpu || ""}`.trim(), notes: [`Seed ${info.seed}`] };
}

function homePicture(prompt) {
  const payload = {
    prompt, negative: byId("k-negative").value, width: Number(byId("k-width").value), height: Number(byId("k-height").value), steps: Number(byId("k-steps").value),
  };
  if (byId("k-seed").value !== "") payload.seed = Number(byId("k-seed").value);
  return hostResult("generate", JSON.stringify(payload), "application/json", "Generating…");
}

async function colabPicture(prompt, photos, shape, seed) {
  if (!photos.length && images?.out_of_units && hostReady) return homePicture(prompt);
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("shape", shape);
  form.append("gpu", byId("k-strip").querySelector('[data-part="gpu"]').value || "any");
  if (seed !== null) form.append("seed", String(seed));
  for (const photo of photos) form.append("photos", await shrink(photo), "photo.jpg");
  try {
    const accepted = await call("images/jobs", { method: "POST", body: form });
    void refreshImages();
    return await followPicture(accepted.id);
  } catch (err) {
    await refreshImages();
    // Colab could not start, or stopped: a new picture can still be made at home.
    if (photos.length || !hostReady || !images || images.phase === "ready") throw err;
    return homePicture(prompt);
  }
}

panelFor("kandinsky").addEventListener("submit", (e) => {
  e.preventDefault();
  const prompt = [byId("k-prompt").value.trim(), chosenLook()].filter(Boolean).join(". ");
  if (engine === "home") {
    void runBatch([{ filename: "kandinsky.png", gpu: "Home PC", work: () => homePicture(prompt) }]);
    return;
  }
  const photos = [...sources.kandinsky];
  const shape = byId("k-shape").value;
  const groups = !photos.length ? [[]] : combining() ? [photos] : photos.map((photo) => [photo]);
  const first = byId("k-seed").value === "" ? null : Number(byId("k-seed").value);
  const versions = Array.from({ length: Number(byId("k-count").value) }, (_, index) => index);
  void runBatch(groups.flatMap((group) => versions.map((version) => ({
    // A picture of another shape cannot lie over the original to compare them.
    source: group.length === 1 && shape === "photo" ? group[0] : null,
    filename: group.length === 1 ? outputName(group[0], version ? `edited-${version + 1}` : "edited") : `picture${version ? `-${version + 1}` : ""}.png`,
    gpu: "Google Colab",
    work: () => colabPicture(prompt, group, shape, first === null ? null : first + version),
  }))));
});

/* ---------- take a result further ---------- */

async function sendResultTo(name) {
  const res = await fetch(result.url);
  selectTool(name);
  await addImages(name, [new File([await res.blob()], result.filename, { type: "image/png" })]);
}
byId("edit-result").addEventListener("click", () => void sendResultTo("kandinsky"));
byId("enhance-result").addEventListener("click", () => void sendResultTo("kandinsky-sr"));
