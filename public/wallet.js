/* Browser wallet + on-chain helpers. Needs app.js and the ethers script loaded first. */
let CHAIN_CFG = null;

async function chainConfig() {
  if (CHAIN_CFG) return CHAIN_CFG;
  try { CHAIN_CFG = await api("/api/config"); } catch { CHAIN_CFG = { enabled: false }; }
  window.CHAIN_CFG = CHAIN_CFG;
  return CHAIN_CFG;
}

const walletStoreKey = () => "ayur_wallet_" + ((currentUser() || {}).id || "anon");

function loadWallet() {
  const pk = localStorage.getItem(walletStoreKey());
  try { return pk ? new ethers.Wallet(pk) : null; } catch { return null; }
}

function getOrCreateWallet() {
  let w = loadWallet();
  if (!w) {
    w = ethers.Wallet.createRandom();
    localStorage.setItem(walletStoreKey(), w.privateKey);
  }
  return w;
}

async function ensureLinked(w) {
  const me = await api("/api/wallet/me");
  if (!me.address || me.address.toLowerCase() !== w.address.toLowerCase()) {
    await api("/api/wallet/link", { method: "POST", body: JSON.stringify({ address: w.address }) });
  }
}

/** Sign with this user's own wallet and let the server relay the transaction. Never throws. */
async function anchorBatch(id) {
  const cfg = await chainConfig();
  if (!cfg.enabled) return { skipped: true };
  try {
    const w = getOrCreateWallet();
    await ensureLinked(w);
    const prep = await api("/api/chain/prepare/" + encodeURIComponent(id));
    if (prep.kind === "register") {
      const signature = await w.signTypedData(
        cfg.domain,
        { Register: [{ name: "batchKey", type: "bytes32" }, { name: "dataHash", type: "bytes32" }] },
        { batchKey: prep.batchKey, dataHash: prep.dataHash }
      );
      const r = await api("/api/chain/register", { method: "POST", body: JSON.stringify({ batchId: id, signature }) });
      return { ok: true, tx_hash: r.tx_hash, explorer: cfg.explorer };
    }
    const signature = await w.signTypedData(
      cfg.domain,
      { Decide: [
        { name: "batchKey", type: "bytes32" }, { name: "approved", type: "bool" },
        { name: "certHash", type: "bytes32" }, { name: "snapshotHash", type: "bytes32" },
      ] },
      { batchKey: prep.batchKey, approved: prep.approved, certHash: prep.certHash, snapshotHash: prep.snapshotHash }
    );
    const r = await api("/api/chain/decide", { method: "POST", body: JSON.stringify({ batchId: id, signature }) });
    return { ok: true, tx_hash: r.tx_hash, explorer: cfg.explorer };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

function chainLine(r) {
  if (!r || r.skipped) return "";
  if (r.ok) return `<p class="ok">Anchored on the blockchain. <a href="${esc(r.explorer)}/tx/${esc(r.tx_hash)}" target="_blank" rel="noopener">View transaction</a></p>`;
  return `<p class="err">Could not anchor on-chain: ${esc(r.error)}. You can retry from the batch list.</p>`;
}

function chainBadge(b, kind) {
  if (/-DEMO-\d+$/.test(b.id)) return `<span class="badge b-wait">Sample batch (not anchored)</span>`;
  const tx = kind === "register" ? b.reg_tx : b.decide_tx;
  const cfg = window.CHAIN_CFG;
  if (tx && cfg && cfg.explorer)
    return `<span class="badge b-ok">On-chain</span> <a href="${esc(cfg.explorer)}/tx/${esc(tx)}" target="_blank" rel="noopener">View transaction</a>`;
  if (tx) return `<span class="badge b-ok">On-chain</span>`;
  if (cfg && cfg.enabled)
    return `<span class="badge b-wait">Not anchored</span> <button type="button" class="mini" onclick="retryAnchor('${esc(b.id)}',this)">Anchor on-chain</button>`;
  return "";
}

async function retryAnchor(id, btn) {
  btn.disabled = true;
  btn.textContent = "Anchoring...";
  const r = await anchorBatch(id);
  if (r.ok) location.reload();
  else {
    alert(r.error || "Could not anchor this batch");
    btn.disabled = false;
    btn.textContent = "Anchor on-chain";
  }
}

function backupWallet() {
  const pk = localStorage.getItem(walletStoreKey());
  if (pk) prompt("Your wallet private key. Keep it secret and store it safely. Anyone who has it can sign as you:", pk);
}

function restoreWallet() {
  const pk = prompt("Paste the private key of the wallet to use for this account:");
  if (!pk) return;
  try {
    const w = new ethers.Wallet(pk.trim());
    localStorage.setItem(walletStoreKey(), w.privateKey);
    location.reload();
  } catch { alert("That is not a valid private key."); }
}

async function initWallet(elId) {
  const el = document.getElementById(elId);
  if (!el) return;
  const cfg = await chainConfig();
  if (!cfg.enabled) {
    el.innerHTML = `<div class="card muted">Blockchain mode is off on this server (contract not configured). The signed ledger still works.</div>`;
    return;
  }
  const w = getOrCreateWallet();
  el.innerHTML = `<div class="card"><h3>Your wallet</h3>
    <p style="margin:0"><code>${esc(w.address)}</code> <button type="button" class="mini" onclick="copyCode('${esc(w.address)}',this)">Copy</button></p>
    <p class="muted" id="walletState">Checking the registry...</p>
    <p style="margin:0"><button type="button" class="mini" onclick="backupWallet()">Back up key</button>
    <button type="button" class="mini" onclick="restoreWallet()">Restore wallet</button>
    <a class="mini" href="${esc(cfg.explorer)}/address/${esc(cfg.contract)}" target="_blank" rel="noopener">View contract</a></p></div>`;
  try {
    const provider = new ethers.JsonRpcProvider(cfg.rpc, cfg.chainId, { staticNetwork: ethers.Network.from(cfg.chainId) });
    const c = new ethers.Contract(cfg.contract, cfg.abi, provider);
    const r = Number(await c.roles(w.address));
    const label = r === 1 ? "an approved farmer" : r === 2 ? "an approved laboratory" : null;
    $("walletState").innerHTML = label
      ? `<span class="ok">Registered on-chain as ${label}.</span>`
      : "Not registered yet. It is registered automatically the first time you anchor a batch.";
  } catch { $("walletState").textContent = "Could not read the registry right now."; }
}