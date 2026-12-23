import { api } from "./api.js";
import { can, go, state } from "./app.js";
import { needShift, payDialog } from "./sell.js";
import { addDays, amount, busy, cash, cents, dateText, dialog, field, formDialog, h, input, METHODS, money, plain, printNode, select, table, toast, when } from "./ui.js";

const STATUS = { ready: "Ready", cleaning: "Needs cleaning", closed: "Out of use" };
const nights = (n) => `${n} ${Number(n) === 1 ? "night" : "nights"}`;

export async function roomsView() {
  const { today, rooms, stays, past } = await api("rooms/");
  const active = Object.fromEntries(stays.filter((s) => s.status === "active").map((s) => [s.room, s]));
  const reserved = stays.filter((s) => s.status === "reserved");
  const act = (id, action, data = {}) => api(`stays/${id}/${action}/`, data);
  const done = (msg) => { toast(msg); go("rooms"); };

  function book(room, now) {
    const which = select(rooms.filter((r) => r.status !== "closed").map((r) => [r.id, `Room ${r.number}, ${r.kind}, ${cash(r.rate)}`]), room?.id);
    const guest = input({ required: true, maxLength: 80 }), phone = input({ type: "tel", maxLength: 40 }), idn = input({ maxLength: 40 });
    const from = input({ type: "date", value: today, min: today, required: true }), to = input({ type: "date", value: addDays(today, 1), min: addDays(today, 1), required: true });
    from.addEventListener("change", () => { to.min = addDays(from.value, 1); if (to.value <= from.value) to.value = to.min; });
    formDialog(now ? `Check in to room ${room.number}` : "New booking", [!now && field("Room", which), field("Guest name", guest),
      h("div.pair", {}, field("Phone", phone), field("ID or passport number", idn)),
      h("div.pair", {}, !now && field("Arrives", from), field("Leaves", to))], now ? "Check in" : "Save booking", async () => {
      await api("stays/", { room: now ? room.id : Number(which.value), guest: guest.value, phone: phone.value, id_number: idn.value, arrive: from.value, depart: to.value, check_in: now });
      done(now ? "Guest checked in" : "Booking saved");
    });
  }

  function dates(s) {
    const from = input({ type: "date", value: s.arrive, min: today }), to = input({ type: "date", value: s.depart, min: today, required: true });
    formDialog("Change dates", [s.status === "reserved" && field("Arrives", from), field("Leaves", to)], "Save dates", async () => { await act(s.id, "dates", { arrive: from.value, depart: to.value }); done("Dates changed"); });
  }

  function refundDialog(title, text, button, s, action) {
    const m = select(Object.entries(METHODS), "cash");
    formDialog(title, [h("p", {}, text), field("Give the refund by", m)], button, async () => { await act(s.id, action, { refund_method: m.value }); done(action === "cancel" ? "Booking cancelled" : "Guest checked out"); }, { danger: action === "cancel" });
  }

  async function open(id) {
    const s = await api(`stays/${id}/`), b = s.bill, balance = cents(b.balance);
    const row = (a, z) => h("div", {}, h("span", {}, a), h("span", {}, z));
    const sheet = h("div.receipt", {}, h("h1", {}, state.me.business.name), h("p", {}, `${s.guest}, room ${s.room_number}`), h("p", {}, `${dateText(s.arrive)} to ${dateText(s.depart)}`), h("hr"),
      h("div.r", {}, h("span", {}, nights(b.nights)), h("span", {}, cash(b.room))), s.orders.map((o) => h("div.r", {}, h("span", {}, `Bill ${o.id}`), h("span", {}, cash(o.total)))),
      h("div.r", {}, h("span", {}, "Paid"), h("span", {}, "-" + cash(b.paid))), h("div.r.big", {}, h("span", {}, "Balance"), h("span", {}, cash(b.balance))),
      state.me.business.till_number && h("p.till-number", {}, "Till number ", h("strong", {}, state.me.business.till_number)));
    const pay = async () => {
      if (!(await needShift())) return;
      d.close();
      const sum = amount({ required: true, value: balance > 0 ? plain(balance) : "" });
      formDialog("Payment from guest", [field("Amount to pay now", sum)], "Continue", async () => {
        const c = cents(sum.value);
        if (!(c > 0)) throw new Error("Enter an amount above zero.");
        setTimeout(() => payDialog("Payment from guest", c, async (payments, change) => { await act(id, "pay", { payments }); done(change > 0 ? `Payment saved. Change ${money(change)}` : "Payment saved"); }));
      });
    };
    const checkOut = async () => {
      if (balance !== 0 && !(await needShift())) return;
      d.close();
      if (balance > 0) payDialog(`Check out ${s.guest}`, balance, async (payments, change) => { await act(id, "check_out", { payments }); done(change > 0 ? `Checked out. Change ${money(change)}` : "Guest checked out"); }, { label: "Pay and check out" });
      else if (balance < 0) refundDialog(`Check out ${s.guest}`, `The guest has paid ${money(-balance)} too much.`, "Refund and check out", s, "check_out");
      else { await act(id, "check_out"); done("Guest checked out"); }
    };
    const cancel = async () => {
      if (cents(b.paid) > 0) { if (!(await needShift())) return; d.close(); return refundDialog("Cancel booking", `The guest paid ${cash(b.paid)}, which must be given back.`, "Refund and cancel", s, "cancel"); }
      d.close();
      formDialog("Cancel booking", [h("p", {}, `Cancel the booking for ${s.guest}?`)], "Cancel booking", async () => { await act(id, "cancel"); done("Booking cancelled"); }, { danger: true });
    };
    const btn = (label, f, cls = "") => h("button", { type: "button", class: cls, onclick: (e) => busy(e.target, f) }, label);
    const d = dialog(`${s.guest}, room ${s.room_number}`,
      h("p", {}, [`${dateText(s.arrive)} to ${dateText(s.depart)}`, s.phone, s.id_number].filter(Boolean).join(", ")),
      h("div.sums", {}, row(`${nights(b.nights)} at ${cash(s.rate)}`, cash(b.room)), s.orders.map((o) => row(`Bill ${o.id}, ${o.items.map((i) => i.name).join(", ")}`, cash(o.total))),
        s.payments.map((p) => row(`${Number(p.amount) < 0 ? "Refund" : "Paid"}, ${METHODS[p.method]}, ${when(p.at)}`, money(-cents(p.amount)))),
        h("div.total", {}, h("span", {}, balance < 0 ? "To refund" : "Balance"), h("strong", {}, money(Math.abs(balance))))),
      s.status === "active" && h("p", {}, h("small", {}, "Nights are counted up to today.")),
      h("div.actions", {}, s.status === "reserved" && btn("Cancel booking", cancel, "danger"), btn("Change dates", async () => { d.close(); dates(s); }), btn("Print bill", async () => printNode(sheet)),
        can("take_payment") && btn("Take payment", pay),
        s.status === "active" ? btn("Check out", checkOut, "primary") : btn("Check in", async () => { await act(id, "check_in"); d.close(); done("Guest checked in"); }, "primary")));
  }

  const setStatus = (r, status, msg) => (e) => busy(e.target, async () => { await api(`rooms/${r.id}/`, { status }, "PATCH"); done(msg); });
  const key = (r) => {
    const s = active[r.id], next = reserved.find((x) => x.room === r.id), late = s && s.depart < today;
    const state_ = s ? "taken" : r.status;
    return h("li.key", { class: state_ },
      h("div.number", {}, r.number), h("div.about", {}, h("strong", {}, s ? s.guest : STATUS[r.status]),
        h("span", {}, s ? (late ? `Was due to leave ${dateText(s.depart)}` : s.depart === today ? "Leaves today" : `Leaves ${dateText(s.depart)}`) : `${r.kind}, ${cash(r.rate)} a night`),
        !s && next && h("span", {}, `Booked from ${dateText(next.arrive)}`)),
      h("div.do", {}, s ? h("button", { type: "button", onclick: (e) => busy(e.target, () => open(s.id)) }, "Open stay")
        : r.status === "ready" ? [h("button", { type: "button", onclick: () => book(r, true) }, "Check in"), h("button.quiet", { type: "button", onclick: setStatus(r, "closed", `Room ${r.number} is out of use`) }, "Take out of use")]
        : h("button", { type: "button", onclick: setStatus(r, "ready", `Room ${r.number} is ready`) }, "Mark ready")));
  };
  return [h("div.head", {}, h("h1", {}, "Rooms"), rooms.length > 0 && h("button.primary", { type: "button", onclick: () => book() }, "New booking")),
    rooms.length ? h("ul.keys", {}, rooms.map(key)) : h("p.empty", {}, "No rooms yet. Add them under Products."),
    h("h2", {}, "Bookings"),
    table(["Guest", "Room", "Arrives", "Leaves", "#Paid", ""], reserved.map((s) => [s.guest, s.room_number, dateText(s.arrive), dateText(s.depart), cash(s.bill.paid), h("button", { type: "button", onclick: (e) => busy(e.target, () => open(s.id)) }, "Open")]), "No bookings ahead."),
    h("h2", {}, "Recently checked out"),
    table(["Guest", "Room", "Arrived", "Left", "#Paid"], past.map((s) => [s.guest, s.room_number, dateText(s.arrive), when(s.checked_out_at), cash(s.bill.paid)]), "Nobody has checked out yet.")];
}
