// Talks to the Django backend.
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const tidy = (u) => (u || "").trim().replace(/\/+$/, "").replace(/\/(api|admin)$/, "");

export const server = {
  fixed: tidy(window.POS_CONFIG?.API_URL),
  get url() { return this.fixed || localStorage.getItem("pos-server") || (LOCAL ? `http://${location.hostname}:8000` : ""); },
  set url(v) { v ? localStorage.setItem("pos-server", tidy(v)) : localStorage.removeItem("pos-server"); },
  // With no server set up yet, the till runs on sample data in the browser. Add ?demo to see it on localhost.
  get demo() { return !this.fixed && !localStorage.getItem("pos-server") && (!LOCAL || location.search === "?demo"); },
};
export const session = {
  get token() { return sessionStorage.getItem("pos-token"); },
  set token(v) { v ? sessionStorage.setItem("pos-token", v) : sessionStorage.removeItem("pos-token"); },
};
let signedOut = () => {};
export const onSignedOut = (f) => { signedOut = f; };

export async function api(path, data, method = data ? "POST" : "GET") {
  if (server.demo) {
    try { return await (await import("./demo.js")).handle(path, data, method, session.token); }
    catch (e) { if (e.status === 401 && session.token) { session.token = null; signedOut(); } throw e; }
  }
  if (!server.url) throw new Error("Enter the server address first.");
  if (location.protocol === "https:" && /^http:\/\/(?!localhost|127\.0\.0\.1)/.test(server.url)) throw new Error("The server address must start with https://");
  let r;
  try {
    r = await fetch(`${server.url}/api/${path}`, {
      method, cache: "no-store",
      headers: { ...(data && { "Content-Type": "application/json" }), ...(session.token && { Authorization: `Bearer ${session.token}` }) },
      body: data && JSON.stringify(data),
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    const e = new Error("Could not reach the server. Check the internet connection and try again.");
    e.offline = true;
    throw e;
  }
  const json = await r.json().catch(() => null);
  if (r.ok && json) return json;
  if (r.status === 401 && session.token) { session.token = null; signedOut(); }
  const e = new Error(json?.detail || (r.ok ? "That address is not a till server." : `The server had a problem (${r.status}). Try again, or check its error log.`));
  e.status = r.status;
  throw e;
}
