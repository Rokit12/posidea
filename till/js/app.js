import { api, onSignedOut, server, session } from "./api.js";
import { field, formDialog, h, input, setBusiness, toast } from "./ui.js";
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

const PASSWORD_HINT = "At least 8 characters, not only numbers";

function clearDevice(title, text) {
  const word = input({ required: true, autocapitalize: "characters" });
  formDialog(title, [text, h("p", {}, "Clearing removes every product, sale, booking and account on this device and brings back the sample items. It cannot be undone."), field("Type CLEAR to go on", word)], "Clear this device", async () => {
    if (word.value.trim().toUpperCase() !== "CLEAR") throw new Error("Type the word CLEAR.");
    (await import("./demo.js")).resetDemo(); signOut(); toast("Device cleared");
  }, { danger: true });
}

function frame(title, content) {
  document.querySelectorAll("dialog").forEach((d) => d.close());
  app.replaceChildren(h("main.login", {}, h("div.card", {}, h("a.logo", { href: "../", title: "Back to website" }, h("img", { src: "icon.svg", alt: "", width: 56, height: 56 }), h("h1", {}, "StopOver Chomazone")), h("p", {}, title), content, h("a.back", { href: "../" }, "Back to website"))));
}
function signInForm(fields, label, send) {
  const error = h("p.error", { role: "alert", hidden: true }), button = h("button.primary", { type: "submit" }, label);
  return h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      if (button.disabled) return;
      button.disabled = true; error.hidden = true;
      try { session.token = (await send()).token; await start(); }
      catch (err) { error.textContent = err.message; error.hidden = false; }
      finally { button.disabled = false; }
    },
  }, fields, error, button);
}

// The first time the till opens on a device with no server, the owner makes their own sign-in.
function setupScreen() {
  const name = input({ name: "name", autocomplete: "name", required: true, maxLength: 60 }), user = input({ name: "username", autocomplete: "username", required: true, autocapitalize: "none", maxLength: 30 });
  const pass = input({ type: "password", autocomplete: "new-password", required: true }), again = input({ type: "password", autocomplete: "new-password", required: true });
  frame("Create the owner\u2019s sign-in for this device", [signInForm([field("Your name", name), field("Username", user), field("Password", pass, PASSWORD_HINT), field("Password again", again)], "Create and sign in", async () => {
    if (pass.value !== again.value) throw new Error("The two passwords are not the same.");
    return api("setup/", { name: name.value, username: user.value, password: pass.value });
  }), h("button.quiet", { type: "button", onclick: () => loginScreen(true) }, "I have a server address")]);
  name.focus();
}

async function loginScreen(connecting = false) {
  if (server.demo && !connecting && !(await import("./demo.js")).hasOwner()) return setupScreen();
  const local = server.demo && !connecting;
  const user = input({ name: "username", autocomplete: "username", required: true, autocapitalize: "none" });
  const pass = input({ type: "password", name: "password", autocomplete: "current-password", required: true });
  const addr = input({ type: "url", value: server.url, required: !local && !server.fixed, placeholder: "https://yourname.pythonanywhere.com" });
  frame("Sign in", [signInForm([!local && !server.fixed && field("Address of your Django server", addr), field("Username", user), field("Password", pass)], "Sign in", () => {
    if (!local && !server.fixed) { server.url = addr.value; clearCart(); }
    return api("login/", { username: user.value.trim(), password: pass.value });
  }),
  local && h("button.quiet", { type: "button", onclick: () => clearDevice("Forgot the password", h("p", {}, "The owner or a manager can set a new password for you: Admin, then Staff and rights. If the owner\u2019s own password is lost, the only way back in is to clear this device.")) }, "Forgot the password?"),
  local ? h("button.quiet", { type: "button", onclick: () => loginScreen(true) }, "Connect your server")
    : !server.fixed && h("button.quiet", { type: "button", onclick: () => { server.url = ""; if (server.demo) loginScreen(); else location.search = "?demo"; } }, "Use this device without a server")]);
  (!local && !server.url && !server.fixed ? addr : user).focus();
}

function signOut() {
  session.token = null; state.me = null; clearCart(); document.querySelectorAll("dialog").forEach((d) => d.close()); loginScreen();
}

function account() {
  const now = input({ type: "password", autocomplete: "current-password", required: true });
  const next = input({ type: "password", autocomplete: "new-password", required: true });
  formDialog("Change password", [field("Current password", now), field("New password", next, PASSWORD_HINT)], "Change password", async () => {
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
  app.replaceChildren(h("div.shell", {},
    h("nav.rail", { "aria-label": "Main" },
      h("div.shop", {}, h("a", { href: "../", title: "Back to website" }, h("img", { src: "icon.svg", alt: "", width: 36, height: 36 }), business.name),
        server.demo && h("small", {}, "Saved on this device only")),
      h("div.links", {}, pages.map((p) => h("a", { href: "#" + p[0], "aria-current": p === page ? "page" : null }, p[1])), h("a.back", { href: "../" }, "Back to website")),
      h("details.who", {}, h("summary", {}, user.name),
        h("div", {},
          user.admin && h("a", { href: state.me.admin_url, target: "_blank", rel: "noopener" }, "Staff and rights"),
          h("button", { type: "button", onclick: account }, "Change password"),
          server.demo && user.owner && h("button", { type: "button", onclick: () => clearDevice("Clear this device", null) }, "Clear this device"),
          h("button", { type: "button", onclick: signOut }, "Sign out")))),
    main));
  app.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  if (!page) { main.replaceChildren(h("p.empty", {}, "Your account has no rights yet. Ask a manager to give you a role.")); return; }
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
if (session.token) start().catch((e) => { if (session.token) app.replaceChildren(h("div.empty", {}, h("p", {}, e.message), h("button", { type: "button", onclick: () => location.reload() }, "Try again"))); });
else loginScreen();
