import bcrypt from "bcryptjs";
import { db } from "./db.js";
import { createBatch, decideBatch } from "./batches.js";

export function seedIfEmpty() {
  if (db.prepare("SELECT COUNT(*) AS c FROM users").get().c > 0) return;
  const hash = bcrypt.hashSync("Demo@1234", 10);
  const ins = db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)");
  ins.run("Demo Farmer", "farmer@ayurchain.demo", hash, "farmer");
  ins.run("Demo Lab Officer", "lab@ayurchain.demo", hash, "laboratory");
  const farmer = db.prepare("SELECT id FROM users WHERE role='farmer'").get().id;
  const lab = db.prepare("SELECT id FROM users WHERE role='laboratory'").get().id;

  createBatch(farmer, {
    name: "Ashwagandha", botanical_name: "Withania somnifera",
    description: "Sun-dried Ashwagandha roots, hand-harvested and cleaned.",
    quantity: 120, location: "Neemuch, Madhya Pradesh", lat: 24.4716, lng: 74.8742,
    collected_on: "2026-11-10", sell_on: "2026-12-20",
  }, null, "AYR-ASH-DEMO-0001");
  decideBatch("AYR-ASH-DEMO-0001", lab, "approve",
    "Sample demo review: appearance and moisture within expected range (demo data).");

  createBatch(farmer, {
    name: "Tulsi", botanical_name: "Ocimum tenuiflorum",
    description: "Fresh Tulsi leaves, shade-dried.",
    quantity: 60, location: "Rishikesh, Uttarakhand", lat: 30.0869, lng: 78.2676,
    collected_on: "2026-11-15", sell_on: "2026-12-25",
  }, null, "AYR-TUL-DEMO-0001");

  createBatch(farmer, {
    name: "Neem", botanical_name: "Azadirachta indica",
    description: "Neem leaves, bulk lot.",
    quantity: 200, location: "Hyderabad, Telangana", lat: 17.385, lng: 78.4867,
    collected_on: "2026-11-18", sell_on: "2026-12-28",
  }, null, "AYR-NEE-DEMO-0001");
  decideBatch("AYR-NEE-DEMO-0001", lab, "reject",
    "Sample demo review: suspected mixing with other leaves (demo data).");

  console.log("Seeded demo users and 3 sample batches (certified, pending, rejected). Sample data only.");
}