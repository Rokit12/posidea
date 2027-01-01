// Staff accounts on this device, for a till with no server. With a server, Django's admin does this.
import { api, session } from "./api.js";
import { state } from "./app.js";
import { dialog, field, formDialog, h, input, select, table, toast } from "./ui.js";

const ROLES = [
  ["Manager", "Everything, including Admin, reports and staff"],
  ["Cashier", "Sell from every department and take payments"],
  ["Waiter", "Save restaurant and pub bills for a cashier to settle"],
  ["Bartender", "Sell from the pub and take payments"],
  ["Butcher", "Sell from the butchery and take payments"],
  ["Receptionist", "Rooms and bookings, and take payments"],
  ["Storekeeper", "Receive, count and write off stock"],
];
const HINT = "At least 8 characters, not only numbers";

export async function staffDialog() {
  const box = h("div");
  const load = async () => {
    const list = await api("staff/");
    box.replaceChildren(table(["Name", "Username", "Role", ""], list.map((u) => [u.name, u.username, u.owner ? "Owner" : u.active ? u.role : `${u.role}, switched off`,
      h("button", { type: "button", "aria-label": `Change ${u.name}`, disabled: u.owner && !state.me.user.owner, onclick: () => edit(u) }, "Change")]), ""));
  };
  function rolePicker(value) {
    const what = h("small"), pick = select(ROLES.map(([r]) => [r, r]), value);
    const say = () => { what.textContent = ROLES.find(([r]) => r === pick.value)[1]; };
    pick.addEventListener("change", say); say();
    return [pick, h("div", {}, field("Role", pick), what)];
  }
  function add() {
    const name = input({ required: true, maxLength: 60 }), user = input({ required: true, maxLength: 30, autocapitalize: "none" }), pass = input({ type: "password", autocomplete: "new-password", required: true });
    const [role, row] = rolePicker("Cashier");
    formDialog("Add staff", [field("Name", name, "Shown on receipts"), field("Username", user), row, field("Password", pass, HINT)], "Add staff", async () => {
      await api("staff/", { name: name.value, username: user.value, role: role.value, password: pass.value }); toast(`${name.value.trim()} can now sign in`); await load();
    });
  }
  function edit(u) {
    const pass = input({ type: "password", autocomplete: "new-password" }), on = input({ type: "checkbox", checked: u.active });
    const [role, row] = rolePicker(u.role);
    formDialog(`Change ${u.name}`, [!u.owner && row, field("New password", pass, `Leave empty to keep the old one. ${HINT}`), !u.owner && field("Can sign in", on)], "Save changes", async () => {
      const saved = await api(`staff/${u.id}/`, { ...(!u.owner && { role: role.value, active: on.checked }), ...(pass.value && { password: pass.value }) }, "PATCH");
      if (saved.token) session.token = saved.token;
      toast(`${u.name} saved`); await load();
    });
  }
  await load();
  dialog("Staff and rights", box, h("p", {}, h("small", {}, "These accounts work on this device only. Once your server is connected, you add staff there and can set each right one by one.")), h("button.primary", { type: "button", onclick: add }, "Add staff"));
}
