import "dotenv/config";
import { ethers } from "ethers";
import { db } from "./db.js";
import { ABI } from "./abi.js";

db.exec(`
CREATE TABLE IF NOT EXISTS wallets (
  user_id INTEGER PRIMARY KEY, address TEXT NOT NULL, role TEXT NOT NULL,
  tx_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS chain_txs (
  batch_id TEXT NOT NULL, kind TEXT NOT NULL, tx_hash TEXT NOT NULL, block_number INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (batch_id, kind)
);
CREATE TABLE IF NOT EXISTS ipfs_cids (
  batch_id TEXT NOT NULL, kind TEXT NOT NULL, cid TEXT NOT NULL, PRIMARY KEY (batch_id, kind)
);
`);

export const CHAIN_ID = Number(process.env.CHAIN_ID || 11155111);
export const RPC_URL = process.env.CHAIN_RPC || "https://ethereum-sepolia-rpc.publicnode.com";
export const EXPLORER = (process.env.EXPLORER_URL || "https://sepolia.etherscan.io").replace(/\/$/, "");
export const CONTRACT_ADDRESS = process.env.CONTRACT_ADDRESS || "";
const RELAYER_KEY = process.env.RELAYER_PRIVATE_KEY || "";

export const chainEnabled =
  ethers.isAddress(CONTRACT_ADDRESS) && /^0x[0-9a-fA-F]{64}$/.test(RELAYER_KEY);

let contract = null;
if (chainEnabled) {
  const provider = new ethers.JsonRpcProvider(RPC_URL, CHAIN_ID, {
    staticNetwork: ethers.Network.from(CHAIN_ID),
  });
  contract = new ethers.Contract(CONTRACT_ADDRESS, ABI, new ethers.Wallet(RELAYER_KEY, provider));
}

/* One transaction at a time, so the relayer's nonce never clashes. */
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(() => fn());
  queue = run.catch(() => {});
  return run;
}

/* Simple per-user limit so nobody can drain the free relayer wallet. */
const hits = new Map();
export function canRelay(userId) {
  const now = Date.now();
  const list = (hits.get(userId) || []).filter((t) => now - t < 3600_000);
  if (list.length >= 30) { hits.set(userId, list); return false; }
  list.push(now);
  hits.set(userId, list);
  return true;
}

export const friendlyError = (e) =>
  String((e && (e.reason || e.shortMessage || e.message)) || e).slice(0, 220);

export const batchKey = (batchId) => ethers.id(batchId);

export function getWallet(userId) {
  const r = db.prepare("SELECT address FROM wallets WHERE user_id=?").get(userId);
  return { address: r ? r.address : null };
}

export function setWalletRole(userId, address, role, name) {
  return serial(async () => {
    if (!ethers.isAddress(address)) throw new Error("Invalid wallet address");
    const addr = ethers.getAddress(address);
    const want = role === "farmer" ? 1 : 2;
    const cur = Number(await contract.roles(addr));
    if (cur !== 0 && cur !== want) throw new Error("This wallet already has a different role");
    let txHash = null;
    if (cur !== want) {
      const tx = await contract.setRole(addr, want, name);
      await tx.wait();
      txHash = tx.hash;
    }
    db.prepare(
      `INSERT INTO wallets(user_id,address,role,tx_hash) VALUES(?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET address=excluded.address, role=excluded.role,
       tx_hash=COALESCE(excluded.tx_hash, wallets.tx_hash)`
    ).run(userId, addr, role, txHash);
    return { address: addr, tx_hash: txHash };
  });
}

function saveTx(batchId, kind, txHash, block) {
  db.prepare(
    "INSERT OR REPLACE INTO chain_txs(batch_id,kind,tx_hash,block_number) VALUES(?,?,?,?)"
  ).run(batchId, kind, txHash, block);
}

export function relayRegister(batchId, dataHashHex, signature) {
  return serial(async () => {
    const key = batchKey(batchId);
    const existing = await contract.getBatch(key);
    if (Number(existing.status) !== 0) throw new Error("This batch is already on-chain");
    const tx = await contract.registerBatchBySig(key, "0x" + dataHashHex, signature);
    const rc = await tx.wait();
    saveTx(batchId, "register", tx.hash, rc.blockNumber);
    return { tx_hash: tx.hash, block: rc.blockNumber };
  });
}

export function relayDecide(batchId, approved, certHashHex, snapshotHex, signature) {
  return serial(async () => {
    const key = batchKey(batchId);
    const existing = await contract.getBatch(key);
    const st = Number(existing.status);
    if (st === 0) throw new Error("The farmer's registration is not on-chain yet. Anchor the farmer's batch first.");
    if (st !== 1) throw new Error("This decision is already on-chain");
    const certHash = approved ? "0x" + certHashHex : ethers.ZeroHash;
    const tx = await contract.decideBatchBySig(key, approved, certHash, "0x" + snapshotHex, signature);
    const rc = await tx.wait();
    saveTx(batchId, "decide", tx.hash, rc.blockNumber);
    return { tx_hash: tx.hash, block: rc.blockNumber };
  });
}

export function getTxs(batchId) {
  const rows = db.prepare("SELECT kind, tx_hash FROM chain_txs WHERE batch_id=?").all(batchId);
  const out = { register: null, decide: null };
  for (const r of rows) out[r.kind] = r.tx_hash;
  return out;
}

export function saveCid(batchId, kind, cid) {
  db.prepare("INSERT OR REPLACE INTO ipfs_cids(batch_id,kind,cid) VALUES(?,?,?)").run(batchId, kind, cid);
}

export function getCids(batchId) {
  const rows = db.prepare("SELECT kind, cid FROM ipfs_cids WHERE batch_id=?").all(batchId);
  const out = { photo: null, certificate: null };
  for (const r of rows) out[r.kind] = r.cid;
  return out;
}