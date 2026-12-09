import bcrypt from "bcryptjs";
import { db } from "./db.js";
import { createBatch, decideBatch } from "./batches.js";

export function seedIfEmpty() {
  if (db.prepare("SELECT COUNT(*) AS c FROM users").get().c > 0) return;

  const users = [
    ["Ritesh", "ritesh_farmer", "ritesh123", "farmer"],
    ["Likith", "likith_farmer", "likith123", "farmer"],
    ["Medha", "medha_lab", "medha123", "laboratory"],
    ["Manvika", "manvika_lab", "manvi123", "laboratory"],
  ];
  const ins = db.prepare("INSERT INTO users(name,username,password_hash,role) VALUES(?,?,?,?)");
  for (const [name, username, pw, role] of users) ins.run(name, username, bcrypt.hashSync(pw, 10), role);

  const idOf = (u) => db.prepare("SELECT id FROM users WHERE username=?").get(u).id;
  const ritesh = idOf("ritesh_farmer"), likith = idOf("likith_farmer");
  const medha = idOf("medha_lab"), manvika = idOf("manvika_lab");

  createBatch(ritesh, {
    name: "Ashwagandha", botanical_name: "Withania somnifera",
    description: "Sun-dried Ashwagandha roots, hand-harvested and cleaned.",
    quantity: 120, location: "Neemuch, Madhya Pradesh", lat: 24.4716, lng: 74.8742,
    collected_on: "2026-11-10", sell_on: "2026-12-20",
  }, null, "AYR-ASH-DEMO-0001");
  decideBatch("AYR-ASH-DEMO-0001", medha, "approve",
    "Sample demo review: appearance and moisture within expected range (demo data).");

  createBatch(ritesh, {
    name: "Tulsi", botanical_name: "Ocimum tenuiflorum",
    description: "Fresh Tulsi leaves, shade-dried.",
    quantity: 60, location: "Rishikesh, Uttarakhand", lat: 30.0869, lng: 78.2676,
    collected_on: "2026-11-15", sell_on: "2026-12-25",
  }, null, "AYR-TUL-DEMO-0001");

  createBatch(likith, {
    name: "Neem", botanical_name: "Azadirachta indica",
    description: "Neem leaves, bulk lot.",
    quantity: 200, location: "Hyderabad, Telangana", lat: 17.385, lng: 78.4867,
    collected_on: "2026-11-18", sell_on: "2026-12-28",
  }, null, "AYR-NEE-DEMO-0001");
  decideBatch("AYR-NEE-DEMO-0001", manvika, "reject",
    "Sample demo review: suspected mixing with other leaves (demo data).");

  createBatch(likith, {
    name: "Turmeric", botanical_name: "Curcuma longa",
    description: "Dried turmeric rhizomes, sorted by size.",
    quantity: 90, location: "Nizamabad, Telangana", lat: 18.6725, lng: 78.0941,
    collected_on: "2026-11-20", sell_on: "2026-12-30",
  }, null, "AYR-TUR-DEMO-0001");

  console.log("Seeded 4 demo users and 4 sample batches (certified, pending, rejected, pending). Sample data only.");
}