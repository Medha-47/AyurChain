import "dotenv/config";
import express from "express";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import path from "path";
import { fileURLToPath } from "url";
import { db, audit } from "./src/db.js";
import { findBadBlocks } from "./src/chain.js";
import { signToken, requireRoles } from "./src/auth.js";
import { createBatch, editBatch, decideBatch, publicView, snapshotHash } from "./src/batches.js";
import { processImage } from "./src/imagecheck.js";
import { seedIfEmpty } from "./src/seed.js";
import * as chain from "./src/onchain.js";
import { ABI } from "./src/abi.js";
import { pinBytes, ipfsEnabled, GATEWAY } from "./src/ipfs.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "6mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/vendor/jsqr", express.static(path.join(__dirname, "node_modules", "jsqr", "dist")));
app.use("/vendor/ethers", express.static(path.join(__dirname, "node_modules", "ethers", "dist")));

seedIfEmpty();

const str = (v) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim().slice(0, 500));
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const isSample = (id) => /-DEMO-\d+$/.test(String(id));
const ZERO32 = "0x" + "0".repeat(64);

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
  b.lab_remark,b.created_at,b.updated_at,u.name AS farmer_name,
  (SELECT tx_hash FROM chain_txs WHERE batch_id=b.id AND kind='register') AS reg_tx,
  (SELECT tx_hash FROM chain_txs WHERE batch_id=b.id AND kind='decide') AS decide_tx`;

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

/* ---------- Blockchain (wallets + relayed signed messages) ---------- */
const noChain = (res) => res.status(503).json({ error: "Blockchain mode is not configured on this server" });

app.get("/api/config", (req, res) => {
  res.json({
    enabled: chain.chainEnabled,
    chainId: chain.CHAIN_ID,
    rpc: chain.RPC_URL,
    explorer: chain.EXPLORER,
    contract: chain.CONTRACT_ADDRESS,
    abi: ABI,
    ipfs: ipfsEnabled,
    ipfsGateway: GATEWAY,
    domain: { name: "AyurChain", version: "1", chainId: chain.CHAIN_ID, verifyingContract: chain.CONTRACT_ADDRESS },
  });
});

app.get("/api/wallet/me", requireRoles("farmer", "laboratory"), (req, res) => {
  res.json(chain.getWallet(req.user.id));
});

app.post("/api/wallet/link", requireRoles("farmer", "laboratory"), async (req, res) => {
  try {
    if (!chain.chainEnabled) return noChain(res);
    if (!chain.canRelay(req.user.id)) return res.status(429).json({ error: "Too many on-chain requests. Try again later." });
    const role = req.user.role === "farmer" ? "farmer" : "lab";
    const name = role === "farmer" ? `Farmer ${req.user.name}` : `Demo Lab - ${req.user.name}`;
    res.json(await chain.setWalletRole(req.user.id, String((req.body || {}).address || ""), role, name));
  } catch (e) {
    res.status(400).json({ error: chain.friendlyError(e) });
  }
});

const collectedHash = (id) => {
  const ev = db.prepare("SELECT payload FROM events WHERE batch_id=? AND type='COLLECTED' ORDER BY id LIMIT 1").get(id);
  return ev ? JSON.parse(ev.payload).snapshot_hash : null;
};

app.get("/api/chain/prepare/:id", requireRoles("farmer", "laboratory"), (req, res) => {
  try {
    if (!chain.chainEnabled) return noChain(res);
    const id = req.params.id;
    if (isSample(id)) return res.status(400).json({ error: "Sample batches are not anchored on-chain" });
    const row = db.prepare("SELECT * FROM batches WHERE id=?").get(id);
    if (!row) return res.status(404).json({ error: "Batch not found" });
    const key = chain.batchKey(id);
    if (req.user.role === "farmer") {
      if (row.owner_id !== req.user.id) return res.status(403).json({ error: "This is not your batch" });
      return res.json({ kind: "register", batchKey: key, dataHash: "0x" + collectedHash(id) });
    }
    if (row.status === "submitted") return res.status(400).json({ error: "Approve or reject the batch first" });
    const approved = row.status === "certified";
    const cert = db.prepare("SELECT cert_hash FROM certificates WHERE batch_id=?").get(id);
    res.json({
      kind: "decide", batchKey: key, approved,
      certHash: approved && cert ? "0x" + cert.cert_hash : ZERO32,
      snapshotHash: "0x" + snapshotHash(row),
    });
  } catch (e) {
    res.status(400).json({ error: chain.friendlyError(e) });
  }
});

const SIG_RE = /^0x[0-9a-fA-F]{130}$/;

app.post("/api/chain/register", requireRoles("farmer"), async (req, res) => {
  try {
    if (!chain.chainEnabled) return noChain(res);
    if (!chain.canRelay(req.user.id)) return res.status(429).json({ error: "Too many on-chain requests. Try again later." });
    const { batchId, signature } = req.body || {};
    const row = db.prepare("SELECT * FROM batches WHERE id=?").get(String(batchId || ""));
    if (!row || row.owner_id !== req.user.id) return res.status(404).json({ error: "Batch not found" });
    if (isSample(row.id)) return res.status(400).json({ error: "Sample batches are not anchored on-chain" });
    if (!SIG_RE.test(String(signature || ""))) return res.status(400).json({ error: "Bad signature" });
    const r = await chain.relayRegister(row.id, collectedHash(row.id), signature);
    if (row.image) pinBytes(`${row.id}.jpg`, row.image, "image/jpeg").then((cid) => cid && chain.saveCid(row.id, "photo", cid));
    res.json(r);
  } catch (e) {
    res.status(400).json({ error: chain.friendlyError(e) });
  }
});

app.post("/api/chain/decide", requireRoles("laboratory"), async (req, res) => {
  try {
    if (!chain.chainEnabled) return noChain(res);
    if (!chain.canRelay(req.user.id)) return res.status(429).json({ error: "Too many on-chain requests. Try again later." });
    const { batchId, signature } = req.body || {};
    const row = db.prepare("SELECT * FROM batches WHERE id=?").get(String(batchId || ""));
    if (!row) return res.status(404).json({ error: "Batch not found" });
    if (isSample(row.id)) return res.status(400).json({ error: "Sample batches are not anchored on-chain" });
    if (row.status === "submitted") return res.status(400).json({ error: "Approve or reject the batch first" });
    if (!SIG_RE.test(String(signature || ""))) return res.status(400).json({ error: "Bad signature" });
    const approved = row.status === "certified";
    const cert = db.prepare("SELECT cert_hash, cert_json FROM certificates WHERE batch_id=?").get(row.id);
    const r = await chain.relayDecide(row.id, approved, cert ? cert.cert_hash : "", snapshotHash(row), signature);
    if (cert) pinBytes(`CERT-${row.id}.json`, Buffer.from(cert.cert_json, "utf8"), "application/json")
      .then((cid) => cid && chain.saveCid(row.id, "certificate", cid));
    res.json(r);
  } catch (e) {
    res.status(400).json({ error: chain.friendlyError(e) });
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

app.get("/api/public/onchain/:id", (req, res) => {
  res.json({ batchKey: chain.batchKey(req.params.id), txs: chain.getTxs(req.params.id), ipfs: chain.getCids(req.params.id) });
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
app.listen(PORT, () => {
  console.log(`AyurChain running on http://localhost:${PORT}`);
  console.log(chain.chainEnabled
    ? `Blockchain mode: ON (chain ${chain.CHAIN_ID}, contract ${chain.CONTRACT_ADDRESS})`
    : "Blockchain mode: OFF (set CONTRACT_ADDRESS and RELAYER_PRIVATE_KEY in .env)");
  console.log(ipfsEnabled ? "IPFS pinning: ON" : "IPFS pinning: OFF (optional: set PINATA_JWT)");
});