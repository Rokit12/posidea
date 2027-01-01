import { api } from "./api.js";
import { can, go, loadCatalog, refreshMe, state } from "./app.js";
import { fullReceipt, qrCode, receiptLink } from "./receipt-link.js";
import { amount, busy, cash, cents, choices, DEPARTMENTS, dialog, field, formDialog, h, input, keypad, lineCents, METHODS, money, plain, printNode, qty, toast } from "./ui.js";

const KEY = "pos-bill";
const blank = () => ({ uuid: crypto.randomUUID(), table: "", discount: 0, items: [] });
let cart = JSON.parse(sessionStorage.getItem(KEY) || "null") || blank();
let department = null, category = null, search = "";

const keep = () => sessionStorage.setItem(KEY, JSON.stringify(cart));
export function clearCart() { cart = blank(); keep(); }
export const cartInUse = () => cart.items.length > 0;
export function openBill(o) {
  cart = { id: o.id, version: o.version, table: o.table, discount: cents(o.discount),
    items: o.items.map((i) => ({ id: i.id, product: i.product, name: i.name, unit: i.unit, price: i.price, qty: Number(i.qty), saved: Number(i.qty), note: i.note })) };
  keep(); go("sell");
}
const subtotal = () => cart.items.reduce((s, i) => s + lineCents(i.qty, i.price), 0);
const total = () => subtotal() - cart.discount;

export async function needShift() {
  if (state.me.shift) return true;
  return new Promise((done) => {
    const float = amount({ value: "0", required: true });
    let ok = false;
    const d = formDialog("Open your cash shift", [h("p", {}, "Count the cash in the drawer before you take payments."), field("Cash in the drawer", float)], "Open shift", async () => {
      await api("shift/open/", { opening_cash: float.value }); await refreshMe(); ok = true; toast("Shift opened");
    });
    d.addEventListener("close", () => done(ok));
  });
}

// Takes one or more payments that add up to `due` cents. `send` receives the list.
export function payDialog(title, due, send, { rooms, label = "Take payment" } = {}) {
  let method = "cash";
  const parts = [];
  const left = () => due - parts.reduce((s, p) => s + p.cents, 0);
  const pay = amount({ className: "readout", "aria-label": "Amount" });
  const ref = input({ maxLength: 60 });
  const info = h("p.change", { "aria-live": "polite" });
  const list = h("ul.parts");
  const error = h("p.error", { role: "alert", hidden: true });
  const quick = h("div.quick");
  const tillNumber = state.me.business.till_number && h("p", {}, "Customer pays to till number ", h("strong", {}, state.me.business.till_number));
  const refField = field("Reference or code (optional)", ref);
  const go = h("button.primary", { type: "submit" });
  const typed = () => (pay.value.trim() === "" ? left() : cents(pay.value));
  const paint = () => {
    const v = typed(), over = v - left();
    info.textContent = Number.isNaN(v) ? "Enter a number" : over > 0 ? (method === "cash" ? `Change ${money(over)}` : "More than the amount due") : over < 0 ? `${money(-over)} will still be due` : "Exact amount";
    go.textContent = over < 0 ? `Add ${money(v)}, then the rest` : label;
    refField.hidden = method === "cash";
    if (tillNumber) tillNumber.hidden = method !== "mobile";
    pay.placeholder = plain(left());
    const steps = [...new Set([50, 100, 200, 500, 1000, 2000, 5000].map((n) => Math.ceil(left() / (n * 100)) * n * 100))].filter((n) => n > left()).slice(0, 4);
    quick.replaceChildren(...(method === "cash" ? steps.map((n) => h("button", { type: "button", onclick: () => { pay.value = plain(n); paint(); } }, money(n))) : []));
    list.replaceChildren(...parts.map((p) => h("li", {}, `${METHODS[p.method]} ${money(p.cents)}`)));
  };
  pay.addEventListener("input", paint);
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      error.hidden = true;
      const v = typed(), use = Math.min(v, left());
      try {
        if (!(v > 0)) throw new Error("Enter an amount above zero.");
        if (v > left() && method !== "cash") throw new Error("Only cash can be more than the amount due.");
        const part = { cents: use, method, amount: plain(use), reference: method === "cash" ? "" : ref.value, ...(method === "cash" && { tendered: plain(v) }) };
        if (use < left()) { parts.push(part); pay.value = ref.value = ""; paint(); return; }
        go.disabled = true;
        await send([...parts, part].map(({ cents: _, ...p }) => p), v - use);
        d.close();
      } catch (err) { error.textContent = err.message; error.hidden = false; }
      finally { go.disabled = false; }
    },
  },
  h("p.due", {}, "Due ", h("strong", {}, money(due))), list,
  choices(Object.entries(METHODS), method, (m) => { method = m; pay.value = ""; paint(); }, "Payment method"),
  tillNumber, pay, quick, keypad(pay), info, refField, error, go, rooms);
  const d = dialog(title, form);
  paint(); pay.focus();
  return d;
}

function doneDialog(o, change) {
  const d = dialog(o.status === "room" ? "Charged to room" : "Paid",
    h("p.due", {}, o.status === "room" ? o.guest : change > 0 ? ["Give change ", h("strong", {}, money(change))] : ["Total ", h("strong", {}, cash(o.total))]),
    h("div.scan", {}, qrCode(receiptLink(o)), h("p", {}, "Let the customer scan this to get the receipt on their phone.")),
    h("div.actions", {}, h("button", { type: "button", onclick: () => printNode(fullReceipt(o, state.me.business)) }, "Print receipt"),
      h("button.primary", { type: "button", onclick: () => d.close() }, "New sale")));
}

export async function sellView() {
  await loadCatalog();
  // A department with nothing on sale is left out, unless that would leave none.
  const allowed = ["restaurant", "pub", "butchery"].filter((d) => can("sell_" + d));
  const stocked = new Set(state.catalog.products.filter((p) => p.active).map((p) => state.catalog.categories.find((c) => c.id === p.category).department));
  const depts = allowed.some((d) => stocked.has(d)) ? allowed.filter((d) => stocked.has(d)) : allowed;
  if (!depts.includes(department)) department = depts[0] || null;
  const wall = h("div.wall"), cats = h("div.cats"), docket = h("aside.docket", { "aria-label": "Current bill" }), peek = h("button.peek", { type: "button", onclick: () => { docket.classList.add("up"); } });
  const find = input({ type: "search", placeholder: "Search or scan a barcode", "aria-label": "Search products", value: search });
  const inBill = (id) => cart.items.filter((i) => i.product === id).reduce((s, i) => s + i.qty - (i.saved || 0), 0);

  function add(p) {
    if (p.unit === "kg") return weigh(p);
    const line = cart.items.find((i) => i.product === p.id && !i.note && Number(i.price) === Number(p.price));
    if (line) line.qty += 1;
    else cart.items.push({ product: p.id, name: p.name, unit: p.unit, price: p.price, qty: 1, note: "" });
    changed();
  }

  function weigh(p, line) {
    let mode = "kg";
    const value = amount({ className: "readout scale", "aria-label": "Weight", inputMode: "decimal" });
    const result = h("p.change", { "aria-live": "polite" });
    const price = line ? line.price : p.price;
    const weight = () => { const v = Number(value.value); return mode === "kg" ? Math.round(v * 1000) / 1000 : Math.round((cents(v) / cents(price)) * 1e6) / 1e6; };
    const paint = () => {
      const w = weight();
      result.textContent = !(w > 0) || !isFinite(w) ? `${cash(price)} a kilo` : mode === "kg" ? `${qty(w, "kg")} comes to ${money(lineCents(w, price))}` : `Cut ${qty(w, "kg")}`;
      value.setAttribute("aria-label", mode === "kg" ? "Weight in kilograms" : "Amount of money");
    };
    value.addEventListener("input", paint);
    formDialog(p.name, [
      Number(price) > 0 && choices([["kg", "By weight (kg)"], ["money", `By amount (${state.me.business.currency})`]], mode, (m) => { mode = m; value.value = ""; paint(); value.focus(); }, "Sell by"),
      value, result,
      h("div.quick", {}, [["Quarter", 0.25], ["Half", 0.5], ["1 kg", 1], ["2 kg", 2]].map(([t, w]) => h("button", { type: "button", onclick: () => { value.value = mode === "kg" ? w : plain(lineCents(w, price)); paint(); } }, t))),
      keypad(value)], line ? "Change weight" : "Add to bill", async () => {
      const w = weight();
      if (!(w > 0) || !isFinite(w)) throw new Error("Enter a weight or an amount.");
      if (line) { checkLess(line, w); line.qty = w; } else cart.items.push({ product: p.id, name: p.name, unit: "kg", price: p.price, qty: w, note: "" });
      changed();
    });
    paint(); value.focus();
  }

  function checkLess(line, n) {
    if (n < (line.saved || 0) && !can("void_sale")) throw new Error("This item is already on a saved bill. Ask a manager to remove it.");
  }
  function setQty(line, n) {
    try { checkLess(line, n); } catch (e) { return toast(e.message, true); }
    if (n <= 0) cart.items.splice(cart.items.indexOf(line), 1); else line.qty = n;
    changed();
  }

  function editLine(line) {
    const note = input({ value: line.note, maxLength: 120, placeholder: "No onions, cut small" });
    formDialog(line.name, [field("Note for this item", note)], "Save note", async () => { line.note = note.value.trim(); changed(); });
  }

  function discountDialog() {
    let mode = "money";
    const v = amount({ value: cart.discount ? plain(cart.discount) : "" });
    formDialog("Discount", [choices([["money", "Amount"], ["percent", "Percent"]], mode, (m) => { mode = m; v.value = ""; v.focus(); }, "Discount by"), field("Discount", v, "Clear it to remove the discount")], "Apply discount", async () => {
      const n = Number(v.value || 0), c = mode === "money" ? cents(n) : Math.round((subtotal() * n) / 100);
      if (!(c >= 0) || c > subtotal()) throw new Error("The discount must be between zero and the bill total.");
      cart.discount = c; changed();
    });
  }

  async function send(action, extra = {}) {
    const expected = total(), wanted = { hold: "open", pay: "paid", room: "room" }[action];
    const data = { action, uuid: cart.uuid, version: cart.version, table: cart.table, discount: plain(cart.discount),
      items: cart.items.map((i) => ({ id: i.id, product: i.product, qty: i.qty.toFixed(6), note: i.note })), ...extra };
    let o;
    try { o = await api(cart.id ? `orders/${cart.id}/` : "orders/", data, cart.id ? "PUT" : "POST"); }
    catch (e) {
      if (e.status === 409 || e.status === 400) { await loadCatalog().then(reprice).catch(() => {}); }
      throw e;
    }
    if (o.status !== wanted || cents(o.total) !== expected) {
      // An earlier try had reached the server although no answer came back.
      if (o.status === "open") { openBill(o); } else { clearCart(); changed(); go("bills"); }
      throw new Error(`Bill ${o.id} had already been saved. Check it before you go on.`);
    }
    clearCart();
    await loadCatalog().catch(() => {});
    changed();
    docket.classList.remove("up");
    return o;
  }

  function reprice() {
    for (const i of cart.items) if (!i.id) { const p = state.catalog.products.find((x) => x.id === i.product); if (p) i.price = p.price; }
    changed();
  }

  async function pay() {
    if (!(await needShift())) return;
    if (total() === 0) { const o = await send("pay", { payments: [] }); return doneDialog(o, 0); }
    const guests = await api("guests/");
    const rooms = guests.length > 0 && h("details.rooms-pay", {}, h("summary", {}, "Charge to a room"), guests.map((g) => h("button", { type: "button", onclick: (e) => busy(e.target, async () => {
      const o = await send("room", { stay: g.id }); d.close(); doneDialog(o, 0);
    }) }, `Room ${g.room}, ${g.guest}`)));
    const d = payDialog("Take payment", total(), async (payments, change) => { const o = await send("pay", { payments }); doneDialog(o, change); }, { rooms });
  }

  function paintCats() {
    const list = state.catalog.categories.filter((c) => c.department === department && state.catalog.products.some((p) => p.category === c.id && p.active));
    if (!list.some((c) => c.id === category)) category = null;
    cats.replaceChildren(...[[null, "Everything"], ...list.map((c) => [c.id, c.name])].map(([id, name]) => h("button", { type: "button", "aria-pressed": String(id === category), onclick: () => { category = id; paintCats(); paintWall(); } }, name)));
  }

  function paintWall() {
    const names = Object.fromEntries(state.catalog.categories.map((c) => [c.id, c]));
    const words = search.trim().toLowerCase();
    const show = state.catalog.products.filter((p) => p.active && (words
      ? can("sell_" + names[p.category].department) && (p.name.toLowerCase().includes(words) || p.code.toLowerCase() === words)
      : names[p.category].department === department && (!category || p.category === category)));
    wall.className = "wall " + (department || "");
    if (!depts.length) return wall.replaceChildren(h("p.empty", {}, "Open a saved bill from Bills to take its payment."));
    if (!show.length) return wall.replaceChildren(h("p.empty", {}, words ? `Nothing matches "${search}".` : "Nothing on sale here yet. Add products under Admin."));
    wall.replaceChildren(...show.map((p) => {
      const left = p.track_stock ? Number(p.stock) - inBill(p.id) : null;
      return h("button.tile", { type: "button", class: names[p.category].department, onclick: () => add(p) },
        h("span.name", {}, p.name), h("span.price", {}, cash(p.price), p.unit === "kg" && h("small", {}, " a kilo")),
        left !== null && h("span.left", { class: left <= Number(p.low_stock) ? "low" : "" }, left > 0 ? `${qty(left, p.unit)} left` : "None left"));
    }));
  }

  function paintDocket() {
    const count = cart.items.length;
    peek.hidden = !count;
    peek.replaceChildren(h("span", {}, `${count} ${count === 1 ? "item" : "items"}`), h("strong", {}, money(total())), "View bill");
    docket.replaceChildren(
      h("div.paper", {},
        h("header", {}, h("h2", {}, cart.id ? `Bill ${cart.id}` : "New bill"),
          h("button.quiet.hide-bill", { type: "button", onclick: () => docket.classList.remove("up") }, "Back to items"),
          (count > 0 || cart.id) && h("button.quiet", { type: "button", onclick: () => { clearCart(); changed(); } }, cart.id ? "Leave unchanged" : "Clear")),
        h("label.for", {}, "Table or name", input({ value: cart.table, maxLength: 40, oninput: (e) => { cart.table = e.target.value; keep(); } })),
        count ? h("ul.lines", {}, cart.items.map((i) => h("li", {},
          h("div.what", {}, h("span", {}, i.name), h("strong", {}, money(lineCents(i.qty, i.price)))),
          i.note && h("p.note", {}, i.note),
          h("div.how", {},
            i.unit === "kg" ? h("button", { type: "button", "aria-label": `Change weight of ${i.name}`, onclick: () => weigh({ name: i.name }, i) }, qty(i.qty, "kg"))
              : h("span.step", {}, h("button", { type: "button", "aria-label": `One less ${i.name}`, onclick: () => setQty(i, i.qty - 1) }, "\u2212"), h("b", {}, i.qty), h("button", { type: "button", "aria-label": `One more ${i.name}`, onclick: () => setQty(i, i.qty + 1) }, "+")),
            h("button.quiet", { type: "button", "aria-label": `Note for ${i.name}`, onclick: () => editLine(i) }, "Note"),
            h("button.quiet", { type: "button", "aria-label": `Remove ${i.name}`, onclick: () => setQty(i, 0) }, "Remove")))))
          : h("p.empty", {}, "Tap an item to start a bill."),
        h("div.sums", {},
          cart.discount > 0 && h("div", {}, h("span", {}, "Discount"), h("span", {}, "-" + money(cart.discount))),
          h("div.total", {}, h("span", {}, "Total"), h("strong", {}, money(total()))))),
      h("div.till", {},
        can("give_discount") && h("button", { type: "button", disabled: !count, onclick: discountDialog }, "Discount"),
        cart.id && h("button", { type: "button", disabled: !count, onclick: (e) => busy(e.target, async () => { const o = await send("hold"); printNode(fullReceipt(o, state.me.business)); }) }, "Save and print"),
        h("button", { type: "button", disabled: !count, class: can("take_payment") ? "" : "primary", onclick: (e) => busy(e.target, async () => { const o = await send("hold"); toast(`Bill ${o.id} saved`); }) }, "Save bill"),
        can("take_payment") && h("button.primary", { type: "button", disabled: !count, onclick: (e) => busy(e.target, pay) }, `Pay ${money(total())}`)));
  }

  function changed() {
    if (cart.discount > subtotal()) cart.discount = subtotal();
    keep(); paintDocket(); paintWall();
  }

  find.addEventListener("input", () => { search = find.value; paintWall(); });
  find.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const code = find.value.trim().toLowerCase();
    const allowed = new Set(state.catalog.categories.filter((c) => can("sell_" + c.department)).map((c) => c.id));
    const p = state.catalog.products.find((x) => x.active && x.code && x.code.toLowerCase() === code && allowed.has(x.category));
    if (p) { find.value = search = ""; add(p); paintWall(); } else if (code) toast("No product has that code.", true);
  });
  paintCats(); paintWall(); paintDocket();
  return [h("section.shelf", {},
    depts.length > 0 && h("div.bar", {}, depts.length > 1 ? choices(depts.map((d) => [d, DEPARTMENTS[d]]), department, (d) => { department = d; category = null; search = find.value = ""; paintCats(); paintWall(); }, "Department") : h("h1", {}, DEPARTMENTS[department]), find),
    cats, wall), docket, peek];
}
