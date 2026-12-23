// Small helpers for building the page. Text is always set as text, never as HTML.
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name || "div");
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className += " " + v;
    else if (k in el && !["list", "form"].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// Money is handled as whole cents, and quantities as millionths, so totals match the server exactly.
export const cents = (v) => Math.round(Number(v || 0) * 100);
export const lineCents = (qty, price) => Math.floor((Math.round(Number(qty) * 1e6) * cents(price) + 500000) / 1e6);
export const plain = (c) => (c / 100).toFixed(2);

let business = { currency: "KSh", timezone: undefined };
export const setBusiness = (b) => { business = b; };
export function money(c) {
  const s = (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const gap = /[a-z]$/i.test(business.currency) ? "\u00a0" : "";
  return (c < 0 ? "-" : "") + business.currency + gap + s;
}
export const cash = (v) => money(cents(v));
export const qty = (v, unit) => Number(Number(v).toFixed(3)).toLocaleString("en-US", { maximumFractionDigits: 3 }) + (unit === "kg" ? " kg" : "");
export const when = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: business.timezone });
export const dateText = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const addDays = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const METHODS = { cash: "Cash", card: "Card", mobile: "Mobile money" };
export const DEPARTMENTS = { restaurant: "Restaurant", pub: "Pub", butchery: "Butchery", rooms: "Rooms" };

export function toast(message, bad) {
  const t = h("div.toast", { class: bad ? "bad" : "" }, message);
  const box = document.getElementById("toasts");
  box.replaceChildren(t);
  // Shown again each time, so it sits above any open dialog.
  if (box.showPopover) { box.popover = "manual"; if (box.matches(":popover-open")) box.hidePopover(); box.showPopover(); }
  setTimeout(() => t.remove(), bad ? 7000 : 3500);
}

// Runs an async action from a button: blocks double taps and shows any error.
export async function busy(button, work) {
  if (button.disabled) return;
  button.disabled = true;
  try { return await work(); }
  catch (e) { toast(e.message, true); }
  finally { button.disabled = false; }
}

export function dialog(title, ...body) {
  const d = h("dialog", { "aria-label": title },
    h("header", {}, h("h2", {}, title), h("button.quiet", { type: "button", "aria-label": "Close", onclick: () => d.close() }, "Close")),
    h("div.dialog-body", {}, body));
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

let fieldId = 0;
export function field(label, input, hint) {
  input.id ||= "f" + ++fieldId;
  if (input.type === "checkbox") return h("label.check", { htmlFor: input.id }, input, label);
  return h("div.field", {}, h("label", { htmlFor: input.id }, label), input, hint && h("small", {}, hint));
}
export const input = (props) => h("input", { type: "text", autocomplete: "off", ...props });
export const amount = (props) => input({ inputMode: "decimal", ...props });
export const select = (options, value, props) => h("select", props, options.map(([v, t]) => h("option", { value: v, selected: String(v) === String(value) }, t)));

export function formDialog(title, content, button, submit, { danger } = {}) {
  const error = h("p.error", { role: "alert", hidden: true });
  const go = h("button.primary", { type: "submit", class: danger ? "danger" : "" }, button);
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      go.disabled = true;
      error.hidden = true;
      try { await submit(d); d.close(); }
      catch (err) { error.textContent = err.message; error.hidden = false; error.scrollIntoView({ block: "nearest" }); }
      finally { go.disabled = false; }
    },
  }, content, error, go);
  const d = dialog(title, form);
  form.querySelector("input:not([type=checkbox]):not([type=radio]), select")?.focus();
  return d;
}

export function keypad(target) {
  const press = (k) => {
    if (k === "Delete") target.value = target.value.slice(0, -1);
    else if (k !== "." || !target.value.includes(".")) target.value += k;
    target.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return h("div.keypad", {}, ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "Delete"].map((k) =>
    h("button", { type: "button", onclick: () => press(k) }, k)));
}

export function choices(options, value, onpick, label) {
  const buttons = options.map(([v, t]) => h("button", { type: "button", "data-value": v, "aria-pressed": String(v === value), onclick: () => {
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === v)));
    onpick(v);
  } }, t));
  return h("div.choices", { role: "group", "aria-label": label }, buttons);
}

export function table(heads, body, empty) {
  if (!body.length) return h("p.empty", {}, empty);
  return h("div.scroll", {}, h("table", {}, h("thead", {}, h("tr", {}, heads.map((t) => h("th", { class: t.startsWith("#") ? "num" : "" }, t.replace("#", ""))))),
    h("tbody", {}, body.map((r) => h("tr", {}, r.map((c, i) => h("td", { class: heads[i].startsWith("#") ? "num" : "" }, c)))))));
}

export function printNode(node) {
  document.getElementById("print").replaceChildren(node);
  window.print();
}

export function receipt(o, b) {
  const row = (a, z, cls) => h("div.r", { class: cls }, h("span", {}, a), h("span", {}, z));
  return h("div.receipt", {},
    h("h1", {}, b.name), b.address && h("p", {}, b.address), b.phone && h("p", {}, b.phone),
    row(`Bill ${o.id}`, when(o.closed_at || o.created_at)), row("Served by", o.staff), o.table && row("For", o.table), o.guest && row("Guest", o.guest),
    h("hr"),
    o.items.map((i) => [row(i.name, cash(i.amount)), h("p.sub", {}, `${qty(i.qty, i.unit)} x ${cash(i.price)}`)]),
    h("hr"),
    Number(o.discount) > 0 && [row("Subtotal", cash(o.subtotal)), row("Discount", "-" + cash(o.discount))],
    row("Total", cash(o.total), "big"),
    Number(o.tax) > 0 && row(`${b.tax_name} included`, cash(o.tax)),
    o.payments.map((p) => [row(METHODS[p.method] + (p.reference ? ` ${p.reference}` : ""), cash(p.tendered || p.amount)),
      p.tendered && cents(p.tendered) > cents(p.amount) && row("Change", money(cents(p.tendered) - cents(p.amount)))]),
    o.status === "open" && h("p.stamp", {}, "Not yet paid"), o.status === "room" && h("p.stamp", {}, "Charged to room"), o.status === "void" && h("p.stamp", {}, "Void"),
    b.till_number && h("p.till-number", {}, "Till number ", h("strong", {}, b.till_number)),
    b.receipt_footer && h("p.foot", {}, b.receipt_footer));
}

export function downloadCsv(name, rows) {
  // A leading apostrophe stops a spreadsheet from running text as a formula.
  const cell = (v) => `"${String(typeof v === "string" && /^[=+\-@\t]/.test(v) && isNaN(v) ? "'" + v : v ?? "").replaceAll('"', '""')}"`;
  const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
