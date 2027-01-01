import { api } from "./api.js";
import { can, state } from "./app.js";
import { cartInUse, needShift, openBill } from "./sell.js";
import { fullReceipt, hasLink, qrCode, receiptLink } from "./receipt-link.js";
import { cash, choices, dialog, field, formDialog, h, input, printNode, qty, table, toast, when } from "./ui.js";

const STATUS = { open: "Open", paid: "Paid", room: "Charged to room", void: "Void" };
let tab = "open", date = null;

export async function billsView() {
  const today = state.me.today, box = h("div");
  const pick = input({ type: "date", value: date || today, max: today, "aria-label": "Day", onchange: () => { date = pick.value; load(); } });
  async function load() {
    pick.hidden = tab === "open";
    const day = pick.value || today;
    const list = await api(tab === "open" ? "orders/?status=open" : `orders/?from=${day}&to=${day}`);
    box.replaceChildren(table(["Bill", "For", "Staff", tab === "open" ? "Opened" : "Closed", "Status", "#Total", ""], list.map((o) => [
      `${o.id}`, o.table || o.guest || "", o.staff, when(o.closed_at || o.created_at), h("span.tag", { class: o.status }, STATUS[o.status]), cash(o.total),
      h("button", { type: "button", onclick: () => details(o) }, "Open")]),
    tab === "open" ? "No open bills. Save a bill from Sell to keep it here." : "No closed bills on this day."));
  }
  const safe = () => load().catch((e) => box.replaceChildren(h("p.empty", {}, e.message)));

  function details(o) {
    const d = dialog(`Bill ${o.id}`,
      h("p", {}, [STATUS[o.status], o.table, o.guest].filter(Boolean).join(", ")),
      o.void_reason && h("p", {}, `Reason: ${o.void_reason}`),
      table(["Item", "#Quantity", "#Amount"], o.items.map((i) => [h("span", {}, i.name, i.note && h("small.block", {}, i.note)), qty(i.qty, i.unit), cash(i.amount)]), ""),
      Number(o.discount) > 0 && h("p.right", {}, `Discount ${cash(o.discount)}`), h("p.due", {}, "Total ", h("strong", {}, cash(o.total))),
      hasLink(o) && h("details.qrbox", {}, h("summary", {}, "Receipt QR code for the customer"), h("div.scan", {}, qrCode(receiptLink(o)))),
      h("div.actions", {},
        o.status !== "void" && can("void_sale") && h("button.danger", { type: "button", onclick: () => { d.close(); voidBill(o); } }, "Void bill"),
        h("button", { type: "button", onclick: () => printNode(fullReceipt(o, state.me.business)) }, "Print"),
        o.status === "open" && h("button.primary", { type: "button", onclick: () => {
          if (cartInUse()) return toast("Save or clear the bill you have on Sell first.", true);
          d.close(); openBill(o);
        } }, can("take_payment") ? "Add items or pay" : "Add items")));
  }

  async function voidBill(o) {
    if (o.payments.length && !(await needShift())) return;
    const reason = input({ required: true, maxLength: 200 }), back = input({ type: "checkbox", checked: true });
    formDialog(`Void bill ${o.id}`, [h("p", {}, o.payments.length ? `Give back ${cash(o.total)} the same way it was paid. Cash comes out of your drawer.` : "The bill will be cancelled."),
      field("Reason", reason), field("Put the items back into stock", back)], "Void bill", async () => {
      await api(`orders/${o.id}/void/`, { reason: reason.value, restock: back.checked }); toast(`Bill ${o.id} voided`); safe();
    }, { danger: true });
  }

  await load();
  return [h("div.head", {}, h("h1", {}, "Bills"), choices([["open", "Open"], ["closed", "Closed"]], tab, (t) => { tab = t; safe(); }, "Show"), pick), box];
}
