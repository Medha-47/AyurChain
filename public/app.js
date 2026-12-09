const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const LOGO = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19c0-8.5 5.5-14 14-14 0 8.5-5.5 14-14 14z"/><path d="M5 19c3.2-4.2 6.5-7.2 10.5-9.5"/></svg>`;
const DASH = { farmer: "farmer.html", laboratory: "lab.html" };
const ROLE_LABEL = { farmer: "Farmer", laboratory: "Laboratory" };
const PORTAL_OF = { farmer: "farmer", laboratory: "lab" };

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

/** Redirect to the home page with the login popup open if the right role is not logged in. */
function guard(role) {
  const u = currentUser();
  if (!u || u.role !== role || !localStorage.getItem("token")) {
    location.href = "index.html?login=" + PORTAL_OF[role];
    return null;
  }
  return u;
}

function logout() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  location.href = "index.html";
}

function badge(status) {
  const m = { submitted: ["b-wait", "Pending lab review"], certified: ["b-ok", "Certified"], rejected: ["b-bad", "Rejected / altered"] }[status] || ["b-wait", status];
  return `<span class="badge ${m[0]}">${esc(m[1])}</span>`;
}

function verdictBadge(v) {
  const cls = { Good: "b-ok", Suspicious: "b-warn", Bad: "b-bad" }[v] || "b-wait";
  return `<span class="badge ${cls}">${esc(v)}</span>`;
}

/** QR image with the batch code printed underneath, plus copy and download. */
function qrBlock(id, size = 140) {
  const enc = encodeURIComponent(id);
  return `<figure class="qr"><img src="/api/qr/${enc}" width="${size}" height="${size}" alt="QR code for ${esc(id)}">
    <figcaption><code class="batchcode">${esc(id)}</code>
    <span class="qr-actions"><button type="button" class="mini" onclick="copyCode('${esc(id)}',this)">Copy code</button>
    <a class="mini" href="/api/qr/${enc}" download="${esc(id)}-qr.png">Download QR</a></span></figcaption></figure>`;
}

function copyCode(id, btn) {
  const done = () => { const t = btn.textContent; btn.textContent = "Copied"; setTimeout(() => (btn.textContent = t), 1200); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(id).then(done, done);
  else done();
}

/* ---------- Header with Login dropdown ---------- */
function renderHeader() {
  const el = $("topbar");
  if (!el) return;
  const u = currentUser();
  const loggedIn = u && localStorage.getItem("token");
  el.innerHTML = `<div class="wrap top-in">
    <a class="brand" href="index.html">${LOGO}<span>Ayur<b>Chain</b></span></a>
    <nav class="nav"><a class="navlink" href="explorer.html">Ledger</a><a class="navlink" href="developers.html">Open API</a>
    ${loggedIn
      ? `<a class="navlink" href="${DASH[u.role] || "index.html"}">Dashboard</a>
         <span class="chip">${esc(u.name)} · ${esc(ROLE_LABEL[u.role] || u.role)}</span>
         <button class="navbtn" id="logoutBtn">Logout</button>`
      : `<div class="menu"><button class="navbtn login" id="loginBtn" aria-haspopup="true" aria-expanded="false">Login &#9662;</button>
         <div class="dropdown" id="loginMenu" hidden>
           <button data-role="user"><b>User</b><small>Scan and verify a product</small></button>
           <button data-role="farmer"><b>Farmer</b><small>Register harvests</small></button>
           <button data-role="lab"><b>Laboratory</b><small>Review and certify batches</small></button>
         </div></div>`}
    </nav></div>`;

  const lo = $("logoutBtn");
  if (lo) lo.onclick = logout;
  const btn = $("loginBtn"), menu = $("loginMenu");
  if (btn) {
    btn.onclick = (e) => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      btn.setAttribute("aria-expanded", String(!menu.hidden));
    };
    menu.onclick = (e) => {
      const b = e.target.closest("button[data-role]");
      if (!b) return;
      menu.hidden = true;
      pickRole(b.dataset.role);
    };
    document.addEventListener("click", () => { menu.hidden = true; });
  }
}

function pickRole(role) {
  if (role === "user") {
    const onHome = location.pathname === "/" || location.pathname.endsWith("/index.html");
    if (onHome) window.scrollTo({ top: 0, behavior: "smooth" });
    else location.href = "index.html";
    return;
  }
  openLogin(role);
}

/* ---------- Login popup ---------- */
function closeLogin() {
  const m = $("loginModal");
  if (m) m.remove();
}

function openLogin(role) {
  closeLogin();
  const farmer = role === "farmer";
  const back = document.createElement("div");
  back.className = "modal-back";
  back.id = "loginModal";
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="Login">
    <button class="x" id="lmClose" aria-label="Close">&times;</button>
    <p class="eyebrow dark">${farmer ? "Farmer portal" : "Laboratory portal"}</p>
    <h3>${farmer ? "Farmer login" : "Laboratory login"}</h3>
    <form id="lmForm">
      <label>Username</label>
      <input id="lmUser" autocomplete="username" autocapitalize="none" spellcheck="false" required>
      <label>Password</label>
      <div class="pw"><input id="lmPass" type="password" autocomplete="current-password" required>
        <button type="button" class="show" id="lmShow">Show</button></div>
      <div id="lmErr" class="err" style="margin-top:8px"></div>
      <button class="btn primary block" type="submit">Login</button>
    </form></div>`;
  document.body.appendChild(back);
  $("lmUser").focus();

  back.addEventListener("click", (e) => { if (e.target === back) closeLogin(); });
  $("lmClose").onclick = closeLogin;
  $("lmShow").onclick = () => {
    const p = $("lmPass");
    p.type = p.type === "password" ? "text" : "password";
    $("lmShow").textContent = p.type === "password" ? "Show" : "Hide";
  };
  $("lmForm").onsubmit = async (e) => {
    e.preventDefault();
    $("lmErr").textContent = "";
    try {
      const j = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: $("lmUser").value, password: $("lmPass").value, portal: role }),
      });
      localStorage.setItem("token", j.token);
      localStorage.setItem("user", JSON.stringify(j.user));
      location.href = DASH[j.user.role];
    } catch (err) { $("lmErr").textContent = err.message; }
  };
}

document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeLogin(); });

document.addEventListener("DOMContentLoaded", () => {
  renderHeader();
  const p = new URLSearchParams(location.search).get("login");
  if (p === "farmer" || p === "lab") openLogin(p);
});