// The QR code on a receipt. Scanning it opens the receipt on the customer's own phone.
//
// With a server, the link holds the bill's long random number and the page asks the server for it.
// Without one, nobody else can reach this device's sales, so the link itself carries the receipt.
import qrcode from "./vendor/qrcode.js";
import { server } from "./api.js";
import { cents, h, lineCents, plain, receipt } from "./ui.js";

const PAGE = () => new URL("../receipt/", location.href.split(/[?#]/)[0]).href;
const LIMIT = 900; // Characters. Longer than this, the squares get too small to scan from paper.
const safe = (t) => encodeURIComponent(t || "").replace(/%20/g, "+").replace(/[~!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const open = (t) => decodeURIComponent((t || "").replace(/\+/g, " "));

export function pack(o) {
  const head = ["1", o.id, Math.floor(Date.parse(o.closed_at) / 1000), safe(o.staff), safe(o.table), o.status, cents(o.discount)].join("~");
  const pays = o.payments.map((p) => `!p${{ cash: "c", card: "d", mobile: "m" }[p.method]}~${cents(p.amount)}~${p.tendered ? cents(p.tendered) : ""}`).join("");
  let text = head, rest = 0, left = 0;
  for (const i of o.items) {
    const line = `!i${safe(i.name)}~${{ kg: "k", night: "n" }[i.unit] || "e"}~${Number(Number(i.qty).toFixed(6))}~${cents(i.price)}`;
    if (left || text.length + line.length + pays.length > LIMIT) { left++; rest += cents(i.amount); } else text += line;
  }
  if (left) text += `!i${safe(`Other items (${left})`)}~e~1~${rest}`;
  return text + pays;
}

export function unpack(text) {
  const [head, ...parts] = text.split("!"), [version, id, time, staff, table, status, discount] = head.split("~");
  if (version !== "1" || !/^\d+$/.test(id) || !/^\d+$/.test(time) || !["paid", "room"].includes(status)) throw new Error("bad");
  const items = [], payments = [];
  for (const part of parts) {
    const f = part.slice(1).split("~");
    if (part[0] === "i") {
      const price = plain(Number(f[3]));
      items.push({ name: open(f[0]), unit: { k: "kg", n: "night" }[f[1]] || "each", qty: Number(f[2]), price, amount: plain(lineCents(f[2], price)) });
    } else if (part[0] === "p") payments.push({ method: { c: "cash", d: "card", m: "mobile" }[f[0]] || "cash", amount: plain(Number(f[1])), tendered: f[2] ? plain(Number(f[2])) : null, reference: "" });
  }
  const subtotal = items.reduce((t, i) => t + cents(i.amount), 0), total = subtotal - Number(discount);
  if (!items.length || !Number.isFinite(total)) throw new Error("bad");
  return { id: Number(id), closed_at: new Date(Number(time) * 1000).toISOString(), staff: open(staff), table: open(table), status, items, payments,
    subtotal: plain(subtotal), discount: plain(Number(discount)), total: plain(total), tax: "0.00" };
}

export const hasLink = (o) => o.status === "paid" || o.status === "room";
export const receiptLink = (o) => PAGE() + "#" + (server.fixed ? `u.${o.uuid}` : pack(o));

export function qrCode(text) {
  const qr = qrcode(0, "L");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount(), ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  path.setAttribute("d", d);
  svg.append(path);
  // Four empty squares all round: scanners need that margin.
  for (const [k, v] of Object.entries({ viewBox: `0 0 ${n + 8} ${n + 8}`, class: "qr", role: "img", "aria-label": "QR code for this receipt", "shape-rendering": "crispEdges" })) svg.setAttribute(k, v);
  return svg;
}

export function fullReceipt(o, b) {
  const paper = receipt(o, b);
  if (hasLink(o)) paper.append(h("div.scan", {}, qrCode(receiptLink(o)), h("p", {}, "Scan to keep this receipt on your phone")));
  return paper;
}
