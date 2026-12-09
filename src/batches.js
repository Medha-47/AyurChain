import { db, audit } from "./db.js";
import { addEvent, sha256, signHex, verifyHex, findBadBlocks } from "./chain.js";

export const LAB_NAME = "Demo Lab";

const SNAP_FIELDS = [
  "name", "botanical_name", "description", "quantity", "unit", "location",
  "lat", "lng", "collected_on", "sell_on", "image_hash", "status",
];
const EDITABLE = [
  "name", "botanical_name", "description", "quantity", "location",
  "lat", "lng", "collected_on", "sell_on",
];

/** Fingerprint of the batch record; stored on the ledger after every event. */
export const snapshotHash = (b) => sha256(JSON.stringify(SNAP_FIELDS.map((f) => b[f] ?? null)));

const get = (id) => db.prepare("SELECT * FROM batches WHERE id=?").get(id);

export const createBatch = db.transaction((ownerId, b, img, forcedId) => {
  const letters = String(b.name).replace(/[^a-z]/gi, "").slice(0, 3).toUpperCase() || "XXX";
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const id = forcedId || `AYR-${letters}-${stamp}-${Math.floor(1000 + Math.random() * 9000)}`;
  db.prepare(
    `INSERT INTO batches(id,name,botanical_name,description,quantity,unit,location,lat,lng,
       collected_on,sell_on,owner_id,status,image,image_hash,image_verdict,image_reason,image_metrics)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id, b.name, b.botanical_name ?? null, b.description ?? null, b.quantity, "kg",
    b.location ?? null, b.lat ?? null, b.lng ?? null, b.collected_on ?? null, b.sell_on ?? null,
    ownerId, "submitted",
    img ? img.jpeg : null,
    img ? img.hash : null,
    img ? img.verdict : "Not provided",
    img ? img.reason : "No photo (sample seed data)",
    img ? JSON.stringify(img.metrics) : null
  );
  const row = get(id);
  addEvent(id, "COLLECTED", {
    batch_id: id, farmer_id: ownerId,
    name: row.name, botanical_name: row.botanical_name, description: row.description,
    quantity: row.quantity, unit: row.unit, location: row.location, lat: row.lat, lng: row.lng,
    collected_on: row.collected_on, sell_on: row.sell_on,
    image_hash: row.image_hash, image_verdict: row.image_verdict, image_reason: row.image_reason,
    snapshot_hash: snapshotHash(row),
  }, ownerId);
  audit(ownerId, "batch_created", id);
  return id;
});

export const editBatch = db.transaction((id, userId, fields) => {
  const row = get(id);
  if (!row) throw new Error("Batch not found");
  if (row.status !== "submitted")
    throw new Error("This batch already has a final decision and can no longer be edited");
  if (!fields.name) throw new Error("Plant name is required");
  if (!(fields.quantity > 0)) throw new Error("Quantity must be a positive number");

  const changes = {};
  for (const f of EDITABLE) {
    const nv = fields[f] ?? null;
    const ov = row[f] ?? null;
    if (nv !== ov) changes[f] = { from: ov, to: nv };
  }
  const keys = Object.keys(changes);
  if (!keys.length) return { changed: 0 };

  db.prepare(
    `UPDATE batches SET ${keys.map((k) => `${k}=?`).join(", ")}, updated_at=datetime('now') WHERE id=?`
  ).run(...keys.map((k) => changes[k].to), id);

  addEvent(id, "EDITED_BY_LAB", {
    changes, edited_by: userId, lab: LAB_NAME, snapshot_hash: snapshotHash(get(id)),
  }, userId);
  audit(userId, "batch_edited", id);
  return { changed: keys.length };
});

export const decideBatch = db.transaction((id, userId, decision, remark) => {
  const row = get(id);
  if (!row) throw new Error("Batch not found");
  if (row.status !== "submitted") throw new Error("This batch already has a final decision");
  const approve = decision === "approve";
  const officer = (db.prepare("SELECT name FROM users WHERE id=?").get(userId) || {}).name || "Lab officer";

  db.prepare("UPDATE batches SET status=?, lab_remark=?, updated_at=datetime('now') WHERE id=?")
    .run(approve ? "certified" : "rejected", remark, id);
  const after = get(id);
  const snap = snapshotHash(after);

  if (approve) {
    const cert = {
      certificate_id: `CERT-${id}`,
      batch_id: id,
      product: after.name,
      botanical_name: after.botanical_name,
      quantity: after.quantity,
      unit: after.unit,
      origin: after.location,
      harvest_date: after.collected_on,
      result: "PASS",
      remark,
      lab_name: LAB_NAME,
      approved_by: officer,
      signed_by: officer,
      issued_at: new Date().toISOString(),
      record_snapshot_hash: snap,
      notice: "DEMO certificate for prototype purposes. Not issued by an accredited laboratory.",
    };
    const cert_json = JSON.stringify(cert);
    const cert_hash = sha256(cert_json);
    const signature = signHex(cert_hash);
    db.prepare("INSERT INTO certificates(batch_id,cert_json,cert_hash,signature,issued_at) VALUES(?,?,?,?,?)")
      .run(id, cert_json, cert_hash, signature, cert.issued_at);
    addEvent(id, "LAB_APPROVED", {
      lab_name: LAB_NAME, officer, remark, certificate_id: cert.certificate_id,
      certificate_hash: cert_hash, snapshot_hash: snap,
    }, userId);
  } else {
    addEvent(id, "LAB_REJECTED", { lab_name: LAB_NAME, officer, remark, snapshot_hash: snap }, userId);
  }
  audit(userId, approve ? "batch_approved" : "batch_rejected", id);
  return { status: after.status };
});

/** Everything the public QR page needs, with integrity checks computed fresh. */
export function publicView(id) {
  const row = get(id);
  if (!row) return null;
  const bad = findBadBlocks();

  const events = db.prepare("SELECT * FROM events WHERE batch_id=? ORDER BY id").all(id).map((e) => {
    const blk = db.prepare("SELECT * FROM blocks WHERE idx=?").get(e.block_idx);
    let data = {};
    try { data = JSON.parse(e.payload); } catch {}
    const verified = !!blk && blk.batch_id === e.batch_id && blk.event_type === e.type &&
      blk.data_hash === sha256(e.payload) && !bad.has(blk.idx);
    return {
      type: e.type, created_at: e.created_at, block_idx: e.block_idx,
      block_hash: blk ? blk.block_hash : null, verified, data,
    };
  });

  const last = events[events.length - 1];
  const ledger_ok = events.length > 0 && events.every((x) => x.verified);
  const record_ok = !!last && last.data.snapshot_hash === snapshotHash(row);
  const image_ok = row.image_hash
    ? !!row.image && sha256(row.image) === row.image_hash
    : !row.image;

  const cert = db.prepare("SELECT * FROM certificates WHERE batch_id=?").get(id);
  let certificate = null;
  if (cert) {
    let body = {};
    try { body = JSON.parse(cert.cert_json); } catch {}
    const evt = events.find((e) => e.type === "LAB_APPROVED");
    certificate = {
      ...body,
      cert_hash: cert.cert_hash,
      signature: cert.signature,
      signature_valid: sha256(cert.cert_json) === cert.cert_hash && verifyHex(cert.cert_hash, cert.signature),
      on_ledger: !!evt && evt.data.certificate_hash === cert.cert_hash,
    };
  }
  const certificate_ok = row.status === "certified"
    ? !!certificate && certificate.signature_valid && certificate.on_ledger
    : !certificate;

  const { image, owner_id, ...pub } = row;
  pub.has_image = !!image;
  const farmer = db.prepare("SELECT name FROM users WHERE id=?").get(owner_id);

  return {
    batch: pub,
    farmer_name: farmer ? farmer.name : "Unknown",
    lab: { name: LAB_NAME },
    events,
    certificate,
    integrity: {
      ledger_ok, record_ok, image_ok, certificate_ok,
      all_ok: ledger_ok && record_ok && image_ok && certificate_ok,
    },
  };
}