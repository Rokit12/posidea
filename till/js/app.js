import { api, onSignedOut, server, session } from "./api.js";
import { field, formDialog, h, input, select, setBusiness, toast } from "./ui.js";
import { sellView, clearCart } from "./sell.js";
import { billsView } from "./bills.js";
import { roomsView } from "./rooms.js";
import { adminView } from "./admin.js";
import { cashView, reportsView, stockView } from "./office.js";

export const state = { me: null, catalog: { categories: [], products: [] } };
export const can = (...rights) => rights.some((r) => state.me.rights.includes(r));
export async function loadCatalog() { return (state.catalog = await api("catalog/")); }
export async function refreshMe() { state.me = await api("me/"); setBusiness(state.me.business); }
export const go = (name) => { location.hash === "#" + name ? draw() : (location.hash = name); };

const PAGES = [
  ["sell", "Sell", sellView, ["sell_restaurant", "sell_pub", "sell_butchery", "take_payment"]],
  ["bills", "Bills", billsView, ["sell_restaurant", "sell_pub", "sell_butchery", "take_payment", "view_all_sales"]],
  ["rooms", "Rooms", roomsView, ["manage_rooms"]],
  ["stock", "Stock", stockView, ["manage_stock"]],
  ["cash", "Cash", cashView, ["take_payment", "view_reports"]],
  ["reports", "Reports", reportsView, ["view_reports"]],
  ["admin", "Admin", adminView, ["manage_products"]],
];

const app = document.getElementById("app");

// Extra choices in the account menu while no server is connected and the till runs in this browser.
async function localMenu() {
  const local = await import("./demo.js");
  const role = select(Object.keys(local.ROLES).map((r) => [r, r]), state.me.user.name, { onchange: async () => { local.setRole(role.value); clearCart(); await refreshMe(); draw(); } });
  return [h("label", {}, "View as", role),
    h("button", { type: "button", onclick: loginScreen }, "Connect your server"),
    h("button", { type: "button", onclick: () => formDialog("Clear this device", [h("p", {}, "This removes every sale, booking and change made on this device and brings back the sample items. It cannot be undone.")], "Clear this device", async () => {
      local.resetDemo(); clearCart(); await refreshMe(); draw(); toast("Device cleared");
    }, { danger: true }) }, "Clear this device")];
}

function loginScreen() {
  document.querySelectorAll("dialog").forEach((d) => d.close());
  const user = input({ name: "username", autocomplete: "username", required: true, autocapitalize: "none" });
  const pass = input({ type: "password", name: "password", autocomplete: "current-password", required: true });
  const addr = input({ type: "url", value: server.url, placeholder: "https://yourname.pythonanywhere.com" });
  const error = h("p.error", { role: "alert", hidden: true });
  const button = h("button.primary", { type: "submit" }, "Sign in");
  app.replaceChildren(h("main.login", {}, h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true; error.hidden = true;
      try {
        if (!server.fixed) { if (!addr.value.trim()) throw new Error("Enter the address of your Django server, or use the till without one."); server.url = addr.value; clearCart(); }
        const data = await api("login/", { username: user.value.trim(), password: pass.value });
        session.token = data.token;
        await start();
      } catch (err) { error.textContent = err.message; error.hidden = false; }
      finally { button.disabled = false; }
    },
  }, h("img", { src: "icon.svg", alt: "", width: 56, height: 56 }), h("h1", {}, "StopOver Chomazone"), h("p", {}, "Sign in to the till"),
  field("Username", user), field("Password", pass),
  !server.fixed && h("details", { open: !server.url || server.demo }, h("summary", {}, "Server address"), field("Address of your Django server", addr)),
  error, button,
  !server.fixed && h("button", { type: "button", onclick: () => { server.url = ""; if (server.demo) start(); else location.search = "?demo"; } }, "Use without a server"))));
  (server.url ? user : addr).focus();
}

function signOut() {
  session.token = null; state.me = null; clearCart(); location.hash = ""; loginScreen();
}

function account() {
  const now = input({ type: "password", autocomplete: "current-password", required: true });
  const next = input({ type: "password", autocomplete: "new-password", required: true });
  formDialog("Change password", [field("Current password", now), field("New password", next, "At least 8 characters, not only numbers")], "Change password", async () => {
    session.token = (await api("password/", { current: now.value, new: next.value })).token;
    toast("Password changed");
  });
}

let drawing = 0;
async function draw() {
  if (!state.me) return;
  const pages = PAGES.filter((p) => can(...p[3]));
  const page = pages.find((p) => "#" + p[0] === location.hash) || pages[0];
  const mine = ++drawing;
  const main = h("main", { class: page ? "page-" + page[0] : "" }, h("p.empty", {}, "Loading"));
  const { user, business } = state.me;
  document.title = `${page ? page[1] : "Till"} | ${business.name}`;
  const extra = server.demo ? await localMenu() : null;
  if (mine !== drawing) return;
  app.replaceChildren(h("div.shell", {},
    h("nav.rail", { "aria-label": "Main" },
      h("strong.shop", {}, business.name, extra && h("small", {}, "Saved on this device only")),
      h("div.links", {}, pages.map((p) => h("a", { href: "#" + p[0], "aria-current": p === page ? "page" : null }, p[1]))),
      h("details.who", {}, h("summary", {}, user.name),
        h("div", {},
          user.admin && h("a", { href: state.me.admin_url, target: "_blank", rel: "noopener" }, "Staff and rights"),
          !server.demo && h("button", { type: "button", onclick: account }, "Change password"),
          extra || h("button", { type: "button", onclick: signOut }, "Sign out")))),
    main));
  app.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  if (!page) { main.replaceChildren(h("p.empty", {}, "Your account has no rights yet. Ask a manager to give you a role in the admin site.")); return; }
  try {
    const content = await page[2]();
    if (mine === drawing) main.replaceChildren(...[content].flat());
  } catch (e) {
    if (mine === drawing && state.me) main.replaceChildren(h("div.empty", {}, h("p", {}, e.message), h("button", { type: "button", onclick: draw }, "Try again")));
  }
}

async function start() {
  await refreshMe();
  await draw();
}

onSignedOut(() => { if (state.me) toast("Your sign-in has ended. Sign in again.", true); state.me = null; loginScreen(); });
addEventListener("hashchange", draw);
if (session.token || server.demo) start().catch((e) => { if (session.token || server.demo) app.replaceChildren(h("div.empty", {}, h("p", {}, e.message), h("button", { type: "button", onclick: () => location.reload() }, "Try again"))); });
else loginScreen();
