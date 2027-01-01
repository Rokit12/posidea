// A stand-in for the Django backend, so the till can be tried before a server is connected.
// It follows the same rules and gives the same answers. Data stays in this browser.
import { addDays, cents, lineCents, plain, qty as showQty } from "./ui.js";

const KEY = "pos-demo-3";
const ALL = ["sell_restaurant", "sell_pub", "sell_butchery", "take_payment", "give_discount", "void_sale", "view_all_sales", "manage_rooms", "manage_stock", "manage_products", "view_reports", "manage_settings", "manage_staff"];
export const ROLES = {
  Manager: ALL, Cashier: ["sell_restaurant", "sell_pub", "sell_butchery", "take_payment"], Waiter: ["sell_restaurant", "sell_pub"], Bartender: ["sell_pub", "take_payment"],
  Butcher: ["sell_butchery", "take_payment"], Receptionist: ["manage_rooms", "take_payment"], Storekeeper: ["manage_stock"],
};
const MENU = [
  ["restaurant", "Grill", [["Grilled goat, half kilo", "each", 750, 420], ["Grilled beef, half kilo", "each", 600, 350], ["Quarter chicken and chips", "each", 550, 260], ["Beef burger", "each", 450, 190]]],
  ["restaurant", "Mains", [["Beef stew and rice", "each", 350, 150], ["Fried fish and ugali", "each", 600, 300], ["Vegetable curry", "each", 300, 100]]],
  ["restaurant", "Sides", [["Chips", "each", 150, 45], ["Sauteed greens", "each", 80, 25], ["Tomato and onion salad", "each", 70, 20]]],
  ["restaurant", "Drinks", [["Tea with milk", "each", 50, 12], ["Black coffee", "each", 100, 25], ["Soda, 500 ml", "each", 80, 50, 48, 12], ["Water, 1 litre", "each", 80, 35, 60, 12]]],
  ["pub", "Beer and cider", [["Lager, 500 ml bottle", "each", 250, 165, 72, 24], ["Stout, 500 ml bottle", "each", 280, 190, 48, 12], ["Draught beer, pint", "each", 300, 150], ["Cider, 330 ml bottle", "each", 300, 200, 36, 12]]],
  ["pub", "Spirits", [["Whisky, single", "each", 250, 110], ["Gin, single", "each", 200, 80], ["Vodka, single", "each", 200, 80]]],
  ["pub", "Wine and mixers", [["Red wine, glass", "each", 400, 180], ["White wine, glass", "each", 400, 180], ["Tonic water, 300 ml", "each", 100, 60, 40, 12]]],
  ["butchery", "Beef", [["Beef on bone", "kg", 650, 520, 42, 8], ["Beef boneless", "kg", 800, 640, 28, 6], ["Fillet steak", "kg", 1200, 900, 7.5, 3], ["Minced beef", "kg", 750, 600, 15, 4]]],
  ["butchery", "Goat and lamb", [["Goat meat", "kg", 900, 720, 22, 5], ["Lamb chops", "kg", 1100, 850, 9, 3]]],
  ["butchery", "Poultry", [["Whole chicken", "each", 600, 450, 18, 5], ["Chicken wings", "kg", 550, 400, 11, 3]]],
  ["butchery", "Offal and sausages", [["Liver", "kg", 700, 520, 6, 2], ["Tripe", "kg", 400, 250, 2.5, 3], ["Beef sausages", "kg", 650, 450, 14, 4]]],
];
const BUSINESS = { name: "StopOver Chomazone", address: "", phone: "0790 587 092", till_number: "3305783", currency: "KSh", timezone: undefined, tax_name: "Tax", tax_rate: "0.00", rooms_taxable: true, receipt_footer: "Thank you, come again" };

const dayOf = (d) => { d = new Date(d); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const today = () => dayOf(Date.now());
const daysApart = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function num(v, label, above) {
  const n = v === "" || v === null || v === undefined ? NaN : Number(v);
  if (!Number.isFinite(n)) fail(`${label} must be a number.`);
  if (n < 0 || (above && n === 0)) fail(above ? `${label} must be more than zero.` : `${label} is too low.`);
  return n;
}
const words = (v, label) => { const t = String(v || "").trim(); if (label && !t) fail(`${label} is needed.`); return t; };
const find = (list, id, message) => list.find((x) => x.id === id) || fail(message);

let db;
const id = () => ++db.seq;
let me = null; // The person signed in on this device.
const can = (r) => ROLES[me.role].includes(r);
const need = (r, doing) => can(r) || fail(`You do not have the right to ${doing}. Ask a manager.`, 403);

function seed() {
  db = { seq: 0, bills: 0, users: [], categories: [], products: [], rooms: [], stays: [], orders: [], payments: [], shifts: [], moves: [] };
  for (const [department, name, items] of MENU) {
    const c = { id: id(), name, department, position: db.categories.length };
    db.categories.push(c);
    for (const [n, unit, price, cost, stock, low] of items) db.products.push({ id: id(), name: n, category: c.id, code: "", unit, price: price.toFixed(2), cost: cost.toFixed(2), taxable: department !== "butchery", track_stock: stock !== undefined, stock: stock || 0, low_stock: low || 0, active: true });
  }
  for (const [number, kind, rate] of [["101", "Single", 1500], ["102", "Single", 1500], ["103", "Double", 2500], ["104", "Double", 2500], ["201", "Twin", 2800], ["202", "Family", 4000]]) db.rooms.push({ id: id(), number, kind, rate: rate.toFixed(2), status: number === "201" ? "cleaning" : "ready" });
  // A week of sample trade, so reports have something to show.
  const p = (n) => db.products.find((x) => x.name === n), t = today();
  const at = (back, hour, min = 0) => { const d = new Date(); d.setDate(d.getDate() - back); d.setHours(hour, min, 0, 0); return new Date(Math.min(d, Date.now() - 6e4)).toISOString(); };
  const old = { id: id(), role: "Cashier", opened_at: at(6, 7), closed_at: at(1, 21), opening_cash: 500000, moves: [], note: "" };
  db.shifts.push(old);
  const BASKETS = [[["Draught beer, pint", 4], ["Lager, 500 ml bottle", 3]], [["Whisky, single", 2], ["Quarter chicken and chips", 1]], [["Beef boneless", 1.5], ["Soda, 500 ml", 2]], [["Grilled goat, half kilo", 2], ["Sauteed greens", 2], ["Tea with milk", 2]], [["Goat meat", 2]], [["Beef stew and rice", 3], ["Water, 1 litre", 3]], [["Beef on bone", 2.25], ["Beef sausages", 0.5]], [["Quarter chicken and chips", 2], ["Soda, 500 ml", 2]], [["Fillet steak", 0.8]]];
  for (let back = 6; back >= 0; back--) for (let k = 0; k < 4 + ((back * 3) % 4); k++) {
    const b = BASKETS[(back * 2 + k) % BASKETS.length], when = at(back, 9 + k * 2, (k * 17) % 60);
    const o = { id: ++db.bills, uuid: `sample-${db.bills}`, status: "paid", table: "", staff: k % 2 ? "Waiter" : "Cashier", closed_by: "Cashier", discount: 0, version: 1, created_at: when, closed_at: when, void_reason: "", stay: null,
      items: b.map(([n, q]) => ({ id: id(), product: p(n).id, name: n, unit: p(n).unit, price: p(n).price, cost: p(n).cost, qty: q, note: "", department: db.categories.find((c) => c.id === p(n).category).department })) };
    price(o); db.orders.push(o);
    db.payments.push({ order: o.id, shift: old.id, method: ["cash", "mobile", "cash", "card"][k % 4], amount: o.total, tendered: null, reference: "", at: when });
  }
  old.expected_cash = old.counted_cash = drawer(old);
  const waiting = { id: ++db.bills, uuid: "sample-open", status: "open", table: "Table 4", staff: "Waiter", closed_by: "", discount: 0, version: 1, created_at: at(0, new Date().getHours()), closed_at: null, void_reason: "", stay: null,
    items: [["Fried fish and ugali", 1], ["Black coffee", 1]].map(([n, q]) => ({ id: id(), product: p(n).id, name: n, unit: "each", price: p(n).price, cost: p(n).cost, qty: q, note: "", department: "restaurant" })) };
  price(waiting); db.orders.push(waiting);
  db.stays.push({ id: id(), room: db.rooms[2].id, guest: "Grace Mwangi", phone: "", id_number: "", arrive: addDays(t, -2), depart: addDays(t, 1), rate: "2500.00", status: "active", checked_out_at: null },
    { id: id(), room: db.rooms[5].id, guest: "The Daniels family", phone: "", id_number: "", arrive: addDays(t, 2), depart: addDays(t, 5), rate: "4000.00", status: "reserved", checked_out_at: null });
}
let kept = false; // Whether this browser has let us save.
function load() {
  let text = null;
  try { text = localStorage.getItem(KEY); } catch { /* Private mode */ }
  if (text) { try { db = JSON.parse(text); kept = true; } catch { db = null; } } // Read each time, so two open tabs agree.
  else if (kept) { db = null; kept = false; } // Cleared from another tab.
  if (!db?.products) seed();
  db.users ||= [];
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); kept = true; } catch { /* Private mode: the data lasts until the page closes. */ } }
export function resetDemo() { localStorage.removeItem(KEY); db = null; kept = false; }

// --- Accounts on this device -------------------------------------------------------
// A lock for a shared till. Passwords are stored scrambled, but the data itself sits in this
// browser, so real protection comes only with the server.
const hex = (bytes) => [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, "0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(16)));
async function scramble(password, salt) {
  const text = new TextEncoder(), key = await crypto.subtle.importKey("raw", text.encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text.encode(salt), iterations: 310000 }, key, 256));
}
async function secret(password) {
  password = String(password || "");
  if (password.length < 8) fail("The password needs at least 8 characters.");
  if (/^\d+$/.test(password)) fail("The password cannot be only numbers.");
  const salt = random();
  return { salt, hash: await scramble(password, salt), key: random() }; // A new key signs out older sessions.
}
const tokenOf = (u) => `${u.id}.${u.key}`;
const person = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, owner: !!u.owner, active: u.active });
export const hasOwner = () => { load(); return db.users.length > 0; };
function signIn(token) {
  const u = db.users.find((x) => x.active && tokenOf(x) === token);
  if (!u) fail("Sign in to go on.", 401);
  me = u;
}
function checkNew(d) {
  const name = words(d.name, "Name"), username = words(d.username, "Username").toLowerCase();
  if (!/^[a-z0-9._-]{2,30}$/.test(username)) fail("The username can have 2 to 30 letters, numbers, dots, dashes or underscores.");
  if (db.users.some((u) => u.username === username)) fail("That username is taken.");
  if (db.users.some((u) => u.name.toLowerCase() === name.toLowerCase())) fail("Someone already has that name. Add a surname or initial.");
  return { name, username };
}
async function accounts(path, d, method, token) {
  const [what, number] = path.split("/");
  load();
  if (what === "setup") {
    if (db.users.length) fail("This till already has an owner. Sign in instead.", 409);
    checkNew(d);
    const s = await secret(d.password);
    load();
    if (db.users.length) fail("This till already has an owner. Sign in instead.", 409);
    const u = { id: id(), ...checkNew(d), role: "Manager", owner: true, active: true, ...s };
    // Work done before there were sign-ins was recorded under the name Manager.
    for (const o of db.orders) for (const k of ["staff", "closed_by", "voided_by"]) if (o[k] === "Manager") o[k] = u.name;
    for (const x of db.shifts) if (x.role === "Manager") x.role = u.name;
    db.users.push(u); save();
    return { token: tokenOf(u) };
  }
  if (what === "login") {
    const u = db.users.find((x) => x.username === String(d.username || "").trim().toLowerCase());
    const given = await scramble(String(d.password || ""), u?.salt || "none");
    if (!u || !u.active || given !== u.hash) fail("The username or password is wrong.");
    return { token: tokenOf(u) };
  }
  signIn(token);
  if (what === "password") {
    if ((await scramble(String(d.current || ""), me.salt)) !== me.hash) fail("Your current password is wrong.");
    const s = await secret(d.new);
    load(); signIn(token); Object.assign(me, s); save();
    return { token: tokenOf(me) };
  }
  need("manage_staff", "manage staff");
  if (!d) return db.users.map(person);
  const s = d.password ? await secret(d.password) : null;
  load(); signIn(token);
  if (d.role !== undefined && !Object.hasOwn(ROLES, d.role)) fail("Choose a role.");
  let u;
  if (number) {
    u = find(db.users, Number(number), "That person was not found.");
    if (u.owner && !me.owner) fail("Only the owner can change the owner's account.", 403);
    if (u.owner && (d.active === false || (d.role && d.role !== "Manager"))) fail("The owner's account always stays on, with every right.");
    if (u === me && d.active === false) fail("You cannot switch off your own account.");
    if (d.role) u.role = d.role;
    if (d.active !== undefined) u.active = d.active === true;
    if (s) Object.assign(u, s);
  } else {
    if (!s) fail("Give this person a password.");
    u = { id: id(), ...checkNew(d), role: d.role, active: true, ...s };
    if (!u.role) fail("Choose a role.");
    db.users.push(u);
  }
  save();
  return { ...person(u), token: u === me ? tokenOf(u) : undefined };
}

// --- Rules -----------------------------------------------------------------------
function price(o) {
  for (const i of o.items) i.amount = lineCents(i.qty, i.price);
  o.subtotal = sum(o.items, (i) => i.amount);
  if (o.discount > o.subtotal) fail("The discount is more than the bill.");
  o.total = o.subtotal - o.discount;
  for (const i of o.items) i.net = Math.round(i.amount - (o.subtotal ? (o.discount * i.amount) / o.subtotal : 0));
  if (o.items.length) o.items.reduce((a, b) => (b.net > a.net ? b : a)).net += o.total - sum(o.items, (i) => i.net);
}
const drawer = (s) => s.opening_cash + sum(db.payments.filter((p) => p.shift === s.id && p.method === "cash"), (p) => p.amount) + sum(s.moves, (m) => m.amount);
const myShift = () => db.shifts.find((s) => s.role === me.name && !s.closed_at);
function needShift() { need("take_payment", "take payments"); return myShift() || fail("Open your cash shift first.", 409); }
function moveStock(p, change, kind, order = null, note = "") {
  if (!change || !p.track_stock) return;
  if (kind === "Sale" && p.stock + change < -1e-9) fail(`Not enough ${p.name}: ${showQty(Math.max(0, p.stock), p.unit)} left.`);
  p.stock = round6(p.stock + change);
  db.moves.unshift({ id: id(), product: p.id, kind, change, balance: p.stock, staff: me.name, note, order, at: new Date().toISOString() });
}
function readPayments(raw) {
  return (raw || []).map((p) => {
    const amount = Math.round(num(p.amount, "Payment", true) * 100), tendered = p.method === "cash" && p.tendered ? cents(p.tendered) : null;
    if (!["cash", "card", "mobile"].includes(p.method)) fail("Choose cash, card or mobile money.");
    if (tendered !== null && tendered < amount) fail("The cash handed over is less than the amount due.");
    return { method: p.method, amount, tendered, reference: words(p.reference) };
  });
}
function takePayments(list, target) { if (list.length) { const s = needShift(); for (const p of list) db.payments.push({ ...p, ...target, shift: s.id, at: new Date().toISOString() }); } }
function refund(method, amount, target) { if (amount > 0) { if (!["cash", "card", "mobile"].includes(method)) fail("Choose how to give the refund."); db.payments.push({ ...target, shift: needShift().id, method, amount: -amount, tendered: null, reference: "Refund", at: new Date().toISOString() }); } }
const visible = (o) => can("view_all_sales") || o.staff === me.name || o.closed_by === me.name || (o.status === "open" && can("take_payment"));

function saveOrder(d, orderId) {
  if (!["sell_restaurant", "sell_pub", "sell_butchery", "take_payment"].some(can)) fail("You do not have the right to sell.", 403);
  let o;
  if (!orderId) {
    const done = db.orders.find((x) => x.uuid === d.uuid);
    if (done) return done;
    o = { id: ++db.bills, uuid: d.uuid, status: "open", staff: me.name, closed_by: "", discount: 0, version: 0, created_at: new Date().toISOString(), closed_at: null, void_reason: "", stay: null, items: [] };
    db.orders.push(o);
  } else {
    o = db.orders.find((x) => x.id === orderId && visible(x)) || fail("That bill was not found.");
    if (o.status !== "open") fail("This bill is already closed.", 409);
    if (o.version !== d.version) fail("Someone else changed this bill. Open it again to see the latest.", 409);
  }
  if (!d.items?.length) fail("Add at least one item.");
  const count = (items) => items.reduce((m, i) => ({ ...m, [i.product]: round6((m[i.product] || 0) + i.qty) }), {});
  const before = count(o.items);
  const items = d.items.map((r) => {
    const p = find(db.products, r.product, "A product on the bill no longer exists."), q = round6(num(r.qty, "Quantity", true)), dept = db.categories.find((c) => c.id === p.category).department;
    if (p.unit === "each" && !Number.isInteger(q)) fail(`${p.name} is sold in whole numbers.`);
    const old = o.items.find((i) => i.id === r.id);
    if (!old && !p.active) fail(`${p.name} is not on sale.`);
    if (!old || q > old.qty) need("sell_" + dept, `sell from the ${dept}`);
    return { ...(old || { id: id(), product: p.id, name: p.name, unit: p.unit, price: p.price, cost: p.cost, department: dept }), qty: q, note: words(r.note) };
  });
  const after = count(items);
  if (Object.keys(before).some((k) => (after[k] || 0) < before[k])) need("void_sale", "remove items from a saved bill");
  const discount = cents(num(d.discount || 0, "Discount"));
  if (discount !== o.discount) need("give_discount", "give discounts");
  Object.assign(o, { items, discount, table: words(d.table), version: o.version + 1 });
  price(o);
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const change = round6((before[k] || 0) - (after[k] || 0));
    moveStock(db.products.find((p) => p.id === Number(k)), change, change < 0 ? "Sale" : "Returned to stock", o.id);
  }
  if (d.action === "pay") {
    needShift();
    const list = readPayments(d.payments);
    if (sum(list, (p) => p.amount) !== o.total) fail(`The bill comes to ${plain(o.total)}. Prices may have changed, so check the bill and pay again.`, 409);
    takePayments(list, { order: o.id });
  } else if (d.action === "room") {
    need("take_payment", "charge bills to a room");
    o.stay = (db.stays.find((s) => s.id === d.stay && s.status === "active") || fail("Choose a guest who is checked in.")).id;
  }
  if (d.action !== "hold") Object.assign(o, { status: d.action === "pay" ? "paid" : "room", closed_by: me.name, closed_at: new Date().toISOString() });
  return o;
}

function voidOrder(orderId, d) {
  need("void_sale", "void sales");
  const o = find(db.orders, orderId, "That bill was not found.");
  if (o.status === "void") fail("This bill is already void.", 409);
  if (o.stay && (o.status === "paid" || db.stays.find((s) => s.id === o.stay).status !== "active")) fail("The guest has checked out, so this bill can no longer be voided.");
  o.void_reason = words(d.reason, "Reason");
  for (const p of db.payments.filter((x) => x.order === o.id)) refund(p.method, p.amount, { order: o.id });
  if (d.restock) for (const i of o.items) moveStock(db.products.find((p) => p.id === i.product), i.qty, "Returned to stock", o.id, "Bill voided");
  Object.assign(o, { status: "void", voided_by: me.name, voided_at: new Date().toISOString() });
  return o;
}

function stayBill(s) {
  const until = s.checked_out_at ? dayOf(s.checked_out_at) : today();
  const nights = s.status === "reserved" ? daysApart(s.arrive, s.depart) : Math.max(1, daysApart(s.arrive, until));
  const room = nights * cents(s.rate), extras = sum(db.orders.filter((o) => o.stay === s.id && o.status === "room"), (o) => o.total), paid = sum(db.payments.filter((p) => p.stay === s.id), (p) => p.amount);
  return { nights, room, extras, paid, balance: room + extras - paid };
}
function checkFree(room, arrive, depart, but) {
  if (!arrive || !depart || !(depart > arrive)) fail("Departure must be after arrival.");
  const c = db.stays.find((s) => s.id !== but && s.room === room.id && ["reserved", "active"].includes(s.status) && s.arrive < depart && s.depart > arrive);
  if (c) fail(`Room ${room.number} is taken by ${c.guest} from ${c.arrive} to ${c.depart}.`);
}
function startStay(s) {
  const room = db.rooms.find((r) => r.id === s.room), other = db.stays.find((x) => x.room === s.room && x.status === "active");
  if (other) fail(`${other.guest} has not checked out of room ${room.number} yet.`);
  if (room.status !== "ready") fail(`Room ${room.number} is not ready.`);
  if (s.depart <= today()) fail("The departure date has passed. Change the dates first.");
  checkFree(room, today(), s.depart, s.id);
  Object.assign(s, { arrive: today(), status: "active" });
}
function book(d) {
  const room = find(db.rooms, d.room, "Choose a room."), arrive = d.check_in ? today() : d.arrive;
  if (arrive < today()) fail("Arrival cannot be in the past.");
  checkFree(room, arrive, d.depart);
  const s = { id: id(), room: room.id, guest: words(d.guest, "Guest name"), phone: words(d.phone), id_number: words(d.id_number), arrive, depart: d.depart, rate: room.rate, status: "reserved", checked_out_at: null };
  db.stays.push(s);
  if (d.check_in) startStay(s);
  return s;
}
function stayAction(s, action, d) {
  const only = (...ok) => ok.includes(s.status) || fail("This booking has already changed. Open it again.", 409);
  if (action === "check_in") { only("reserved"); startStay(s); }
  else if (action === "pay") { only("reserved", "active"); takePayments(readPayments(d.payments), { stay: s.id }); }
  else if (action === "dates") {
    only("reserved", "active");
    const arrive = s.status === "reserved" ? d.arrive : s.arrive;
    if (d.depart < today() || (s.status === "reserved" && arrive < today())) fail("Dates cannot be in the past.");
    checkFree(db.rooms.find((r) => r.id === s.room), arrive, d.depart, s.id); Object.assign(s, { arrive, depart: d.depart });
  } else if (action === "cancel") { only("reserved"); refund(d.refund_method, stayBill(s).paid, { stay: s.id }); s.status = "cancelled"; }
  else if (action === "check_out") {
    only("active");
    takePayments(readPayments(d.payments), { stay: s.id });
    const b = stayBill(s), room = db.rooms.find((r) => r.id === s.room), now = new Date().toISOString();
    if (b.balance > 0) fail(`${plain(b.balance)} is still owed.`, 409);
    refund(d.refund_method, -b.balance, { stay: s.id });
    const o = { id: ++db.bills, uuid: `stay-${s.id}`, status: "paid", table: `Room ${room.number}`, staff: me.name, closed_by: me.name, discount: 0, version: 1, created_at: now, closed_at: now, void_reason: "", stay: s.id,
      items: [{ id: id(), product: null, name: `Room ${room.number}, ${s.guest}`, unit: "night", price: s.rate, cost: "0", qty: b.nights, note: "", department: "rooms" }] };
    price(o); db.orders.push(o);
    Object.assign(s, { status: "done", checked_out_at: now }); room.status = "cleaning";
  } else fail("Unknown action.");
  return s;
}

function adjust(d) {
  const p = find(db.products, d.product, "That product no longer exists."), q = round6(num(d.qty, "Quantity", d.kind !== "count"));
  if (d.kind === "receive") { if (d.cost) p.cost = num(d.cost, "Cost").toFixed(2); moveStock(p, q, "Received", null, words(d.note)); }
  else if (d.kind === "waste") { words(d.note, "Note"); if (q > p.stock) fail(`Only ${showQty(Math.max(0, p.stock), p.unit)} of ${p.name} in stock.`); moveStock(p, -q, "Written off", null, words(d.note)); }
  else moveStock(p, round6(q - p.stock), "Stock count", null, words(d.note));
  return p;
}
function saveProduct(p, d) {
  if (d.code && db.products.some((x) => x !== p && x.code === d.code)) fail("Another product already uses that code.");
  const { opening_stock: opening, ...given } = d;
  if (p) d = { ...p, ...given }; else d = { code: "", track_stock: false, taxable: true, active: true, ...given };
  const next = { ...d, name: words(d.name, "Name"), price: num(d.price, "Price").toFixed(2), cost: num(d.cost || 0, "Cost").toFixed(2), low_stock: num(d.low_stock || 0, "Low stock level") };
  if (p && next.unit !== p.unit && (p.stock || db.orders.some((o) => o.items.some((i) => i.product === p.id)))) fail("This product has already been sold or stocked, so its unit cannot change. Add a new product instead.");
  if (p) return Object.assign(p, next);
  p = { id: id(), stock: 0, ...next }; db.products.push(p);
  moveStock(p, round6(num(opening || 0, "Stock now")), "Stock count", null, "Opening stock");
  return p;
}

// --- Answers, in the same shape as the Django API ---------------------------------------
const payOut = (p) => ({ method: p.method, amount: plain(p.amount), tendered: p.tendered === null ? null : plain(p.tendered), reference: p.reference, at: p.at });
const roomOf = (s) => db.rooms.find((r) => r.id === s.room);
function orderOut(o) {
  const s = db.stays.find((x) => x.id === o.stay);
  return { ...o, subtotal: plain(o.subtotal), discount: plain(o.discount), tax: "0.00", total: plain(o.total), guest: s ? `${s.guest}, room ${roomOf(s).number}` : "",
    items: o.items.map((i) => ({ ...i, amount: plain(i.amount) })), payments: db.payments.filter((p) => p.order === o.id).map(payOut) };
}
function stayOut(s, full) {
  const b = stayBill(s);
  return { ...s, room_number: roomOf(s).number, bill: { nights: b.nights, room: plain(b.room), extras: plain(b.extras), paid: plain(b.paid), balance: plain(b.balance) },
    ...(full && { orders: db.orders.filter((o) => o.stay === s.id && o.status === "room").map(orderOut), payments: db.payments.filter((p) => p.stay === s.id).map(payOut) }) };
}
function shiftOut(s, full) {
  return { id: s.id, staff: s.role, opened_at: s.opened_at, closed_at: s.closed_at || null, note: s.note || "", opening_cash: plain(s.opening_cash), counted_cash: s.closed_at ? plain(s.counted_cash) : null,
    expected_cash: s.closed_at ? plain(s.expected_cash) : full ? plain(drawer(s)) : null, ...(full && { moves: s.moves.map((m) => ({ ...m, amount: plain(m.amount) })) }) };
}
function report(from, to) {
  const within = (iso) => iso && dayOf(iso) >= from && dayOf(iso) <= to;
  const sold = db.orders.filter((o) => ["paid", "room"].includes(o.status) && within(o.closed_at)), lines = sold.flatMap((o) => o.items);
  const group = (list, key, value) => { const m = new Map(); for (const x of list) m.set(key(x), (m.get(key(x)) || 0) + value(x)); return [...m].sort((a, b) => b[1] - a[1]); };
  const cost = (i) => i.qty * cents(i.cost), products = new Map();
  for (const i of lines) if (i.department !== "rooms") { const r = products.get(i.name) || { name: i.name, unit: i.unit, department: i.department, qty: 0, total: 0, cost: 0 }; r.qty += i.qty; r.total += i.net; r.cost += cost(i); products.set(i.name, r); }
  const sales = sum(sold, (o) => o.total), spent = Math.round(sum(lines, cost)), days = [];
  for (let d = from; d <= to && days.length < 400; d = addDays(d, 1)) days.push({ day: d, total: plain(sum(sold.filter((o) => dayOf(o.closed_at) === d), (o) => o.total)) });
  const stocked = db.products.filter((p) => p.track_stock);
  return { totals: { sales: plain(sales), bills: sold.length, discount: plain(sum(sold, (o) => o.discount)), tax: "0.00", cost: plain(spent), profit: plain(sales - spent) },
    departments: group(lines, (i) => i.department, (i) => i.net).map(([name, t]) => ({ name, total: plain(t) })),
    methods: group(db.payments.filter((p) => within(p.at)), (p) => p.method, (p) => p.amount).map(([method, t]) => ({ method, total: plain(t) })),
    products: [...products.values()].sort((a, b) => b.total - a.total).map((r) => ({ ...r, total: plain(r.total), cost: plain(Math.round(r.cost)) })), days,
    staff: group(sold, (o) => o.staff, (o) => o.total).map(([name, t]) => ({ name, total: plain(t), bills: sold.filter((o) => o.staff === name).length })),
    voids: db.orders.filter((o) => o.status === "void" && within(o.voided_at)).map((o) => ({ id: o.id, total: plain(o.total), reason: o.void_reason, by: o.voided_by, at: o.voided_at })),
    stock_value: plain(Math.round(sum(stocked, (p) => Math.max(0, p.stock) * cents(p.cost)))), low_stock: stocked.filter((p) => p.active && p.stock <= p.low_stock) };
}
const newest = (list) => [...list].sort((a, b) => b.id - a.id);

function route(path, d, method) {
  const url = new URL(path, "https://demo.invalid/"), [, a, b, c] = url.pathname.split("/"), q = url.searchParams, n = Number(b);
  if (a === "me") return { user: { id: 0, name: me.name, username: me.username, admin: false, owner: !!me.owner }, rights: ROLES[me.role], shift: myShift() ? shiftOut(myShift()) : null, today: today(), business: BUSINESS };
  if (a === "catalog") {
    const costs = ["manage_products", "manage_stock", "view_reports"].some(can);
    return { categories: db.categories, products: db.products.filter((p) => costs || p.active).map((p) => ({ ...p, cost: costs ? p.cost : undefined })).sort((x, y) => x.category - y.category || x.name.localeCompare(y.name)) };
  }
  if (a === "categories") { need("manage_products", "add categories"); const name = words(d.name, "Name"); if (db.categories.some((x) => x.name === name && x.department === d.department)) fail("That category already exists."); db.categories.push({ id: id(), name, department: d.department, position: 0 }); return { id: db.seq }; }
  if (a === "products") { need("manage_products", "change products"); return saveProduct(b && find(db.products, n, "Product not found."), d); }
  if (a === "stock") {
    need("manage_stock", "manage stock");
    if (d) return adjust(d);
    return db.moves.filter((m) => m.product === Number(q.get("product"))).slice(0, 200).map((m) => ({ ...m, unit: db.products.find((p) => p.id === m.product).unit }));
  }
  if (a === "orders") {
    if (c === "void") return orderOut(voidOrder(n, d));
    if (d) return orderOut(saveOrder(d, n || null));
    const list = newest(db.orders.filter(visible));
    if (q.get("status") === "open") return list.filter((o) => o.status === "open").map(orderOut);
    return list.filter((o) => { const day = dayOf(o.closed_at || o.created_at); return o.status !== "open" && day >= q.get("from") && day <= q.get("to"); }).map(orderOut);
  }
  if (a === "shift") {
    if (!b) return newest(db.shifts.filter((s) => can("view_reports") || s.role === me.name)).map((s) => shiftOut(s, can("view_reports")));
    if (b === "open") { need("take_payment", "open a shift"); if (myShift()) fail("You already have an open shift.", 409); const s = { id: id(), role: me.name, opened_at: new Date().toISOString(), closed_at: null, opening_cash: cents(num(d.opening_cash || 0, "Opening cash")), moves: [] }; db.shifts.push(s); return shiftOut(s); }
    const s = needShift();
    if (b === "cash") { const v = cents(num(d.amount, "Amount", true)); if (d.direction === "out" && v > drawer(s)) fail("There is not that much cash in the drawer."); s.moves.push({ amount: d.direction === "in" ? v : -v, note: words(d.note, "Reason"), at: new Date().toISOString() }); return { ok: true }; }
    Object.assign(s, { counted_cash: cents(num(d.counted, "Counted cash")), expected_cash: drawer(s), note: words(d.note), closed_at: new Date().toISOString() });
    return shiftOut(s);
  }
  if (a === "guests") return db.stays.filter((s) => s.status === "active").map((s) => ({ id: s.id, room: roomOf(s).number, guest: s.guest }));
  if (a === "rooms") {
    need("manage_rooms", "manage rooms");
    if (!d) return { today: today(), rooms: [...db.rooms].sort((x, y) => x.number.localeCompare(y.number)), stays: db.stays.filter((s) => ["active", "reserved"].includes(s.status)).sort((x, y) => x.arrive.localeCompare(y.arrive)).map((s) => stayOut(s)), past: db.stays.filter((s) => s.status === "done").sort((x, y) => y.checked_out_at.localeCompare(x.checked_out_at)).slice(0, 30).map((s) => stayOut(s)) };
    const r = b ? find(db.rooms, n, "Room not found.") : { id: id(), status: "ready" };
    if (d.status) { r.status = d.status; return { id: r.id }; }
    need("manage_products", "add rooms or change room rates");
    const number = words(d.number, "Room number"), rate = num(d.rate, "Rate").toFixed(2);
    if (db.rooms.some((x) => x !== r && x.number === number)) fail("That room already exists.");
    Object.assign(r, { number, kind: words(d.kind, "Room type"), rate });
    if (!b) db.rooms.push(r);
    return { id: r.id };
  }
  if (a === "stays") { need("manage_rooms", "manage rooms"); if (!b) return stayOut(book(d), true); const s = find(db.stays, n, "That booking was not found."); return stayOut(c ? stayAction(s, c, d) : s, true); }
  if (a === "reports") { need("view_reports", "see reports"); return report(q.get("from"), q.get("to")); }
  fail("This part needs your own server. Connect it from the account menu.");
}

export async function handle(path, data, method, token) {
  if (/^(setup|login|password|staff)\//.test(path)) return accounts(path, data, method, token);
  load();
  signIn(token);
  const undo = JSON.stringify(db);
  try { const answer = JSON.parse(JSON.stringify(route(path, data, method))); if (data) save(); return answer; }
  catch (e) { db = JSON.parse(undo); throw e; } // Like the server, a refused action changes nothing.
}
