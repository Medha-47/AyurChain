import express from "express";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import path from "path";
import { fileURLToPath } from "url";
import { db, audit } from "./src/db.js";
import { findBadBlocks } from "./src/chain.js";
import { signToken, requireRoles } from "./src/auth.js";
import { createBatch, editBatch, decideBatch, publicView } from "./src/batches.js";
import { processImage } from "./src/imagecheck.js";
import { seedIfEmpty } from "./src/seed.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "6mb" }));
app.use(express.static(path.join(__dirname, "public")));
// QR scanner library (served from our own server, no CDN needed)
app.use("/vendor/jsqr", express.static(path.join(__dirname, "node_modules", "jsqr", "dist")));

seedIfEmpty();

const str = (v) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim().slice(0, 500));
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

function readImage(dataUrl) {
  const s = String(dataUrl || "");
  const i = s.indexOf(";base64,");
  if (!s.startsWith("data:image/") || i < 0) return null;
  const buf = Buffer.from(s.slice(i + 8), "base64");
  return buf.length > 0 && buf.length <= 5 * 1024 * 1024 ? buf : null;
}

const PORTAL_ROLE = { farmer: "farmer", lab: "laboratory" };

app.post("/api/auth/login", (req, res) => {
  const { username, password, portal } = req.body || {};
  const u = db.prepare("SELECT * FROM users WHERE username=?").get(String(username || "").trim().toLowerCase());
  if (!u || !bcrypt.compareSync(String(password || ""), u.password_hash))
    return res.status(401).json({ error: "Invalid username or password" });
  if (u.status !== "approved") return res.status(403).json({ error: "Account not approved yet" });
  if (portal && PORTAL_ROLE[portal] !== u.role)
    return res.status(403).json({ error: `This account cannot log in as ${portal === "lab" ? "laboratory" : portal}` });
  audit(u.id, "login");
  res.json({ token: signToken(u), user: { id: u.id, name: u.name, role: u.role } });
});

/* ---------- Farmer ---------- */
app.post("/api/check-image", requireRoles("farmer"), async (req, res) => {
  try {
    const buf = readImage(req.body && req.body.image);
    if (!buf) return res.status(400).json({ error: "Please choose an image under 5 MB" });
    const r = await processImage(buf);
    res.json({ verdict: r.verdict, reason: r.reason, metrics: r.metrics });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/batches", requireRoles("farmer"), async (req, res) => {
  try {
    const b = req.body || {};
    const name = str(b.name);
    const quantity = Number(b.quantity);
    const collected_on = str(b.collected_on);
    if (!name || !(quantity > 0) || !collected_on)
      return res.status(400).json({ error: "Plant name, a positive quantity and the harvest date are required" });
    const buf = readImage(b.image);
    if (!buf) return res.status(400).json({ error: "Please add a photo of the product (under 5 MB)" });
    const img = await processImage(buf);
    const id = createBatch(req.user.id, {
      name, botanical_name: str(b.botanical_name), description: str(b.description),
      quantity, location: str(b.location), lat: num(b.lat), lng: num(b.lng),
      collected_on, sell_on: str(b.sell_on),
    }, img);
    res.json({ id, image_verdict: img.verdict });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

const COLS = `b.id,b.name,b.botanical_name,b.description,b.quantity,b.unit,b.location,b.lat,b.lng,
  b.collected_on,b.sell_on,b.status,b.image_hash,b.image_verdict,b.image_reason,b.image_metrics,
  b.lab_remark,b.created_at,b.updated_at,u.name AS farmer_name`;

app.get("/api/batches", requireRoles("farmer", "laboratory"), (req, res) => {
  const rows = req.user.role === "farmer"
    ? db.prepare(`SELECT ${COLS} FROM batches b JOIN users u ON u.id=b.owner_id
                  WHERE b.owner_id=? ORDER BY b.created_at DESC, b.rowid DESC`).all(req.user.id)
    : db.prepare(`SELECT ${COLS} FROM batches b JOIN users u ON u.id=b.owner_id
                  ORDER BY b.created_at DESC, b.rowid DESC`).all();
  res.json(rows);
});

/* ---------- Laboratory ---------- */
app.put("/api/lab/batches/:id", requireRoles("laboratory"), (req, res) => {
  try {
    const b = req.body || {};
    const out = editBatch(req.params.id, req.user.id, {
      name: str(b.name), botanical_name: str(b.botanical_name), description: str(b.description),
      quantity: num(b.quantity), location: str(b.location), lat: num(b.lat), lng: num(b.lng),
      collected_on: str(b.collected_on), sell_on: str(b.sell_on),
    });
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/lab/batches/:id/decision", requireRoles("laboratory"), (req, res) => {
  try {
    const { decision } = req.body || {};
    const remark = str(req.body && req.body.remark);
    if (decision !== "approve" && decision !== "reject")
      return res.status(400).json({ error: "Decision must be approve or reject" });
    if (!remark || remark.length < 3)
      return res.status(400).json({ error: "A remark is required" });
    res.json(decideBatch(req.params.id, req.user.id, decision, remark));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* ---------- Public (no login) ---------- */
app.get("/api/public/batches", (req, res) => {
  res.json(db.prepare(
    "SELECT id,name,status FROM batches ORDER BY created_at DESC, rowid DESC LIMIT 20"
  ).all());
});

app.get("/api/public/batch/:id", (req, res) => {
  const v = publicView(req.params.id);
  if (!v) return res.status(404).json({ error: "Batch not found" });
  res.json(v);
});

app.get("/api/public/batch/:id/image", (req, res) => {
  const r = db.prepare("SELECT image FROM batches WHERE id=?").get(req.params.id);
  if (!r || !r.image) return res.status(404).end();
  res.type("jpeg").send(r.image);
});

app.get("/api/public/chain", (req, res) => {
  const bad = findBadBlocks();
  const blocks = db.prepare("SELECT * FROM blocks ORDER BY idx DESC LIMIT 100").all()
    .map((b) => ({ ...b, valid: !bad.has(b.idx) }));
  res.json({ blocks, chain_valid: bad.size === 0 });
});

app.get("/api/qr/:id", async (req, res) => {
  const exists = db.prepare("SELECT 1 FROM batches WHERE id=?").get(req.params.id);
  if (!exists) return res.status(404).json({ error: "Batch not found" });
  const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`;
  const url = `${base}/verify.html?id=${encodeURIComponent(req.params.id)}`;
  const png = await QRCode.toBuffer(url, { width: 320, margin: 2 });
  res.type("png").send(png);
});

app.use((err, req, res, next) => {
  if (err && err.type === "entity.too.large") return res.status(413).json({ error: "Upload too large" });
  console.error(err);
  res.status(500).json({ error: "Server error" });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`AyurChain running on http://localhost:${PORT}`));