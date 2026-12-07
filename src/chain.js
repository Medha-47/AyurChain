import crypto from "crypto";
import fs from "fs";
import path from "path";
import { db, DATA_DIR } from "./db.js";

const KEY_FILE = path.join(DATA_DIR, "node_key.pem");
let privateKey;
if (fs.existsSync(KEY_FILE)) {
  privateKey = crypto.createPrivateKey(fs.readFileSync(KEY_FILE));
} else {
  privateKey = crypto.generateKeyPairSync("ed25519").privateKey;
  fs.writeFileSync(KEY_FILE, privateKey.export({ type: "pkcs8", format: "pem" }));
}
const publicKey = crypto.createPublicKey(privateKey);

export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

/** Ed25519 signature (hex) over a hex string such as a SHA-256 hash. */
export const signHex = (hex) =>
  crypto.sign(null, Buffer.from(hex, "hex"), privateKey).toString("hex");

export const verifyHex = (hex, sigHex) => {
  try {
    return crypto.verify(null, Buffer.from(hex, "hex"), publicKey, Buffer.from(sigHex, "hex"));
  } catch {
    return false;
  }
};

const blockHash = (b) =>
  sha256(`${b.idx}|${b.ts}|${b.batch_id}|${b.event_type}|${b.data_hash}|${b.prev_hash}`);

/** Append one signed block and its event record, atomically. */
export const addEvent = db.transaction((batchId, type, payloadObj, actorId) => {
  const payload = JSON.stringify(payloadObj);
  const last = db.prepare("SELECT idx, block_hash FROM blocks ORDER BY idx DESC LIMIT 1").get();
  const b = {
    idx: last ? last.idx + 1 : 0,
    ts: Math.floor(Date.now() / 1000),
    batch_id: batchId,
    event_type: type,
    data_hash: sha256(payload),
    prev_hash: last ? last.block_hash : "0".repeat(64),
  };
  const block_hash = blockHash(b);
  const signature = signHex(block_hash);
  db.prepare(
    "INSERT INTO blocks(idx,ts,batch_id,event_type,data_hash,prev_hash,block_hash,signature) VALUES(?,?,?,?,?,?,?,?)"
  ).run(b.idx, b.ts, b.batch_id, b.event_type, b.data_hash, b.prev_hash, block_hash, signature);
  db.prepare(
    "INSERT INTO events(batch_id,type,payload,block_idx,actor_id) VALUES(?,?,?,?,?)"
  ).run(batchId, type, payload, b.idx, actorId);
  return { idx: b.idx, block_hash };
});

/** Indexes of blocks that fail hash, link or signature checks. */
export function findBadBlocks() {
  const bad = new Set();
  let expectedPrev = "0".repeat(64);
  for (const b of db.prepare("SELECT * FROM blocks ORDER BY idx").all()) {
    let ok = blockHash(b) === b.block_hash && b.prev_hash === expectedPrev;
    if (ok) ok = verifyHex(b.block_hash, b.signature);
    if (!ok) bad.add(b.idx);
    expectedPrev = b.block_hash;
  }
  return bad;
}