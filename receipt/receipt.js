import { unpack } from "../till/js/receipt-link.js";
import { h, receipt, setBusiness } from "../till/js/ui.js";

const main = document.getElementById("main"), d = window.DETAILS || {};
const call = d.phone && h("a", { href: `tel:${d.phone.replace(/[^\d+]/g, "").replace(/^0/, "+254")}` }, "Call us");

async function read() {
  const code = location.hash.slice(1);
  if (!code) throw new Error("none");
  if (!code.startsWith("u.")) return { order: unpack(code), business: { name: "StopOver Chomazone", address: d.place, phone: d.phone, currency: "KSh", till_number: d.till, tax_name: "Tax", receipt_footer: "Thank you, come again" } };
  const root = (window.POS_CONFIG?.API_URL || "").trim().replace(/\/+$/, "");
  if (!root || !/^u\.[0-9a-f-]{36}$/i.test(code)) throw new Error("bad");
  let r;
  try { r = await fetch(`${root}/api/receipt/${code.slice(2)}/`, { cache: "no-store", signal: AbortSignal.timeout(20000) }); } catch { throw new Error("offline"); }
  if (!r.ok) throw new Error(r.status === 404 ? "bad" : "offline");
  return r.json();
}

async function show() {
  try {
    const { order, business } = await read();
    setBusiness(business);
    const paper = receipt(order, business);
    main.replaceChildren(paper, h("div.do", {}, h("button", { type: "button", onclick: () => window.print() }, "Save or print"), call, h("a", { href: "../" }, "Our website")),
      h("p.small", {}, "To keep this receipt, save it as a PDF or take a screenshot."));
    document.title = `Receipt ${order.id} | ${business.name}`;
  } catch (e) {
    const offline = e.message === "offline";
    main.replaceChildren(h("div.problem", {}, h("h1", {}, offline ? "The receipt could not be loaded" : "This receipt was not found"),
      h("p", {}, offline ? "Check your internet connection and try again." : "Scan the QR code again and keep the whole code in view. If it still does not open, ask at the counter.")),
    h("div.do", {}, offline && h("button", { type: "button", onclick: show }, "Try again"), call, h("a", { href: "../" }, "Our website")));
  }
}
addEventListener("hashchange", show);
show();
