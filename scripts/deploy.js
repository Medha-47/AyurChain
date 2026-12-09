import "dotenv/config";
import fs from "fs";
import path from "path";
import solc from "solc";
import { ethers } from "ethers";

const RPC = process.env.CHAIN_RPC || "https://ethereum-sepolia-rpc.publicnode.com";
const EXPLORER = (process.env.EXPLORER_URL || "https://sepolia.etherscan.io").replace(/\/$/, "");
const key = process.env.RELAYER_PRIVATE_KEY;
if (!key) {
  console.error("Missing RELAYER_PRIVATE_KEY in .env. Run: node scripts/make-wallet.js");
  process.exit(1);
}

const file = path.resolve("contracts/AyurChainRegistry.sol");
if (!fs.existsSync(file)) {
  console.error("File not found:", file);
  console.error("Create the folder 'contracts' in the project root and put AyurChainRegistry.sol in it.");
  process.exit(1);
}
const src = fs.readFileSync(file, "utf8");
console.log("Contract file:", file, "(" + src.length + " characters)");
if (src.trim().length < 500 || !src.includes("contract AyurChainRegistry")) {
  console.error("\nThe contract file is empty or incomplete. Paste the full contract, save with Ctrl+S, and run again.");
  process.exit(1);
}

console.log("Compiling contract...");
const input = {
  language: "Solidity",
  sources: { "AyurChainRegistry.sol": { content: src } },
  settings: {
    evmVersion: "paris",
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
for (const e of out.errors || []) console.log(e.severity.toUpperCase() + ":", e.formattedMessage);
if ((out.errors || []).some((e) => e.severity === "error")) {
  console.error("\nCompilation failed. Fix the errors above (usually a copy-paste problem) and run again.");
  process.exit(1);
}
const compiled = out.contracts && out.contracts["AyurChainRegistry.sol"];
if (!compiled || !compiled.AyurChainRegistry) {
  console.error("\nThe compiler produced no contract. The file content is probably incomplete. Paste it again and save.");
  process.exit(1);
}
const c = compiled.AyurChainRegistry;
fs.mkdirSync("docs", { recursive: true });
fs.writeFileSync("docs/AyurChainRegistry.abi.json", JSON.stringify(c.abi, null, 2));
console.log("Compiled OK.");

const provider = new ethers.JsonRpcProvider(RPC);
const wallet = new ethers.Wallet(key, provider);
const net = await provider.getNetwork();
const bal = await provider.getBalance(wallet.address);
console.log("Chain ID :", net.chainId.toString());
console.log("Deployer :", wallet.address);
console.log("Balance  :", ethers.formatEther(bal), "ETH");
if (bal === 0n) {
  console.error("\nBalance is 0. Get free test ETH from a Sepolia faucet for the address above, then run again.");
  process.exit(1);
}

const factory = new ethers.ContractFactory(c.abi, "0x" + c.evm.bytecode.object, wallet);
const contract = await factory.deploy();
console.log("Deploy transaction:", contract.deploymentTransaction().hash, "(waiting...)");
await contract.waitForDeployment();
const address = await contract.getAddress();
console.log("\nCONTRACT DEPLOYED AT:", address);
console.log("Explorer:", EXPLORER + "/address/" + address);
console.log("\nAdd this line to your .env file:\nCONTRACT_ADDRESS=" + address);