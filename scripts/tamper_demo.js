import Database from "better-sqlite3";

const mode = process.argv[2] || "batch";
const db = new Database("data/ayurchain.db");

if (mode === "event") {
  const e = db.prepare("SELECT id, batch_id, payload FROM events ORDER BY id LIMIT 1").get();
  const p = JSON.parse(e.payload);
  p.quantity = p.quantity + 1000;
  db.prepare("UPDATE events SET payload=? WHERE id=?").run(JSON.stringify(p), e.id);
  console.log("Tampered with ledger event for", e.batch_id, "- open its verify page.");
} else {
  const b = db.prepare("SELECT id, quantity FROM batches ORDER BY rowid LIMIT 1").get();
  db.prepare("UPDATE batches SET quantity=? WHERE id=?").run(b.quantity + 500, b.id);
  console.log("Tampered with batch record", b.id, "- quantity changed to", b.quantity + 500);
}