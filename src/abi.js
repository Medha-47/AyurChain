// Human-readable ABI shared by the server and (through /api/config) the browser.
export const ABI = [
  "function owner() view returns (address)",
  "function roles(address) view returns (uint8)",
  "function displayName(address) view returns (string)",
  "function setRole(address account, uint8 role, string name)",
  "function getBatch(bytes32 batchKey) view returns (tuple(address farmer, address lab, bytes32 dataHash, bytes32 certHash, bytes32 snapshotHash, uint64 registeredAt, uint64 decidedAt, uint8 status))",
  "function registerBatchBySig(bytes32 batchKey, bytes32 dataHash, bytes sig)",
  "function decideBatchBySig(bytes32 batchKey, bool approved, bytes32 certHash, bytes32 snapshotHash, bytes sig)",
  "event BatchRegistered(bytes32 indexed batchKey, address indexed farmer, bytes32 dataHash)",
  "event BatchDecided(bytes32 indexed batchKey, address indexed lab, bool approved, bytes32 certHash, bytes32 snapshotHash)",
];