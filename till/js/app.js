import { api, onSignedOut, server, session } from "./api.js";
import { field, formDialog, h, input, select, setBusiness, toast } from "./ui.js";
import { sellView, clearCart } from "./sell.js";
import { billsView } from "./bills.js";
import { roomsView } from "./rooms.js";
import { cashView, productsView, reportsView, stockView } from "./office.js";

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
  ["products", "Products", productsView, ["manage_products"]],
  ["cash", "Cash", cashView, ["take_payment", "view_reports"]],
  ["reports", "Reports", reportsView, ["view_reports"]],
];

const app = document.getElementById("app");

// The strip across the top while the till runs on sample data.
async function demoStrip() {
  const demo = await import("./demo.js");
  const role = select(Object.keys(demo.ROLES).map((r) => [r, r]), state.me.user.name, { onchange: async () => { demo.setRole(role.value); clearCart(); await refreshMe(); draw(); } });
  return h("div.demo", {}, h("p", {}, h("strong", {}, "Demo with sample data."), " Changes stay in this browser."),
    h("label", {}, "View as ", role),
    h("button", { type: "button", onclick: async () => { demo.resetDemo(); clearCart(); await refreshMe(); draw(); toast("Demo reset"); } }, "Reset"),
    h("button", { type: "button", onclick: loginScreen }, "Connect your server"));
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
        if (!server.fixed) { if (!addr.value.trim()) throw new Error("Enter the address of your Django server, or open the demo."); server.url = addr.value; clearCart(); }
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
  !server.fixed && h("button", { type: "button", onclick: () => { server.url = ""; if (server.demo) start(); else location.search = "?demo"; } }, "Open the demo"))));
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
  const strip = server.demo ? await demoStrip() : null;
  if (mine !== drawing) return;
  app.replaceChildren(h("div.shell", { class: strip ? "has-demo" : "" }, strip,
    h("nav.rail", { "aria-label": "Main" },
      h("strong.shop", {}, business.name),
      h("div.links", {}, pages.map((p) => h("a", { href: "#" + p[0], "aria-current": p === page ? "page" : null }, p[1]))),
      h("details.who", {}, h("summary", {}, user.name),
        h("div", {},
          user.admin && h("a", { href: state.me.admin_url, target: "_blank", rel: "noopener" }, "Staff and rights"),
          !server.demo && h("button", { type: "button", onclick: account }, "Change password"),
          h("button", { type: "button", onclick: signOut }, "Sign out")))),
    main));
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
