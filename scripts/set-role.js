import "dotenv/config";
import { ethers } from "ethers";
import { ABI } from "../src/abi.js";

const [address, role, ...nameParts] = process.argv.slice(2);
const ROLES = { none: 0, farmer: 1, lab: 2 };
if (!ethers.isAddress(address || "") || !(role in ROLES)) {
  console.log("Usage: node scripts/set-role.js <wallet address> <farmer|lab|none> <display name>");
  process.exit(1);
}
const provider = new ethers.JsonRpcProvider(process.env.CHAIN_RPC || "https://ethereum-sepolia-rpc.publicnode.com");
const wallet = new ethers.Wallet(process.env.RELAYER_PRIVATE_KEY, provider);
const c = new ethers.Contract(process.env.CONTRACT_ADDRESS, ABI, wallet);
const tx = await c.setRole(address, ROLES[role], nameParts.join(" "));
console.log("Sent:", tx.hash);
await tx.wait();
console.log("Done:", address, "is now", role);