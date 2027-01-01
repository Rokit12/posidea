// The admin dashboard: products, prices, categories, rooms, and the way to staff rights.
import { api, server } from "./api.js";
import { can, go, loadCatalog, state } from "./app.js";
import { buildMenu } from "./menu-data.js";
import { amount, cash, cents, DEPARTMENTS, dialog, downloadCsv, field, formDialog, h, input, money, plain, select, table, toast } from "./ui.js";

const SELLING = ["restaurant", "pub", "butchery"].map((d) => [d, DEPARTMENTS[d]]);
let find = "", lastCategory = null;

export async function adminView() {
  const today = state.me.today;
  const [, rooms, report] = await Promise.all([loadCatalog(), can("manage_rooms") ? api("rooms/") : null, can("view_reports") ? api(`reports/?from=${today}&to=${today}`) : null]);
  const box = h("div.products");
  const cats = () => state.catalog.categories;
  const catName = (c) => `${DEPARTMENTS[c.department]}: ${c.name}`;

  function edit(p) {
    const NEW = "new";
    const f = {
      name: input({ value: p?.name || "", required: true, maxLength: 80 }), category: select([...cats().map((c) => [c.id, catName(c)]), [NEW, "Add a new category"]], p?.category ?? lastCategory ?? cats()[0]?.id ?? NEW),
      unit: select([["each", "Each or plate"], ["kg", "Kilogram"]], p?.unit || "each"), price: amount({ value: p ? Number(p.price) : "", required: true }), cost: amount({ value: p ? Number(p.cost) : "" }), code: input({ value: p?.code || "", maxLength: 40 }),
      low_stock: amount({ value: p ? Number(p.low_stock) : "" }), track_stock: input({ type: "checkbox", checked: !!p?.track_stock }), taxable: input({ type: "checkbox", checked: p ? p.taxable : true }), active: input({ type: "checkbox", checked: p ? p.active : true }),
    };
    const opening = amount(), again = input({ type: "checkbox" }), newName = input({ maxLength: 60 }), newDept = select(SELLING);
    const stockRow = h("div.pair", {}, !p && field("Stock now", opening), field("Warn when stock falls to", f.low_stock));
    const catRow = h("div.pair", {}, field("New category name", newName), field("Department", newDept));
    const paint = () => { stockRow.hidden = !f.track_stock.checked; catRow.hidden = f.category.value !== NEW; newName.required = !catRow.hidden; };
    f.track_stock.addEventListener("change", paint); f.category.addEventListener("change", paint); paint();
    formDialog(p ? `Edit ${p.name}` : "Add product", [field("Name", f.name), h("div.pair", {}, field(`Price (${state.me.business.currency})`, f.price), field("Sold by", f.unit)), field("Category", f.category), catRow,
      field("On sale", f.active), field("Track stock", f.track_stock), stockRow,
      h("details", { open: !!p }, h("summary", {}, "Cost, barcode and tax"), h("div.pair", {}, field("Cost to you", f.cost, "Used to work out profit"), field("Code or barcode", f.code)), field("Taxed", f.taxable)),
      !p && field("Add another after this one", again)], p ? "Save product" : "Add product", async () => {
      if (f.category.value === NEW) {
        // Added once, then kept as the choice, so a second try does not add it twice.
        const c = await api("categories/", { name: newName.value, department: newDept.value });
        await loadCatalog();
        f.category.prepend(h("option", { value: c.id }, newName.value)); f.category.value = c.id; paint();
      }
      const data = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.type === "checkbox" ? el.checked : el.value.trim()]));
      data.category = Number(data.category);
      if (!p) data.opening_stock = opening.value;
      const saved = await api(p ? `products/${p.id}/` : "products/", data, p ? "PATCH" : "POST");
      lastCategory = data.category;
      toast(p ? `${saved.name} saved` : `${saved.name} added at ${cash(saved.price)}`);
      go("admin");
      if (again.checked) setTimeout(() => edit());
    });
  }

  function priceBox(p) {
    const el = amount({ className: "price", value: Number(p.price), "aria-label": `Price of ${p.name}` });
    el.addEventListener("focus", () => el.select());
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") el.blur(); });
    el.addEventListener("change", async () => {
      try {
        if (el.value.trim() === "") throw new Error("Enter a price.");
        const saved = await api(`products/${p.id}/`, { price: el.value.trim() }, "PATCH");
        p.price = saved.price; toast(`${p.name} is now ${cash(p.price)}`);
      } catch (e) { toast(e.message, true); }
      el.value = Number(p.price);
    });
    return h("span.pricebox", {}, state.me.business.currency, el, h("small", {}, p.unit === "kg" ? "a kilo" : "each"));
  }
  function saleBox(p) {
    const el = input({ type: "checkbox", checked: p.active, "aria-label": `${p.name} on sale` });
    el.addEventListener("change", async () => {
      try { p.active = (await api(`products/${p.id}/`, { active: el.checked }, "PATCH")).active; toast(p.active ? `${p.name} is on sale` : `${p.name} is off sale`); } catch (e) { toast(e.message, true); }
      el.checked = p.active;
    });
    return el;
  }

  function addCategory() {
    const name = input({ required: true, maxLength: 60 }), dept = select(SELLING);
    formDialog("Add category", [field("Name", name), field("Department", dept)], "Add category", async () => { await api("categories/", { name: name.value, department: dept.value }); toast("Category added"); go("admin"); });
  }
  function editRoom(r) {
    const number = input({ value: r?.number || "", required: true }), kind = input({ value: r?.kind || "Standard", required: true }), rate = amount({ value: r ? Number(r.rate) : "", required: true });
    formDialog(r ? `Edit room ${r.number}` : "Add room", [field("Room number or name", number), field("Type", kind), field("Rate per night", rate, "Guests already booked keep their old rate")], r ? "Save room" : "Add room", async () => {
      await api(r ? `rooms/${r.id}/` : "rooms/", { number: number.value, kind: kind.value, rate: rate.value }, r ? "PATCH" : "POST"); toast(r ? "Room saved" : "Room added"); go("admin");
    });
  }

  // --- The whole price list as a spreadsheet file ---
  const HEADS = ["Name", "Department", "Category", "Sold by", "Price", "Cost", "Code", "On sale"];
  function download() {
    const by = Object.fromEntries(cats().map((c) => [c.id, c]));
    downloadCsv("price list.csv", [HEADS, ...state.catalog.products.map((p) => [p.name, DEPARTMENTS[by[p.category].department], by[p.category].name, p.unit, Number(p.price), Number(p.cost), p.code, p.active ? "yes" : "no"])]);
  }
  // Without a server the website cannot read this device, so the menu goes up as a file.
  function websiteMenu() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(buildMenu(state.catalog, state.me.business.currency), null, 1)], { type: "application/json" }));
    h("a", { href: url, download: "menu.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function upload(file) {
    const { rows, problems } = readList(await file.text());
    if (problems.length) return void dialog("The price list was not uploaded", h("p", {}, "Nothing was changed. Fix these lines and upload it again."), h("ul", {}, problems.slice(0, 12).map((t) => h("li", {}, t))), problems.length > 12 && h("p", {}, `And ${problems.length - 12} more.`));
    const key = (dept, c, name) => [dept, c, name].join("|").toLowerCase();
    const by = Object.fromEntries(cats().map((c) => [c.id, c])), known = new Map(state.catalog.products.map((p) => [key(by[p.category].department, by[p.category].name, p.name), p]));
    const fresh = [], changed = [];
    for (const r of rows) {
      const p = known.get(key(r.department, r.category, r.name));
      if (!p) { fresh.push(r); continue; }
      const diff = {};
      for (const k of ["price", "cost"]) if (r[k] !== undefined && cents(r[k]) !== cents(p[k])) diff[k] = r[k];
      for (const k of ["unit", "code", "active"]) if (r[k] !== undefined && r[k] !== p[k]) diff[k] = r[k];
      if (Object.keys(diff).length) changed.push([p, diff]);
    }
    if (!fresh.length && !changed.length) return toast("The price list has no changes.");
    const line = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    formDialog("Upload price list", [h("p", {}, `${line(fresh.length, "new product", "new products")} and ${line(changed.length, "changed product", "changed products")}. Products that are not in the file stay as they are.`),
      h("ul", {}, [...fresh.slice(0, 8).map((r) => h("li", {}, `Add ${r.name}, ${money(cents(r.price))}`)), ...changed.slice(0, 8).map(([p, d]) => h("li", {}, d.price !== undefined ? `${p.name}: ${cash(p.price)} to ${cash(d.price)}` : `Update ${p.name}`))]),
      fresh.length + changed.length > 16 && h("p", {}, "The first few are shown.")], "Upload price list", async () => {
      let done = 0;
      try {
        for (const r of fresh.splice(0)) {
          fresh.failed = r;
          let c = cats().find((x) => x.department === r.department && x.name.toLowerCase() === r.category.toLowerCase());
          if (!c) { await api("categories/", { name: r.category, department: r.department }); await loadCatalog(); c = cats().find((x) => x.department === r.department && x.name.toLowerCase() === r.category.toLowerCase()); }
          await api("products/", { name: r.name, category: c.id, unit: r.unit || "each", price: r.price, cost: r.cost ?? 0, code: r.code || "", active: r.active ?? true }); done++;
        }
        for (const [p, diff] of changed.splice(0)) { fresh.failed = p; await api(`products/${p.id}/`, diff, "PATCH"); done++; }
        toast(`${line(done, "product", "products")} saved`);
      } catch (e) {
        dialog("The upload stopped part way", h("p", {}, `${line(done, "product was", "products were")} saved, then ${fresh.failed.name} was refused: ${e.message}`), h("p", {}, "Fix that line and upload the same file again. Lines already saved are not added twice."));
      }
      go("admin");
    });
  }
  const picker = input({ type: "file", accept: ".csv,text/csv", hidden: true, "aria-label": "Price list file", onchange: () => { const f = picker.files[0]; if (f) upload(f).catch((e) => toast(e.message, true)); picker.value = ""; } });

  const paint = () => {
    const by = Object.fromEntries(cats().map((c) => [c.id, c])), w = find.trim().toLowerCase();
    const list = state.catalog.products.filter((p) => `${p.name} ${p.code} ${catName(by[p.category])}`.toLowerCase().includes(w));
    box.replaceChildren(table(["Product", "Category", "Price", "On sale", ""], list.map((p) => [p.name, catName(by[p.category]), priceBox(p), saleBox(p), h("button", { type: "button", "aria-label": `Edit ${p.name}`, onclick: () => edit(p) }, "Edit")]), w ? "No products match." : "No products yet. Add your first one."));
  };
  paint();
  const fact = (n, v) => h("div", {}, h("dt", {}, n), h("dd", {}, v));
  const rights = () => server.demo || !state.me.user.admin
    ? dialog("Staff and rights", h("p", {}, server.demo ? "Staff accounts, passwords and rights are kept on your Django server, so they can be set once the server is connected." : "Your account cannot open the admin site. Ask the owner to tick \"Can sign in to this admin site\" for you."), server.demo && h("p", {}, "Until then, choose View as in the account menu to see what each role can do."))
    : window.open(state.me.admin_url, "_blank", "noopener");
  return [h("div.head", {}, h("h1", {}, "Admin"), h("button.primary", { type: "button", onclick: () => edit() }, "Add product"), h("button", { type: "button", onclick: addCategory }, "Add category"), rooms && h("button", { type: "button", onclick: () => editRoom() }, "Add room"), h("button", { type: "button", onclick: rights }, "Staff and rights")),
    h("dl.facts", {}, report && [fact("Sales today", cash(report.totals.sales)), fact("Bills today", report.totals.bills)], fact("Products on sale", state.catalog.products.filter((p) => p.active).length), report && fact("Running low", report.low_stock.length)),
    h("div.head", {}, h("h2", {}, "Products and prices"), input({ type: "search", placeholder: "Search products", "aria-label": "Search products", value: find, oninput: (e) => { find = e.target.value; paint(); } }), h("button", { type: "button", onclick: download }, "Download price list"), h("button", { type: "button", onclick: () => picker.click() }, "Upload price list"), picker),
    h("p.tip", {}, "Type a new price in the list and press Enter. It is saved straight away. ",
      server.demo ? "Only this device sees it on the website menu until your server is connected or the menu file is put online. " : "Everything on sale also shows on the website menu. ",
      h("a", { href: "../#menu", target: "_blank", rel: "noopener" }, "See the website menu"), server.demo && [" or ", h("button.link", { type: "button", onclick: websiteMenu }, "download the menu file")]), box,
    rooms && [h("h2", {}, "Rooms and rates"), table(["Room", "Type", "#Rate per night", ""], rooms.rooms.map((r) => [r.number, r.kind, cash(r.rate), h("button", { type: "button", "aria-label": `Edit room ${r.number}`, onclick: () => editRoom(r) }, "Edit")]), "No rooms yet.")]].flat().filter(Boolean);
}

// Reads a price list saved from a spreadsheet, with commas, semicolons or tabs between columns.
export function readList(text) {
  text = text.replace(/^\ufeff/, "");
  const first = text.split(/\r?\n/, 1)[0], sep = [",", ";", "\t"].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const grid = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], row = grid.at(-1);
    if (quoted) { if (ch !== '"') row[row.length - 1] += ch; else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === sep) row.push("");
    else if (ch === "\n") grid.push([""]);
    else if (ch !== "\r") row[row.length - 1] += ch;
  }
  const heads = grid[0].map((t) => t.trim().toLowerCase()), problems = [], rows = [], seen = new Set();
  for (const need of ["name", "department", "category", "price"]) if (!heads.includes(need)) problems.push(`The first line needs a column called ${need[0].toUpperCase() + need.slice(1)}.`);
  if (problems.length) return { rows, problems };
  grid.slice(1).forEach((cells, i) => {
    if (cells.every((c) => !c.trim())) return;
    const get = (k) => { const at = heads.indexOf(k); return at < 0 ? undefined : (cells[at] || "").trim().replace(/^'(?=[=+\-@])/, ""); };
    const bad = (t) => problems.push(`Line ${i + 2}${get("name") ? ` (${get("name")})` : ""}: ${t}`);
    const number = (k, label) => { const v = get(k); if (v === undefined || v === "") return undefined; const n = v.replace(/^(ksh|kes)\.?\s*/i, "").replace(/,(?=\d{3}(\D|$))/g, ""); if (!/^\d+(\.\d+)?$/.test(n)) { bad(`${label} "${v}" is not a number.`); return undefined; } return n; };
    const r = { name: get("name"), department: get("department").toLowerCase(), category: get("category"), price: number("price", "price"), cost: number("cost", "cost"), code: get("code") };
    if (!r.name) bad("name is empty.");
    if (!r.category) bad("category is empty.");
    if (!SELLING.some(([d]) => d === r.department)) bad("department must be Restaurant, Pub or Butchery.");
    if (get("price") === "") bad("price is empty.");
    const unit = (get("sold by") || "").toLowerCase(), sale = (get("on sale") || "").toLowerCase();
    if (unit) { if (["kg", "kilo", "kilogram"].includes(unit)) r.unit = "kg"; else if (["each", "plate", "piece"].includes(unit)) r.unit = "each"; else bad("sold by must be each or kg."); }
    if (sale) { if (["yes", "no", "true", "false"].includes(sale)) r.active = ["yes", "true"].includes(sale); else bad("on sale must be yes or no."); }
    const k = [r.department, r.category, r.name].join("|").toLowerCase();
    if (seen.has(k)) bad("this product is in the file twice.");
    seen.add(k); rows.push(r);
  });
  if (!rows.length && !problems.length) problems.push("The file has no products in it.");
  return { rows, problems };
}
