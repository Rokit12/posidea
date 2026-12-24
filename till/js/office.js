import { api } from "./api.js";
import { can, go, loadCatalog, refreshMe, state } from "./app.js";
import { needShift } from "./sell.js";
import { addDays, amount, busy, cash, cents, choices, dateText, DEPARTMENTS, dialog, downloadCsv, field, formDialog, h, input, METHODS, money, qty, select, table, toast, when } from "./ui.js";

const names = () => Object.fromEntries(state.catalog.categories.map((c) => [c.id, c]));

// --- Stock ---------------------------------------------------------------------
export async function stockView() {
  await loadCatalog();
  const list = state.catalog.products.filter((p) => p.track_stock && p.active), cat = names();
  const KINDS = { receive: ["Receive", "Received"], waste: ["Write off", "Written off"], count: ["Count", "Count saved"] };
  function change(p, kind) {
    const q = amount({ required: true }), note = input({ maxLength: 200, required: kind === "waste" }), cost = amount({ value: p.cost });
    formDialog(`${KINDS[kind][0]} ${p.name}`, [h("p", {}, `In stock now: ${qty(p.stock, p.unit)}`),
      field({ receive: "Quantity received", waste: "Quantity to write off", count: "Quantity you counted" }[kind] + (p.unit === "kg" ? " (kg)" : ""), q),
      kind === "receive" && field(p.unit === "kg" ? "Cost per kilo" : "Cost each", cost, "Used to work out profit"),
      field(kind === "waste" ? "Reason" : "Note or supplier (optional)", note)], KINDS[kind][0], async () => {
      await api("stock/", { product: p.id, kind, qty: q.value, note: note.value, ...(kind === "receive" && { cost: cost.value }) });
      toast(KINDS[kind][1]); go("stock");
    });
  }
  async function history(p) {
    const moves = await api(`stock/?product=${p.id}`);
    dialog(`${p.name} history`, table(["When", "What", "#Change", "#Balance", "Staff", "Note"], moves.map((m) => [when(m.at), m.kind + (m.order ? `, bill ${m.order}` : ""), (Number(m.change) > 0 ? "+" : "") + qty(m.change, m.unit), qty(m.balance, m.unit), m.staff, m.note]), "Nothing has moved yet."));
  }
  const low = (p) => Number(p.stock) <= Number(p.low_stock);
  list.sort((a, b) => low(b) - low(a) || a.name.localeCompare(b.name));
  return [h("div.head", {}, h("h1", {}, "Stock"), h("button", { type: "button", onclick: () => downloadCsv("stock.csv", [["Product", "Department", "Unit", "In stock", "Cost", "Value"], ...list.map((p) => [p.name, DEPARTMENTS[cat[p.category].department], p.unit, Number(p.stock), p.cost, (p.stock * p.cost).toFixed(2)])]) }, "Download CSV")),
    table(["Product", "Department", "#In stock", "#Value", ""], list.map((p) => [p.name, DEPARTMENTS[cat[p.category].department],
      h("span", { class: low(p) ? "low" : "" }, qty(p.stock, p.unit), low(p) && h("small.block", {}, "Running low")), cash(Math.max(0, p.stock) * p.cost),
      h("div.row", {}, ["receive", "waste", "count"].map((k) => h("button", { type: "button", onclick: () => change(p, k) }, KINDS[k][0])), h("button.quiet", { type: "button", onclick: (e) => busy(e.target, () => history(p)) }, "History"))]),
    "No product tracks stock yet. Turn it on for a product under Products.")];
}

// --- Products --------------------------------------------------------------------
let find = "";
export async function productsView() {
  const [, rooms] = await Promise.all([loadCatalog(), can("manage_rooms") ? api("rooms/") : null]);
  const cat = names(), box = h("div");
  function edit(p) {
    const cats = state.catalog.categories;
    if (!cats.length) return toast("Add a category first.", true);
    const f = {
      name: input({ value: p?.name || "", required: true, maxLength: 80 }), category: select(cats.map((c) => [c.id, `${DEPARTMENTS[c.department]}: ${c.name}`]), p?.category),
      unit: select([["each", "Each"], ["kg", "Kilogram"]], p?.unit || "each"), price: amount({ value: p?.price ?? "", required: true }), cost: amount({ value: p?.cost ?? "0" }), code: input({ value: p?.code || "", maxLength: 40 }),
      low_stock: amount({ value: p ? Number(p.low_stock) : 0 }),
      track_stock: input({ type: "checkbox", checked: p ? p.track_stock : true }), taxable: input({ type: "checkbox", checked: p ? p.taxable : true }), active: input({ type: "checkbox", checked: p ? p.active : true }),
    };
    formDialog(p ? "Edit product" : "Add product", [field("Name", f.name), h("div.pair", {}, field("Category", f.category), field("Sold by", f.unit)),
      h("div.pair", {}, field("Price", f.price, `Includes ${state.me.business.tax_name.toLowerCase()}`), field("Cost", f.cost)), h("div.pair", {}, field("Code or barcode", f.code), field("Warn when stock falls to", f.low_stock)),
      field("Track stock", f.track_stock), field("Taxed", f.taxable), field("On sale", f.active)], p ? "Save product" : "Add product", async () => {
      const data = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.type === "checkbox" ? el.checked : el.value]));
      data.category = Number(data.category);
      await api(p ? `products/${p.id}/` : "products/", data, p ? "PATCH" : "POST");
      toast(p ? "Product saved" : "Product added"); go("products");
    });
  }
  function addCategory() {
    const name = input({ required: true, maxLength: 60 }), dept = select([["restaurant", "Restaurant"], ["pub", "Pub"], ["butchery", "Butchery"]]);
    formDialog("Add category", [field("Name", name), field("Department", dept)], "Add category", async () => { await api("categories/", { name: name.value, department: dept.value }); toast("Category added"); go("products"); });
  }
  function editRoom(r) {
    const number = input({ value: r?.number || "", required: true }), kind = input({ value: r?.kind || "Standard", required: true }), rate = amount({ value: r?.rate ?? "", required: true });
    formDialog(r ? `Edit room ${r.number}` : "Add room", [field("Room number or name", number), field("Type", kind), field("Rate per night", rate, "Guests already booked keep their old rate")], r ? "Save room" : "Add room", async () => {
      await api(r ? `rooms/${r.id}/` : "rooms/", { number: number.value, kind: kind.value, rate: rate.value }, r ? "PATCH" : "POST"); toast(r ? "Room saved" : "Room added"); go("products");
    });
  }
  const paint = () => box.replaceChildren(table(["Product", "Category", "#Price", "#Cost", "Status", ""], state.catalog.products.filter((p) => (p.name + p.code).toLowerCase().includes(find.toLowerCase())).map((p) => [p.name, `${DEPARTMENTS[cat[p.category].department]}: ${cat[p.category].name}`,
    cash(p.price) + (p.unit === "kg" ? " a kilo" : ""), cash(p.cost), p.active ? "On sale" : "Not on sale", h("button", { type: "button", onclick: () => edit(p) }, "Edit")]), "No products found."));
  paint();
  return [h("div.head", {}, h("h1", {}, "Products"), input({ type: "search", placeholder: "Search products", "aria-label": "Search products", value: find, oninput: (e) => { find = e.target.value; paint(); } }),
    h("button", { type: "button", onclick: addCategory }, "Add category"), h("button.primary", { type: "button", onclick: () => edit() }, "Add product")), box,
  rooms && [h("div.head", {}, h("h2", {}, "Rooms and rates"), h("button", { type: "button", onclick: () => editRoom() }, "Add room")),
    table(["Room", "Type", "#Rate per night", ""], rooms.rooms.map((r) => [r.number, r.kind, cash(r.rate), h("button", { type: "button", onclick: () => editRoom(r) }, "Edit")]), "No rooms yet.")]].flat().filter(Boolean);
}

// --- Cash shifts -------------------------------------------------------------------
export async function cashView() {
  const [list] = await Promise.all([api("shift/"), refreshMe()]);
  const mine = state.me.shift;
  function move(direction) {
    const a = amount({ required: true }), note = input({ required: true, maxLength: 200 });
    formDialog(direction === "in" ? "Put cash in" : "Take cash out", [field("Amount", a), field("Reason", note)], direction === "in" ? "Put cash in" : "Take cash out", async () => { await api("shift/cash/", { direction, amount: a.value, note: note.value }); toast(direction === "in" ? "Cash put in" : "Cash taken out"); go("cash"); });
  }
  function close() {
    const counted = amount({ required: true }), note = input({ maxLength: 200 });
    formDialog("Close shift", [h("p", {}, "Count all the cash in the drawer, including the cash you started with."), field("Cash counted", counted), field("Note (optional)", note)], "Close shift", async () => {
      const s = await api("shift/close/", { counted: counted.value, note: note.value });
      await refreshMe(); go("cash");
      const diff = cents(s.counted_cash) - cents(s.expected_cash);
      dialog("Shift closed", h("p.due", {}, diff === 0 ? "The drawer is exactly right" : [diff > 0 ? "Over by " : "Short by ", h("strong", {}, money(Math.abs(diff)))]), h("p", {}, `Expected ${cash(s.expected_cash)}, counted ${cash(s.counted_cash)}.`));
    });
  }
  const diff = (s) => { const d = cents(s.counted_cash) - cents(s.expected_cash); return h("span", { class: d < 0 ? "low" : "" }, d === 0 ? "Exact" : money(d)); };
  return [h("div.head", {}, h("h1", {}, "Cash")),
    can("take_payment") && h("div.panel", {}, mine ? [h("p", {}, `Your shift opened ${when(mine.opened_at)} with ${cash(mine.opening_cash)}.`), h("div.row", {}, h("button", { type: "button", onclick: () => move("in") }, "Put cash in"), h("button", { type: "button", onclick: () => move("out") }, "Take cash out"), h("button.primary", { type: "button", onclick: close }, "Close shift"))]
      : [h("p", {}, "You have no open shift. Open one before you take payments."), h("button.primary", { type: "button", onclick: async () => { if (await needShift()) go("cash"); } }, "Open shift")]),
    h("h2", {}, can("view_reports") ? "All shifts" : "Your shifts"),
    table(["Staff", "Opened", "Closed", "#Started with", "#Expected", "#Counted", "#Difference", "Note"], list.map((s) => [s.staff, when(s.opened_at), s.closed_at ? when(s.closed_at) : "Still open", cash(s.opening_cash), s.expected_cash === null ? "" : cash(s.expected_cash), s.closed_at ? cash(s.counted_cash) : "", s.closed_at ? diff(s) : "",
      h("span", {}, s.note, (s.moves || []).map((m) => h("small.block", {}, `${cents(m.amount) > 0 ? "In" : "Out"} ${money(Math.abs(cents(m.amount)))}: ${m.note}`)))]), "No shifts yet.")].filter(Boolean);
}

// --- Reports --------------------------------------------------------------------------
let range = null, preset = "today";
export async function reportsView() {
  await refreshMe();
  const today = state.me.today, spans = { today: [today, today], yesterday: [addDays(today, -1), addDays(today, -1)], week: [addDays(today, -6), today], month: [today.slice(0, 8) + "01", today] };
  if (preset) range = spans[preset];
  const from = input({ type: "date", value: range[0], max: today, "aria-label": "From" }), to = input({ type: "date", value: range[1], max: today, "aria-label": "To" }), box = h("div");
  const load = async () => {
    range = [from.value, to.value];
    const r = await api(`reports/?from=${range[0]}&to=${range[1]}`), t = r.totals;
    const bars = (rows) => { const top = Math.max(1, ...rows.map((x) => cents(x[1]))); return h("ul.bars", {}, rows.map(([n, v, extra]) => h("li", {}, h("span", {}, n), h("i", {}, h("b", { style: `width:${Math.max(0, (cents(v) / top) * 100)}%` })), h("span", {}, cash(v), extra && h("small", {}, " " + extra))))); };
    const block = (title, rows, empty) => h("section", {}, h("h2", {}, title), rows.length ? bars(rows) : h("p.empty", {}, empty));
    const fact = (n, v) => h("div", {}, h("dt", {}, n), h("dd", {}, v));
    box.replaceChildren(h("dl.facts", {}, fact("Sales", cash(t.sales)), fact("Bills", t.bills), fact("Discounts", cash(t.discount)), fact(`${state.me.business.tax_name} included`, cash(t.tax)), fact("Cost of goods", cash(t.cost)), fact("Gross profit", cash(t.profit))),
      h("div.columns", {}, block("By department", r.departments.map((d) => [DEPARTMENTS[d.name], d.total]), "No sales in this period."), block("Money received", r.methods.map((m) => [METHODS[m.method], m.total]), "No payments in this period."),
        block("By staff", r.staff.map((s) => [s.name, s.total, `${s.bills} ${s.bills === 1 ? "bill" : "bills"}`]), "No sales in this period."), r.days.length > 1 && block("By day", r.days.map((d) => [dateText(d.day), d.total]), "")),
      h("h2", {}, "Products sold"), table(["Product", "Department", "#Quantity", "#Sales", "#Cost"], r.products.map((p) => [p.name, DEPARTMENTS[p.department], qty(p.qty, p.unit), cash(p.total), cash(p.cost)]), "No products sold in this period."),
      h("h2", {}, "Voided bills"), table(["Bill", "When", "By", "Reason", "#Total"], r.voids.map((v) => [v.id, when(v.at), v.by, v.reason, cash(v.total)]), "Nothing was voided."),
      h("h2", {}, `Stock to reorder`), h("p", {}, `All stock on hand cost ${cash(r.stock_value)}.`), table(["Product", "#In stock"], r.low_stock.map((p) => [p.name, qty(p.stock, p.unit)]), "Nothing is running low."));
    csv.onclick = () => downloadCsv(`sales ${range[0]} to ${range[1]}.csv`, [["From", range[0]], ["To", range[1]], [], ["Sales", t.sales], ["Bills", t.bills], ["Discounts", t.discount], ["Tax included", t.tax], ["Cost of goods", t.cost], ["Gross profit", t.profit], [],
      ["Department", "Sales"], ...r.departments.map((d) => [DEPARTMENTS[d.name], d.total]), [], ["Received by", "Amount"], ...r.methods.map((m) => [METHODS[m.method], m.total]), [], ["Day", "Sales"], ...r.days.map((d) => [d.day, d.total]), [],
      ["Product", "Department", "Unit", "Quantity", "Sales", "Cost"], ...r.products.map((p) => [p.name, DEPARTMENTS[p.department], p.unit, Number(p.qty), p.total, p.cost])]);
  };
  const csv = h("button", { type: "button" }, "Download CSV");
  const safe = () => load().catch((e) => toast(e.message, true));
  const custom = () => { preset = null; if (from.value && to.value) safe(); };
  from.addEventListener("change", custom); to.addEventListener("change", custom);
  await load();
  return [h("div.head", {}, h("h1", {}, "Reports"), choices([["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 days"], ["month", "This month"]], preset, (p) => { preset = p; [from.value, to.value] = spans[p]; safe(); }, "Period"), h("div.row", {}, from, to), csv), box];
}
