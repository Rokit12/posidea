const d = window.DETAILS || {};
const put = (id, value, href) => {
  if (!value) return false;
  const row = document.getElementById(id), out = row.querySelector("dd");
  if (href) { const a = document.createElement("a"); a.href = href; a.textContent = value; out.append(a); } else out.textContent = value;
  row.hidden = false;
  return true;
};
const safeMap = /^https:\/\//.test(d.map || "") ? d.map : "";
const any = [
  put("where", d.place, safeMap), put("hours", d.hours), put("phone", d.phone, `tel:${(d.phone || "").replace(/[^\d+]/g, "")}`),
  put("whatsapp", d.whatsapp && "Send a message", `https://wa.me/${(d.whatsapp || "").replace(/\D/g, "")}`),
].some(Boolean);
document.getElementById("details").hidden = !any;
if (d.phone) {
  const call = document.getElementById("call");
  call.href = `tel:${d.phone.replace(/[^\d+]/g, "")}`;
  call.textContent = `Call ${d.phone}`;
  call.hidden = false;
}

// Footer: the same contact details again, and how to pay.
const foot = document.getElementById("footdetails");
for (const id of ["where", "hours", "phone", "whatsapp"]) {
  const row = document.getElementById(id);
  if (row.hidden) continue;
  const li = document.createElement("li"), link = row.querySelector("dd a");
  if (id === "whatsapp") link.textContent = "WhatsApp us";
  li.append(...[...row.querySelector("dd").childNodes].map((n) => n.cloneNode(true)));
  foot.append(li);
}
document.getElementById("footcontact").hidden = !foot.children.length;
document.getElementById("year").textContent = new Date().getFullYear();

window.showTill = (number) => {
  const clean = String(number || "").trim();
  document.getElementById("tillrow").hidden = !clean;
  document.getElementById("tillnumber").textContent = clean;
};
window.showTill(d.till);
const copy = document.getElementById("copytill");
copy.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(document.getElementById("tillnumber").textContent); copy.textContent = "Copied"; }
  catch { getSelection().selectAllChildren(document.getElementById("tillnumber")); copy.textContent = "Press and hold to copy"; }
  setTimeout(() => { copy.textContent = "Copy"; }, 2500);
});
