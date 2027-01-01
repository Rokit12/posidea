// The menu on the website. It comes from, in this order:
// 1. the Django server, live, once its address is in till/config.js
// 2. the till on this same device, as a preview for the owner
// 3. site/menu.json, the menu file downloaded from the till's Admin page
import { buildMenu } from "../till/js/menu-data.js";

const list = document.getElementById("list"), tabs = document.getElementById("tabs"), note = document.getElementById("menunote");
const make = (tag, text, cls) => { const el = document.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const server = (window.POS_CONFIG?.API_URL || stored("pos-server") || "").trim().replace(/\/+$/, "");
let menu = null, open = null;

async function read() {
  if (server) return [await get(`${server}/api/menu/`), ""];
  try {
    const till = JSON.parse(stored("pos-demo-3"));
    if (till?.products) return [buildMenu(till, "KSh"), "Preview from the till on this device. Customers do not see these prices yet."];
  } catch { /* Nothing usable here, so use the published menu. */ }
  return [await get("site/menu.json"), ""];
}
async function get(url) {
  const r = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

function price(item) {
  if (item.price === null || item.price === undefined || !(Number(item.price) > 0)) return "";
  const n = Number(item.price), gap = /[a-z]$/i.test(menu.currency) ? "\u00a0" : "";
  return menu.currency + gap + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

function draw() {
  const now = menu.departments.find((d) => d.id === open) || menu.departments[0];
  tabs.replaceChildren(...menu.departments.map((d) => {
    const b = make("button", d.name);
    b.type = "button"; b.role = "tab"; b.id = `tab-${d.id}`; b.tabIndex = d === now ? 0 : -1;
    b.setAttribute("aria-selected", String(d === now)); b.setAttribute("aria-controls", "list");
    b.addEventListener("click", () => { open = d.id; draw(); });
    return b;
  }));
  if (!now) return list.replaceChildren(make("p", "The menu is being updated. Ask at the counter for today\u2019s food and prices."));
  list.setAttribute("aria-labelledby", `tab-${now.id}`);
  list.replaceChildren(...now.categories.map((c) => {
    const box = make("div"), ul = make("ul");
    for (const i of c.items) {
      const li = make("li"), cost = price(i);
      li.append(make("span", i.name));
      if (cost) { const p = make("strong", cost); if (i.unit === "kg") p.append(make("small", " a kilo")); li.append(p); }
      ul.append(li);
    }
    box.append(make("h3", c.name), ul);
    return box;
  }));
}

async function load() {
  try {
    let about;
    [menu, about] = await read();
    if (server && typeof menu.till_number === "string") window.showTill(menu.till_number);
    const priced = menu.departments.some((d) => d.categories.some((c) => c.items.some(price)));
    note.textContent = about || (priced ? "" : "Ask at the counter for today\u2019s prices.");
    note.hidden = !note.textContent;
    draw();
  } catch {
    if (menu) return; // Keep showing the menu that did load.
    list.replaceChildren(make("p", "The menu could not be loaded. Check your connection and reload, or ask at the counter."));
  }
}

tabs.addEventListener("keydown", (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step || !menu) return;
  const ids = menu.departments.map((d) => d.id), at = ids.indexOf(tabs.querySelector("[aria-selected=true]").id.slice(4));
  open = ids[(at + step + ids.length) % ids.length];
  draw(); document.getElementById(`tab-${open}`).focus();
});
for (const a of document.querySelectorAll("[data-dept]")) a.addEventListener("click", () => { open = a.dataset.dept; if (menu) draw(); });
addEventListener("storage", (e) => { if (!server && e.key === "pos-demo-3") load(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
await load();
if (location.hash === "#menu") document.getElementById("menu").scrollIntoView();
