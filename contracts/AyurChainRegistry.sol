// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title AyurChainRegistry
/// @notice Tamper-evident provenance records for Ayurvedic batches.
/// Farmers and laboratories sign EIP-712 messages with their own wallets; anyone may relay them.
/// The contract only accepts signers that the registry owner has approved.
contract AyurChainRegistry {
    enum Role { None, Farmer, Lab }
    enum Status { None, Registered, Certified, Rejected }

    struct Batch {
        address farmer;
        address lab;
        bytes32 dataHash;      // hash of the farmer's original record
        bytes32 certHash;      // hash of the lab certificate (zero if rejected)
        bytes32 snapshotHash;  // hash of the final record at decision time
        uint64 registeredAt;
        uint64 decidedAt;
        Status status;
    }

    address public owner;
    mapping(address => Role) public roles;
    mapping(address => string) public displayName;
    mapping(bytes32 => Batch) private batches;

    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 private constant REGISTER_TYPEHASH =
        keccak256("Register(bytes32 batchKey,bytes32 dataHash)");
    bytes32 private constant DECIDE_TYPEHASH =
        keccak256("Decide(bytes32 batchKey,bool approved,bytes32 certHash,bytes32 snapshotHash)");

    event RoleSet(address indexed account, Role role, string name);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event BatchRegistered(bytes32 indexed batchKey, address indexed farmer, bytes32 dataHash);
    event BatchDecided(
        bytes32 indexed batchKey, address indexed lab, bool approved, bytes32 certHash, bytes32 snapshotHash
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("AyurChain")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
        emit OwnershipTransferred(address(0), msg.sender);
    }

    // ---------- registry (governance) ----------

    /// @notice Approve (or revoke with Role.None) a farmer or laboratory wallet.
    function setRole(address account, Role role, string calldata name) external onlyOwner {
        roles[account] = role;
        displayName[account] = name;
        emit RoleSet(account, role, name);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "zero address");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    // ---------- batch events ----------

    function registerBatchBySig(bytes32 batchKey, bytes32 dataHash, bytes calldata sig) external {
        address signer = _recover(keccak256(abi.encode(REGISTER_TYPEHASH, batchKey, dataHash)), sig);
        require(roles[signer] == Role.Farmer, "signer is not an approved farmer");
        Batch storage b = batches[batchKey];
        require(b.status == Status.None, "batch already registered");
        b.farmer = signer;
        b.dataHash = dataHash;
        b.registeredAt = uint64(block.timestamp);
        b.status = Status.Registered;
        emit BatchRegistered(batchKey, signer, dataHash);
    }

    function decideBatchBySig(
        bytes32 batchKey,
        bool approved,
        bytes32 certHash,
        bytes32 snapshotHash,
        bytes calldata sig
    ) external {
        address signer = _recover(_decideHash(batchKey, approved, certHash, snapshotHash), sig);
        require(roles[signer] == Role.Lab, "signer is not an approved laboratory");
        Batch storage b = batches[batchKey];
        require(b.status == Status.Registered, "batch is not awaiting a decision");
        require(!approved || certHash != bytes32(0), "certificate hash required");
        b.lab = signer;
        b.certHash = certHash;
        b.snapshotHash = snapshotHash;
        b.decidedAt = uint64(block.timestamp);
        b.status = approved ? Status.Certified : Status.Rejected;
        emit BatchDecided(batchKey, signer, approved, certHash, snapshotHash);
    }

    function getBatch(bytes32 batchKey) external view returns (Batch memory) {
        return batches[batchKey];
    }

    // ---------- internals ----------

    function _decideHash(bytes32 batchKey, bool approved, bytes32 certHash, bytes32 snapshotHash)
        private
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(DECIDE_TYPEHASH, batchKey, approved, certHash, snapshotHash));
    }

    function _recover(bytes32 structHash, bytes calldata sig) private view returns (address) {
        require(sig.length == 65, "bad signature length");
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        require(uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0, "bad s value");
        if (v < 27) v += 27;
        require(v == 27 || v == 28, "bad v value");
        address signer = ecrecover(digest, v, r, s);
        require(signer != address(0), "invalid signature");
        return signer;
    }
}