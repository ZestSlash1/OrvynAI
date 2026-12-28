/* What moves in Studio: the mark that slides behind a choice, the button that fills while it works,
   and pictures that form out of grains. Decoration only: everything works the same without it. */

const wantsStill = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- a mark that slides behind the chosen one ---------- */

function slideBehind(group) {
  const mark = document.createElement("span");
  mark.className = "slide-mark";
  mark.setAttribute("aria-hidden", "true");
  group.append(mark);
  const place = () => {
    const chosen = group.querySelector("button.active");
    const seen = Boolean(chosen?.offsetWidth);
    group.classList.toggle("slides", seen);
    if (!seen) { mark.classList.remove("ready"); return; }
    mark.style.translate = `${chosen.offsetLeft}px ${chosen.offsetTop}px`;
    mark.style.width = `${chosen.offsetWidth}px`;
    mark.style.height = `${chosen.offsetHeight}px`;
    // The first time it is simply there; from then on it slides.
    if (!mark.classList.contains("ready")) { void mark.offsetWidth; mark.classList.add("ready"); }
  };
  new ResizeObserver(place).observe(group);
  const choices = new MutationObserver(place);
  group.querySelectorAll("button").forEach((button) => choices.observe(button, { attributes: true, attributeFilter: ["class"] }));
}
document.querySelectorAll(".segments, .tabs").forEach(slideBehind);

/* ---------- a button that fills while it works ---------- */

// `name` is the tool that works, or null when none does. `pct` is null while nobody knows how far it is.
function fillButton(name, pct) {
  for (const [key, tool] of Object.entries(TOOLS)) {
    const button = byId(`${tool.prefix}-submit`);
    const works = key === name;
    button.classList.toggle("working", works);
    button.classList.toggle("unsure", works && pct === null);
    if (works) {
      button.style.setProperty("--done", `${pct ?? 0}%`);
      button.textContent = pct === null ? "Working…" : `Working, ${Math.round(pct)}%`;
    } else if (key === "h3") button.textContent = "Make video"; // the others are named by renderControls
  }
}

/* ---------- a picture out of grains ---------- */

const GRAIN = 3;
const FORM_MS = 1150;

// Covers the picture with grains of the table and takes them away from the bottom up, unevenly.
async function formFromGrains() {
  const picture = byId("main-img");
  if (wantsStill() || picture.classList.contains("hidden")) return;
  const cover = document.createElement("canvas");
  cover.className = "grains";
  byId("viewer").append(cover);
  try {
    await picture.decode();
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    cover.remove(); // replaced by another picture before it was ready
    return;
  }
  const columns = cover.width = Math.ceil(picture.clientWidth / GRAIN);
  const rows = cover.height = Math.ceil(picture.clientHeight / GRAIN);
  const pen = cover.getContext("2d");
  pen.fillStyle = getComputedStyle(document.body).backgroundColor;
  pen.fillRect(0, 0, columns, rows);
  const luck = Float32Array.from({ length: columns * rows }, Math.random);
  const start = performance.now();
  let from = 0; // where the last frame stopped, so that each grain is taken away once
  const step = (now) => {
    const part = Math.min(1, (now - start) / FORM_MS);
    const to = part * 1.5;
    for (let y = 0; y < rows; y++) {
      const wait = 1 - y / rows; // the top comes last
      if (wait > to || wait + 0.5 < from) continue;
      for (let x = 0; x < columns; x++) {
        const goes = wait + luck[y * columns + x] * 0.5;
        if (goes >= from && goes < to) pen.clearRect(x, y, 1, 1);
      }
    }
    from = to;
    if (part < 1 && cover.isConnected) requestAnimationFrame(step);
    else cover.remove();
  };
  requestAnimationFrame(step);
}
