"""Realistic EVM on-chain telemetry simulator for zero-config operation and attack drills."""

from __future__ import annotations

import hashlib
import random
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from app.monitor.decoder import MAX_UINT256, WEI_PER_ETH
from app.web3_client.abi_loader import encode_calldata, normalize_hex_address

DEFAULT_VAULT_ADDRESS = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e"
DEFAULT_TOKEN_ADDRESS = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984"

BENIGN_WALLETS = [
    "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
    "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
    "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
]

SUSPICIOUS_ACTORS = [
    "0xdeadBeef0000000000000000000000000000D4A1",
    "0xbad000000000000000000000000000000000F1a5",
    "0x666000000000000000000000000000000000C0dE",
    "0x999000000000000000000000000000000000B4D1",
]

NEW_IMPL_CANDIDATES = [
    "0x666000000000000000000000000000000000C0dE",
    "0x999000000000000000000000000000000000B4D1",
]

SCENARIO_WEIGHTS: list[tuple[str, float]] = [
    ("NORMAL_TRANSFER", 0.42),
    ("VAULT_WITHDRAWAL", 0.22),
    ("UNLIMITED_APPROVAL", 0.14),
    ("WHALE_DRAIN", 0.10),
    ("FLASH_LOAN_ANOMALY", 0.07),
    ("PROXY_UPGRADE", 0.05),
]


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class OnChainSimulator:
    """Generates varied, realistic EVM testnet events across security scenarios."""

    def __init__(
        self,
        *,
        start_block: int = 7210450,
        vault_address: str = DEFAULT_VAULT_ADDRESS,
        token_address: str = DEFAULT_TOKEN_ADDRESS,
    ) -> None:
        self._block_number = start_block
        self._seq = 0
        self._vault_address = normalize_hex_address(vault_address, fallback=DEFAULT_VAULT_ADDRESS)
        self._token_address = normalize_hex_address(token_address, fallback=DEFAULT_TOKEN_ADDRESS)
        self._rng = random.Random()

    def _next_block(self) -> int:
        self._block_number += self._rng.randint(1, 3)
        return self._block_number

    def _next_tx_hash(self, scenario: str, block_number: int) -> str:
        self._seq += 1
        seed = f"aegis-sim:{scenario}:{block_number}:{self._seq}:{time.time_ns()}:{self._rng.random()}"
        return "0x" + hashlib.sha256(seed.encode("utf-8")).hexdigest()

    def _pick_scenario(self) -> str:
        scenarios = [item[0] for item in SCENARIO_WEIGHTS]
        weights = [item[1] for item in SCENARIO_WEIGHTS]
        return self._rng.choices(scenarios, weights=weights, k=1)[0]

    def generate_event(
        self,
        scenario: str | None = None,
        value_eth: float | None = None,
        from_address: str | None = None,
        vault_address: str | None = None,
        chain_id: int = 11155111,
    ) -> dict[str, Any]:
        """Generate a raw simulated on-chain event dict ready for `AnomalyDetector.evaluate()`."""
        chosen = (scenario or self._pick_scenario()).strip().upper()
        if chosen == "WHALE_TRANSFER":
            chosen = "WHALE_DRAIN"

        block_number = self._next_block()
        tx_hash = self._next_tx_hash(chosen, block_number)
        vault = normalize_hex_address(vault_address, fallback=self._vault_address)
        token = self._token_address
        event_id = f"evt_{uuid.uuid4().hex[:12]}"

        if chosen == "WHALE_DRAIN":
            actor = normalize_hex_address(
                from_address, fallback=self._rng.choice(SUSPICIOUS_ACTORS)
            )
            amount = round(float(value_eth), 4) if value_eth is not None else round(self._rng.uniform(8.5, 24.0), 2)
            amount_wei = int(round(amount * WEI_PER_ETH))
            calldata = encode_calldata("withdraw(uint256)", ["uint256"], [amount_wei])
            drain_pct = round(min(98.0, max(55.0, (amount / 15.0) * 75.0)), 1)
            return {
                "id": event_id,
                "tx_hash": tx_hash,
                "block_number": block_number,
                "chain_id": chain_id,
                "event_type": "WHALE_TRANSFER",
                "from_address": actor,
                "to_address": vault,
                "value_eth": amount,
                "token_symbol": "ETH",
                "source": "simulator",
                "created_at": _utc_now_iso(),
                "raw_data": {
                    "scenario": "WHALE_DRAIN",
                    "method": "withdraw(uint256)",
                    "calldata": calldata,
                    "vault_withdrawal": True,
                    "vault_drain_pct": drain_pct,
                    "gas_used": 68_420,
                    "is_unverified_contract": False,
                },
            }

        if chosen == "UNLIMITED_APPROVAL":
            owner = normalize_hex_address(
                from_address, fallback=self._rng.choice(BENIGN_WALLETS)
            )
            spender = normalize_hex_address(self._rng.choice(SUSPICIOUS_ACTORS))
            calldata = encode_calldata(
                "approve(address,uint256)", ["address", "uint256"], [spender, MAX_UINT256]
            )
            amount = round(float(value_eth), 4) if value_eth is not None else 0.0
            return {
                "id": event_id,
                "tx_hash": tx_hash,
                "block_number": block_number,
                "chain_id": chain_id,
                "event_type": "UNLIMITED_APPROVAL",
                "from_address": owner,
                "to_address": token,
                "value_eth": amount,
                "token_symbol": "AGST",
                "source": "simulator",
                "created_at": _utc_now_iso(),
                "raw_data": {
                    "scenario": "UNLIMITED_APPROVAL",
                    "method": "approve(address,uint256)",
                    "calldata": calldata,
                    "token_address": token,
                    "spender": spender,
                    "allowance": str(MAX_UINT256),
                    "is_unlimited_approval": True,
                    "is_unverified_contract": True,
                    "gas_used": 46_210,
                },
            }

        if chosen == "FLASH_LOAN_ANOMALY":
            attacker = normalize_hex_address(
                from_address, fallback="0xbad000000000000000000000000000000000F1a5"
            )
            amount = round(float(value_eth), 4) if value_eth is not None else round(self._rng.uniform(35.0, 120.0), 2)
            hops = self._rng.randint(4, 7)
            oracle_dev_bps = self._rng.randint(240, 680)
            return {
                "id": event_id,
                "tx_hash": tx_hash,
                "block_number": block_number,
                "chain_id": chain_id,
                "event_type": "FLASH_LOAN_ANOMALY",
                "from_address": attacker,
                "to_address": vault,
                "value_eth": amount,
                "token_symbol": "ETH",
                "source": "simulator",
                "created_at": _utc_now_iso(),
                "raw_data": {
                    "scenario": "FLASH_LOAN_ANOMALY",
                    "flash_loan": True,
                    "single_block_hops": hops,
                    "oracle_deviation_bps": oracle_dev_bps,
                    "lending_pool": "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
                    "is_unverified_contract": True,
                    "gas_used": 412_900,
                },
            }

        if chosen == "PROXY_UPGRADE":
            initiator = normalize_hex_address(
                from_address, fallback=self._rng.choice(SUSPICIOUS_ACTORS)
            )
            new_impl = normalize_hex_address(self._rng.choice(NEW_IMPL_CANDIDATES))
            old_impl = "0x5FbDB2315678afecb367f032d93F642f64180aa3"
            calldata = encode_calldata("upgradeTo(address)", ["address"], [new_impl])
            amount = round(float(value_eth), 4) if value_eth is not None else 0.0
            return {
                "id": event_id,
                "tx_hash": tx_hash,
                "block_number": block_number,
                "chain_id": chain_id,
                "event_type": "PROXY_UPGRADE",
                "from_address": initiator,
                "to_address": vault,
                "value_eth": amount,
                "token_symbol": "ETH",
                "source": "simulator",
                "created_at": _utc_now_iso(),
                "raw_data": {
                    "scenario": "PROXY_UPGRADE",
                    "method": "upgradeTo(address)",
                    "calldata": calldata,
                    "proxy_upgrade": True,
                    "old_implementation": old_impl,
                    "new_implementation": new_impl,
                    "timelock_bypassed": True,
                    "is_unverified_contract": True,
                    "gas_used": 58_300,
                },
            }

        if chosen == "VAULT_WITHDRAWAL":
            caller = normalize_hex_address(
                from_address, fallback=self._rng.choice(BENIGN_WALLETS)
            )
            amount = round(float(value_eth), 4) if value_eth is not None else round(self._rng.uniform(1.1, 6.2), 2)
            amount_wei = int(round(amount * WEI_PER_ETH))
            calldata = encode_calldata("withdraw(uint256)", ["uint256"], [amount_wei])
            return {
                "id": event_id,
                "tx_hash": tx_hash,
                "block_number": block_number,
                "chain_id": chain_id,
                "event_type": "VAULT_WITHDRAWAL",
                "from_address": caller,
                "to_address": vault,
                "value_eth": amount,
                "token_symbol": "ETH",
                "source": "simulator",
                "created_at": _utc_now_iso(),
                "raw_data": {
                    "scenario": "VAULT_WITHDRAWAL",
                    "method": "withdraw(uint256)",
                    "calldata": calldata,
                    "vault_withdrawal": True,
                    "vault_drain_pct": round(min(90.0, (amount / 5.0) * 30.0), 1),
                    "gas_used": 63_120,
                },
            }

        # Default: NORMAL_TRANSFER
        sender = normalize_hex_address(
            from_address, fallback=self._rng.choice(BENIGN_WALLETS)
        )
        recipient_pool = [w for w in BENIGN_WALLETS if w.lower() != sender.lower()]
        recipient = normalize_hex_address(self._rng.choice(recipient_pool or [vault]))
        amount = round(float(value_eth), 4) if value_eth is not None else round(self._rng.uniform(0.08, 1.45), 3)
        amount_wei = int(round(amount * WEI_PER_ETH))
        calldata = encode_calldata("transfer(address,uint256)", ["address", "uint256"], [recipient, amount_wei])
        return {
            "id": event_id,
            "tx_hash": tx_hash,
            "block_number": block_number,
            "chain_id": chain_id,
            "event_type": "NORMAL_TRANSFER",
            "from_address": sender,
            "to_address": recipient,
            "value_eth": amount,
            "token_symbol": "ETH",
            "source": "simulator",
            "created_at": _utc_now_iso(),
            "raw_data": {
                "scenario": "NORMAL_TRANSFER",
                "method": "transfer(address,uint256)",
                "calldata": calldata,
                "gas_used": 21_000,
            },
        }
