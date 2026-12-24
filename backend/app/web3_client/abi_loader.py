"""ABI loader, pure-Python Keccak-256 fallback, and EVM calldata encoding helpers.

Loads compiled ABIs from `contracts/abi/AegisGuardianVault.json` and
`contracts/abi/MockRiskToken.json` across common project/container paths,
falling back to complete inline ABI definitions matching the Solidity sources
so backend services never crash when paths vary.
"""

from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Pure-Python Keccak-256 (Ethereum / non-NIST padding 0x01)
# Used seamlessly when `web3` / `eth_utils` are not installed.
# ---------------------------------------------------------------------------

_KECCAK_RC = (
    0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000,
    0x000000000000808B, 0x0000000080000001, 0x8000000080008081, 0x8000000000008009,
    0x000000000000008A, 0x0000000000000088, 0x0000000080008009, 0x000000008000000A,
    0x000000008000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003,
    0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
    0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008,
)

_KECCAK_ROT = (
    (0, 36, 3, 41, 18),
    (1, 44, 10, 45, 2),
    (62, 6, 43, 15, 61),
    (28, 55, 25, 21, 56),
    (27, 20, 39, 8, 14),
)

_MASK64 = (1 << 64) - 1


def _rotl64(val: int, shift: int) -> int:
    return ((val << shift) | (val >> (64 - shift))) & _MASK64


def _keccak_f1600(state: list[int]) -> None:
    for rc in _KECCAK_RC:
        # Theta
        c = [state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20] for x in range(5)]
        d = [c[(x - 1) % 5] ^ _rotl64(c[(x + 1) % 5], 1) for x in range(5)]
        for x in range(5):
            dx = d[x]
            for y in range(0, 25, 5):
                state[x + y] ^= dx

        # Rho and Pi
        b = [0] * 25
        for x in range(5):
            for y in range(5):
                b[y + ((2 * x + 3 * y) % 5) * 5] = _rotl64(state[x + 5 * y], _KECCAK_ROT[x][y])

        # Chi
        for y in range(0, 25, 5):
            t0, t1, t2, t3, t4 = b[y], b[y + 1], b[y + 2], b[y + 3], b[y + 4]
            state[y] = t0 ^ ((~t1) & t2)
            state[y + 1] = t1 ^ ((~t2) & t3)
            state[y + 2] = t2 ^ ((~t3) & t4)
            state[y + 3] = t3 ^ ((~t4) & t0)
            state[y + 4] = t4 ^ ((~t0) & t1)

        # Iota
        state[0] ^= rc


def _pure_keccak256(data: bytes) -> bytes:
    rate = 136  # (1600 - 2*256) // 8
    state = [0] * 25
    padded = bytearray(data)
    padded.append(0x01)
    while len(padded) % rate != 0:
        padded.append(0x00)
    padded[-1] |= 0x80

    for offset in range(0, len(padded), rate):
        block = padded[offset : offset + rate]
        for i in range(rate // 8):
            lane = int.from_bytes(block[i * 8 : (i + 1) * 8], "little")
            state[i] ^= lane
        _keccak_f1600(state)

    out = bytearray()
    for i in range(4):
        out.extend(state[i].to_bytes(8, "little"))
    return bytes(out)


def keccak256(data: bytes) -> bytes:
    """Return 32-byte Ethereum Keccak-256 digest."""
    try:
        from web3 import Web3  # type: ignore[import-not-found]

        return bytes(Web3.keccak(data))
    except Exception:
        return _pure_keccak256(data)


def keccak256_hex(text: str) -> str:
    """Return 0x-prefixed 32-byte Ethereum Keccak-256 hash of a UTF-8 string."""
    return "0x" + keccak256(text.encode("utf-8")).hex()


def function_selector(signature: str) -> str:
    """Return 0x-prefixed 4-byte EVM function selector for a canonical signature."""
    return "0x" + keccak256(signature.encode("utf-8"))[:4].hex()


def normalize_hex_address(address: str | None, fallback: str = "0x0000000000000000000000000000000000000000") -> str:
    """Normalize an EVM address to 42-char 0x-prefixed hex (preserving EIP-55 checksum if possible)."""
    raw = (address or "").strip()
    if raw.startswith(("0x", "0X")):
        hex_body = raw[2:]
    else:
        hex_body = raw
    if len(hex_body) != 40 or any(ch not in "0123456789abcdefABCDEF" for ch in hex_body):
        return fallback
    lower = hex_body.lower()
    # Apply EIP-55 checksum using Keccak-256
    digest = keccak256(lower.encode("ascii")).hex()
    chars = [
        ch.upper() if ch in "abcdef" and int(digest[i], 16) >= 8 else ch
        for i, ch in enumerate(lower)
    ]
    return "0x" + "".join(chars)


def encode_abi_uint256(value: int) -> str:
    """Encode an unsigned 256-bit integer as 64 lowercase hex chars."""
    clamped = max(0, min((1 << 256) - 1, int(value)))
    return f"{clamped:064x}"


def encode_abi_address(address: str) -> str:
    """Encode an EVM address as a 32-byte left-padded ABI word (64 lowercase hex chars)."""
    clean = normalize_hex_address(address)[2:].lower()
    return clean.rjust(64, "0")


def encode_abi_string(text: str) -> str:
    """Encode a dynamic UTF-8 string tail (length word + right-padded 32-byte chunks)."""
    raw = text.encode("utf-8")
    length_word = encode_abi_uint256(len(raw))
    if not raw:
        return length_word
    padded_len = ((len(raw) + 31) // 32) * 32
    padded = raw.ljust(padded_len, b"\x00")
    return length_word + padded.hex()


def encode_calldata(signature: str, arg_types: list[str] | None = None, arg_values: list[Any] | None = None) -> str:
    """Build real 0x-prefixed EVM calldata (4-byte selector + ABI-encoded arguments).

    Supports `address`, `uint256`, `bool`, and dynamic `string` parameters.
    """
    selector = function_selector(signature)
    types = arg_types or []
    values = arg_values or []
    if not types:
        return selector

    head_parts: list[str | None] = []
    tail_parts: list[str] = []
    head_bytes = 32 * len(types)
    current_tail_offset = head_bytes

    for typ, val in zip(types, values):
        if typ == "address":
            head_parts.append(encode_abi_address(str(val)))
        elif typ == "uint256":
            head_parts.append(encode_abi_uint256(int(val)))
        elif typ == "bool":
            head_parts.append(encode_abi_uint256(1 if bool(val) else 0))
        elif typ == "string":
            encoded_str = encode_abi_string(str(val))
            head_parts.append(encode_abi_uint256(current_tail_offset))
            tail_parts.append(encoded_str)
            current_tail_offset += len(encoded_str) // 2
        else:
            raise ValueError(f"Unsupported ABI type in encode_calldata: {typ}")

    encoded_head = "".join(part or "" for part in head_parts)
    encoded_tail = "".join(tail_parts)
    return selector + encoded_head + encoded_tail


# ---------------------------------------------------------------------------
# Complete Inline Fallback ABIs (100% aligned with contracts/src/*.sol)
# ---------------------------------------------------------------------------

VAULT_FALLBACK_ABI: list[dict[str, Any]] = [
    {
        "type": "constructor",
        "inputs": [
            {"name": "initialGuardian", "type": "address", "internalType": "address"},
            {"name": "initialDailyLimit", "type": "uint256", "internalType": "uint256"},
        ],
        "stateMutability": "nonpayable",
    },
    {"type": "receive", "stateMutability": "payable"},
    {
        "type": "function",
        "name": "owner",
        "inputs": [],
        "outputs": [{"name": "", "type": "address", "internalType": "address"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "guardian",
        "inputs": [],
        "outputs": [{"name": "", "type": "address", "internalType": "address"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "paused",
        "inputs": [],
        "outputs": [{"name": "", "type": "bool", "internalType": "bool"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "dailyWithdrawLimit",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "withdrawnToday",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "lastResetTimestamp",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "balances",
        "inputs": [{"name": "", "type": "address", "internalType": "address"}],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "deposit",
        "inputs": [],
        "outputs": [],
        "stateMutability": "payable",
    },
    {
        "type": "function",
        "name": "withdraw",
        "inputs": [{"name": "amount", "type": "uint256", "internalType": "uint256"}],
        "outputs": [],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "setGuardian",
        "inputs": [{"name": "newGuardian", "type": "address", "internalType": "address"}],
        "outputs": [],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "setDailyWithdrawLimit",
        "inputs": [{"name": "newLimit", "type": "uint256", "internalType": "uint256"}],
        "outputs": [],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "pauseByGuardian",
        "inputs": [{"name": "reason", "type": "string", "internalType": "string"}],
        "outputs": [],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "unpause",
        "inputs": [],
        "outputs": [],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "emergencyRescue",
        "inputs": [{"name": "recipient", "type": "address", "internalType": "address payable"}],
        "outputs": [],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "flagSuspiciousActivity",
        "inputs": [
            {"name": "actor", "type": "address", "internalType": "address"},
            {"name": "category", "type": "string", "internalType": "string"},
            {"name": "severityScore", "type": "uint256", "internalType": "uint256"},
        ],
        "outputs": [],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "getVaultBalance",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "getRemainingDailyLimit",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "event",
        "name": "Deposited",
        "inputs": [
            {"name": "sender", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "amount", "type": "uint256", "indexed": False, "internalType": "uint256"},
            {"name": "newBalance", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "Withdrawn",
        "inputs": [
            {"name": "recipient", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "amount", "type": "uint256", "indexed": False, "internalType": "uint256"},
            {"name": "remainingBalance", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "GuardianUpdated",
        "inputs": [
            {"name": "previousGuardian", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "newGuardian", "type": "address", "indexed": True, "internalType": "address"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "DailyWithdrawLimitUpdated",
        "inputs": [
            {"name": "previousLimit", "type": "uint256", "indexed": False, "internalType": "uint256"},
            {"name": "newLimit", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "GuardianPaused",
        "inputs": [
            {"name": "caller", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "reason", "type": "string", "indexed": False, "internalType": "string"},
            {"name": "timestamp", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "VaultUnpaused",
        "inputs": [
            {"name": "caller", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "timestamp", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "EmergencyRescued",
        "inputs": [
            {"name": "caller", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "recipient", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "amount", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "SuspiciousActivityFlagged",
        "inputs": [
            {"name": "reporter", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "actor", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "category", "type": "string", "indexed": False, "internalType": "string"},
            {"name": "severityScore", "type": "uint256", "indexed": False, "internalType": "uint256"},
            {"name": "timestamp", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {"type": "error", "name": "Unauthorized", "inputs": []},
    {"type": "error", "name": "ZeroAddress", "inputs": []},
    {"type": "error", "name": "ZeroAmount", "inputs": []},
    {"type": "error", "name": "VaultIsPaused", "inputs": []},
    {"type": "error", "name": "VaultNotPaused", "inputs": []},
    {
        "type": "error",
        "name": "InsufficientBalance",
        "inputs": [
            {"name": "requested", "type": "uint256", "internalType": "uint256"},
            {"name": "available", "type": "uint256", "internalType": "uint256"},
        ],
    },
    {
        "type": "error",
        "name": "DailyLimitExceeded",
        "inputs": [
            {"name": "requested", "type": "uint256", "internalType": "uint256"},
            {"name": "remaining", "type": "uint256", "internalType": "uint256"},
        ],
    },
    {"type": "error", "name": "ReentrancyDetected", "inputs": []},
    {"type": "error", "name": "TransferFailed", "inputs": []},
    {
        "type": "error",
        "name": "InvalidSeverityScore",
        "inputs": [{"name": "score", "type": "uint256", "internalType": "uint256"}],
    },
]

TOKEN_FALLBACK_ABI: list[dict[str, Any]] = [
    {
        "type": "constructor",
        "inputs": [{"name": "initialSupply", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "name",
        "inputs": [],
        "outputs": [{"name": "", "type": "string", "internalType": "string"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "symbol",
        "inputs": [],
        "outputs": [{"name": "", "type": "string", "internalType": "string"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "decimals",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint8", "internalType": "uint8"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "MAX_FAUCET_AMOUNT",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "totalSupply",
        "inputs": [],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "balanceOf",
        "inputs": [{"name": "", "type": "address", "internalType": "address"}],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "allowance",
        "inputs": [
            {"name": "", "type": "address", "internalType": "address"},
            {"name": "", "type": "address", "internalType": "address"},
        ],
        "outputs": [{"name": "", "type": "uint256", "internalType": "uint256"}],
        "stateMutability": "view",
    },
    {
        "type": "function",
        "name": "faucet",
        "inputs": [{"name": "amount", "type": "uint256", "internalType": "uint256"}],
        "outputs": [{"name": "", "type": "bool", "internalType": "bool"}],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "approve",
        "inputs": [
            {"name": "spender", "type": "address", "internalType": "address"},
            {"name": "value", "type": "uint256", "internalType": "uint256"},
        ],
        "outputs": [{"name": "", "type": "bool", "internalType": "bool"}],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "revokeApproval",
        "inputs": [{"name": "spender", "type": "address", "internalType": "address"}],
        "outputs": [{"name": "", "type": "bool", "internalType": "bool"}],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "transfer",
        "inputs": [
            {"name": "to", "type": "address", "internalType": "address"},
            {"name": "value", "type": "uint256", "internalType": "uint256"},
        ],
        "outputs": [{"name": "", "type": "bool", "internalType": "bool"}],
        "stateMutability": "nonpayable",
    },
    {
        "type": "function",
        "name": "transferFrom",
        "inputs": [
            {"name": "from", "type": "address", "internalType": "address"},
            {"name": "to", "type": "address", "internalType": "address"},
            {"name": "value", "type": "uint256", "internalType": "uint256"},
        ],
        "outputs": [{"name": "", "type": "bool", "internalType": "bool"}],
        "stateMutability": "nonpayable",
    },
    {
        "type": "event",
        "name": "Transfer",
        "inputs": [
            {"name": "from", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "to", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "value", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
    {
        "type": "event",
        "name": "Approval",
        "inputs": [
            {"name": "owner", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "spender", "type": "address", "indexed": True, "internalType": "address"},
            {"name": "value", "type": "uint256", "indexed": False, "internalType": "uint256"},
        ],
        "anonymous": False,
    },
]

_FALLBACK_MAP: dict[str, list[dict[str, Any]]] = {
    "AegisGuardianVault": VAULT_FALLBACK_ABI,
    "MockRiskToken": TOKEN_FALLBACK_ABI,
}


def _candidate_abi_paths(contract_name: str) -> list[Path]:
    filename = contract_name if contract_name.endswith(".json") else f"{contract_name}.json"
    here = Path(__file__).resolve()
    candidates: list[Path] = []
    for parent_idx in (3, 2, 4):
        if len(here.parents) > parent_idx:
            candidates.append(here.parents[parent_idx] / "contracts" / "abi" / filename)
    cwd = Path.cwd()
    candidates.extend(
        [
            cwd / "contracts" / "abi" / filename,
            cwd.parent / "contracts" / "abi" / filename,
            Path("/app/contracts/abi") / filename,
        ]
    )
    # Deduplicate preserving order
    seen: set[Path] = set()
    unique: list[Path] = []
    for path in candidates:
        if path not in seen:
            seen.add(path)
            unique.append(path)
    return unique


@lru_cache(maxsize=8)
def load_abi(contract_name: str) -> list[dict[str, Any]]:
    """Load ABI JSON for `contract_name` from disk, falling back to inline definitions."""
    clean_name = contract_name[:-5] if contract_name.endswith(".json") else contract_name
    for path in _candidate_abi_paths(clean_name):
        if path.is_file():
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(raw, list) and raw:
                    return raw
                if isinstance(raw, dict) and isinstance(raw.get("abi"), list) and raw["abi"]:
                    return raw["abi"]
            except Exception as exc:
                logger.warning("Failed to parse ABI file %s (%s); trying fallback", path, exc)

    fallback = _FALLBACK_MAP.get(clean_name)
    if fallback is not None:
        return list(fallback)
    raise FileNotFoundError(f"ABI not found for contract '{contract_name}' and no inline fallback exists")


def load_vault_abi() -> list[dict[str, Any]]:
    """Return the AegisGuardianVault ABI."""
    return load_abi("AegisGuardianVault")


def load_token_abi() -> list[dict[str, Any]]:
    """Return the MockRiskToken ABI."""
    return load_abi("MockRiskToken")
