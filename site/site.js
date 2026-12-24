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
