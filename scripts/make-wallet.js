import { ethers } from "ethers";

const w = ethers.Wallet.createRandom();
console.log("Address    :", w.address);
console.log("Private key:", w.privateKey);
console.log("\nPut this line in your .env file (TESTNET BURNER WALLET ONLY):");
console.log("RELAYER_PRIVATE_KEY=" + w.privateKey);