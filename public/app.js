const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function currentUser() {
  try { return JSON.parse(localStorage.getItem("user")); } catch { return null; }
}

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  const t = localStorage.getItem("token");
  if (t) headers.Authorization = "Bearer " + t;
  const r = await fetch(path, { ...opts, headers });
  let j = {};
  try { j = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(j.error || "Request failed"); e.status = r.status; throw e; }
  return j;
}

function guard(role, loginPage) {
  const u = currentUser();
  if (!u || u.role !== role || !localStorage.getItem("token")) { location.href = loginPage; return null; }
  return u;
}

function logout(loginPage) {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  location.href = loginPage;
}

async function portalLogin(portal, dest) {
  $("err").textContent = "";
  try {
    const j = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: $("email").value.trim(), password: $("password").value, portal }),
    });
    localStorage.setItem("token", j.token);
    localStorage.setItem("user", JSON.stringify(j.user));
    location.href = dest;
  } catch (e) { $("err").textContent = e.message; }
}

function badge(status) {
  const m = { submitted: ["b-wait", "Pending lab review"], certified: ["b-ok", "Certified"], rejected: ["b-bad", "Rejected / altered"] }[status] || ["b-wait", status];
  return `<span class="badge ${m[0]}">${esc(m[1])}</span>`;
}

function verdictBadge(v) {
  const cls = { Good: "b-ok", Suspicious: "b-warn", Bad: "b-bad" }[v] || "b-wait";
  return `<span class="badge ${cls}">${esc(v)}</span>`;
}