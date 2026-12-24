"""Resilient async EVM testnet client with stateful simulator fallback.

Uses `web3.AsyncWeb3` and `eth_account` dynamically when installed AND
`WEB3_RPC_URL` is configured. Whenever RPC or private keys are absent (or
an RPC endpoint is unreachable), cleanly operates in a deterministic,
stateful Testnet Simulator mode with authentic ABI-encoded calldata.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import time
from dataclasses import dataclass
from typing import Any

from app.web3_client.abi_loader import (
    encode_calldata,
    keccak256,
    load_token_abi,
    load_vault_abi,
    normalize_hex_address,
)

logger = logging.getLogger(__name__)

WEI_PER_ETH = 10**18
GWEI_PER_ETH = 10**9

DEFAULT_GUARDIAN_ADDRESS = "0xAE615a9F4c7B2D18E5C0391b8f4D2C7a0E91F001"
DEFAULT_VAULT_ADDRESS = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e"
DEFAULT_TOKEN_ADDRESS = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984"
DEFAULT_EXPLORER_URL = "https://sepolia.etherscan.io"

SUPPORTED_ACTIONS = {
    "PAUSE_VAULT",
    "UNPAUSE_VAULT",
    "DEPOSIT",
    "WITHDRAW",
    "REVOKE_APPROVAL",
    "EMERGENCY_RESCUE",
}

# Known high-risk / demo addresses for deterministic simulator profiling
KNOWN_RISKY_ADDRESSES = {
    "0xdeadbeef0000000000000000000000000000d4a1",
    "0xbad000000000000000000000000000000000f1a5",
    "0x666000000000000000000000000000000000c0de",
    "0x999000000000000000000000000000000000b4d1",
    "0x000000000000000000000000000000000000dead",
}


@dataclass(frozen=True)
class _RuntimeConfig:
    monitor_mode: str
    poll_interval_seconds: int
    chain_id: int
    chain_name: str
    web3_rpc_url: str
    guardian_private_key: str
    vault_contract_address: str
    token_contract_address: str
    block_explorer_url: str


def _load_runtime_config() -> _RuntimeConfig:
    """Read configuration from `app.config.settings` with env var fallbacks."""
    try:
        from app.config import settings as cfg

        return _RuntimeConfig(
            monitor_mode=str(getattr(cfg, "MONITOR_MODE", os.getenv("MONITOR_MODE", "simulator"))),
            poll_interval_seconds=int(
                getattr(cfg, "POLL_INTERVAL_SECONDS", int(os.getenv("POLL_INTERVAL_SECONDS", "6")))
            ),
            chain_id=int(getattr(cfg, "CHAIN_ID", int(os.getenv("CHAIN_ID", "11155111")))),
            chain_name=str(getattr(cfg, "CHAIN_NAME", os.getenv("CHAIN_NAME", "Ethereum Sepolia"))),
            web3_rpc_url=str(getattr(cfg, "WEB3_RPC_URL", os.getenv("WEB3_RPC_URL", ""))).strip(),
            guardian_private_key=str(
                getattr(cfg, "GUARDIAN_PRIVATE_KEY", os.getenv("GUARDIAN_PRIVATE_KEY", ""))
            ).strip(),
            vault_contract_address=normalize_hex_address(
                str(
                    getattr(
                        cfg,
                        "VAULT_CONTRACT_ADDRESS",
                        os.getenv("VAULT_CONTRACT_ADDRESS", DEFAULT_VAULT_ADDRESS),
                    )
                ),
                fallback=DEFAULT_VAULT_ADDRESS,
            ),
            token_contract_address=normalize_hex_address(
                str(
                    getattr(
                        cfg,
                        "TOKEN_CONTRACT_ADDRESS",
                        os.getenv("TOKEN_CONTRACT_ADDRESS", DEFAULT_TOKEN_ADDRESS),
                    )
                ),
                fallback=DEFAULT_TOKEN_ADDRESS,
            ),
            block_explorer_url=str(
                getattr(
                    cfg,
                    "BLOCK_EXPLORER_URL",
                    os.getenv("BLOCK_EXPLORER_URL", DEFAULT_EXPLORER_URL),
                )
            ).rstrip("/"),
        )
    except Exception:
        return _RuntimeConfig(
            monitor_mode=os.getenv("MONITOR_MODE", "simulator"),
            poll_interval_seconds=int(os.getenv("POLL_INTERVAL_SECONDS", "6")),
            chain_id=int(os.getenv("CHAIN_ID", "11155111")),
            chain_name=os.getenv("CHAIN_NAME", "Ethereum Sepolia"),
            web3_rpc_url=os.getenv("WEB3_RPC_URL", "").strip(),
            guardian_private_key=os.getenv("GUARDIAN_PRIVATE_KEY", "").strip(),
            vault_contract_address=normalize_hex_address(
                os.getenv("VAULT_CONTRACT_ADDRESS", DEFAULT_VAULT_ADDRESS),
                fallback=DEFAULT_VAULT_ADDRESS,
            ),
            token_contract_address=normalize_hex_address(
                os.getenv("TOKEN_CONTRACT_ADDRESS", DEFAULT_TOKEN_ADDRESS),
                fallback=DEFAULT_TOKEN_ADDRESS,
            ),
            block_explorer_url=os.getenv("BLOCK_EXPLORER_URL", DEFAULT_EXPLORER_URL).rstrip("/"),
        )


def _derive_guardian_address(private_key: str) -> tuple[str, Any | None]:
    """Derive guardian checksum address from private key if valid and `eth_account` is installed."""
    if not private_key:
        return DEFAULT_GUARDIAN_ADDRESS, None
    key_hex = private_key if private_key.startswith("0x") else f"0x{private_key}"
    try:
        from eth_account import Account  # type: ignore[import-not-found]

        acct = Account.from_key(key_hex)
        return normalize_hex_address(acct.address, fallback=DEFAULT_GUARDIAN_ADDRESS), acct
    except Exception as exc:
        logger.warning("Could not initialize guardian signer from GUARDIAN_PRIVATE_KEY: %s", exc)
        # Still derive a deterministic non-secret address when eth_account isn't installed
        digest = keccak256(key_hex.encode("utf-8"))[-20:].hex()
        return normalize_hex_address("0x" + digest, fallback=DEFAULT_GUARDIAN_ADDRESS), None


class Web3TestnetClient:
    """Async Web3 client supporting live Sepolia/Base Sepolia RPC and stateful simulation."""

    def __init__(self) -> None:
        self._cfg = _load_runtime_config()
        self._lock = asyncio.Lock()

        # Load ABIs (with inline fallback)
        self.vault_abi = load_vault_abi()
        self.token_abi = load_token_abi()

        # Signer & live AsyncWeb3 handle (initialized lazily)
        self._guardian_address, self._account = _derive_guardian_address(
            self._cfg.guardian_private_key
        )
        self._w3: Any | None = None
        self._web3_available: bool = False
        self._init_web3()

        # Stateful simulator backing store
        self._sim_latest_block: int = 7210450
        self._sim_last_block_ts: float = time.monotonic()
        self._sim_vault_balance_eth: float = 4.85
        self._sim_vault_paused: bool = False
        self._sim_guardian_balance_eth: float = 1.42
        self._sim_gas_price_gwei: float = 1.85
        self._sim_nonce: int = 42
        self._sim_revoked_spenders: set[str] = set()
        self._sim_tx_history: list[dict[str, Any]] = []

    def _init_web3(self) -> None:
        if not self._cfg.web3_rpc_url:
            self._w3 = None
            self._web3_available = False
            return
        try:
            from web3 import AsyncHTTPProvider, AsyncWeb3  # type: ignore[import-not-found]

            self._w3 = AsyncWeb3(
                AsyncHTTPProvider(
                    self._cfg.web3_rpc_url,
                    request_kwargs={"timeout": 8},
                )
            )
            self._web3_available = True
        except ImportError:
            logger.info("`web3` package not installed; running Web3TestnetClient in simulator mode")
            self._w3 = None
            self._web3_available = False
        except Exception as exc:
            logger.warning("Failed to initialize AsyncWeb3 provider (%s); falling back to simulator", exc)
            self._w3 = None
            self._web3_available = False

    @property
    def chain_id(self) -> int:
        return self._cfg.chain_id

    @property
    def chain_name(self) -> str:
        return self._cfg.chain_name

    @property
    def vault_address(self) -> str:
        return self._cfg.vault_contract_address

    @property
    def token_address(self) -> str:
        return self._cfg.token_contract_address

    @property
    def guardian_address(self) -> str:
        return self._guardian_address

    @property
    def block_explorer_url(self) -> str:
        return self._cfg.block_explorer_url

    @property
    def rpc_configured(self) -> bool:
        return bool(self._cfg.web3_rpc_url and self._w3 is not None)

    def _advance_sim_block(self, min_increment: int = 0) -> int:
        now = time.monotonic()
        elapsed = now - self._sim_last_block_ts
        natural_blocks = int(elapsed // 12)  # ~12s Sepolia slot time
        delta = max(min_increment, natural_blocks)
        if delta > 0:
            self._sim_latest_block += delta
            self._sim_last_block_ts = now
        return self._sim_latest_block

    def _current_sim_gas_gwei(self) -> float:
        # Subtle deterministic oscillation around 1.85 gwei
        offset = ((self._sim_latest_block % 7) - 3) * 0.04
        return round(max(0.5, self._sim_gas_price_gwei + offset), 2)

    def _make_sim_tx_hash(self, action: str, calldata: str) -> str:
        payload = (
            f"{self._cfg.chain_id}:{self._sim_latest_block}:{self._sim_nonce}:"
            f"{action}:{calldata}:{time.time_ns()}"
        ).encode("utf-8")
        return "0x" + hashlib.sha256(payload).hexdigest()

    async def _is_rpc_connected(self) -> bool:
        if not self._w3 or not self._web3_available:
            return False
        try:
            return bool(await asyncio.wait_for(self._w3.is_connected(), timeout=4.0))
        except Exception:
            return False

    def _build_action_tx_spec(
        self,
        action: str,
        amount_eth: float = 0.0,
        reason: str = "",
        target_address: str | None = None,
    ) -> tuple[str, str, int, int, str]:
        """Construct (to_address, calldata, value_wei, base_gas, human_description) for an action."""
        act = action.strip().upper()
        safe_amount = max(0.0, float(amount_eth or 0.0))
        amount_wei = int(round(safe_amount * WEI_PER_ETH))
        resolved_target = normalize_hex_address(
            target_address,
            fallback=self._guardian_address,
        )

        if act == "PAUSE_VAULT":
            pause_reason = (reason or "AegisAgent emergency threat pause").strip()[:160]
            calldata = encode_calldata("pauseByGuardian(string)", ["string"], [pause_reason])
            return (
                self.vault_address,
                calldata,
                0,
                52_400,
                f"AegisGuardianVault.pauseByGuardian('{pause_reason}')",
            )

        if act == "UNPAUSE_VAULT":
            calldata = encode_calldata("unpause()")
            return (
                self.vault_address,
                calldata,
                0,
                34_200,
                "AegisGuardianVault.unpause()",
            )

        if act == "DEPOSIT":
            calldata = encode_calldata("deposit()")
            return (
                self.vault_address,
                calldata,
                amount_wei,
                48_500,
                f"AegisGuardianVault.deposit() with {safe_amount:.4f} ETH",
            )

        if act == "WITHDRAW":
            calldata = encode_calldata("withdraw(uint256)", ["uint256"], [amount_wei])
            return (
                self.vault_address,
                calldata,
                0,
                64_800,
                f"AegisGuardianVault.withdraw({safe_amount:.4f} ETH)",
            )

        if act == "REVOKE_APPROVAL":
            spender = normalize_hex_address(
                target_address,
                fallback="0xdeadBeef0000000000000000000000000000D4A1",
            )
            # Standard ERC-20 approve(spender, 0) works on MockRiskToken and any ERC-20
            calldata = encode_calldata("approve(address,uint256)", ["address", "uint256"], [spender, 0])
            return (
                self.token_address,
                calldata,
                0,
                46_100,
                f"MockRiskToken.approve({spender}, 0) [revoke unlimited allowance]",
            )

        if act == "EMERGENCY_RESCUE":
            calldata = encode_calldata("emergencyRescue(address)", ["address"], [resolved_target])
            return (
                self.vault_address,
                calldata,
                0,
                71_200,
                f"AegisGuardianVault.emergencyRescue({resolved_target})",
            )

        raise ValueError(f"Unsupported testnet action: {action}")

    async def get_status(self) -> dict[str, Any]:
        """Return TestnetStatus matching API_CONTRACT.md Section 2."""
        rpc_connected = await self._is_rpc_connected()
        if rpc_connected and self._w3 is not None:
            try:
                latest_block = int(await self._w3.eth.block_number)
                gas_price_wei = int(await self._w3.eth.gas_price)
                gas_price_gwei = round(gas_price_wei / GWEI_PER_ETH, 3)
                guardian_bal_wei = int(await self._w3.eth.get_balance(self._guardian_address))
                vault_bal_wei = int(await self._w3.eth.get_balance(self.vault_address))

                vault_paused = self._sim_vault_paused
                try:
                    vault_contract = self._w3.eth.contract(
                        address=self.vault_address,
                        abi=self.vault_abi,
                    )
                    vault_paused = bool(await vault_contract.functions.paused().call())
                except Exception:
                    # Vault address may not be deployed yet on target chain
                    pass

                execution_mode = "ONCHAIN" if self._account is not None else "SIMULATED"
                self._sim_latest_block = latest_block
                self._sim_vault_paused = vault_paused
                self._sim_vault_balance_eth = round(vault_bal_wei / WEI_PER_ETH, 6)
                self._sim_guardian_balance_eth = round(guardian_bal_wei / WEI_PER_ETH, 6)

                return {
                    "chain_id": self._cfg.chain_id,
                    "chain_name": self._cfg.chain_name,
                    "rpc_connected": True,
                    "execution_mode": execution_mode,
                    "latest_block": latest_block,
                    "gas_price_gwei": gas_price_gwei,
                    "guardian_address": self._guardian_address,
                    "guardian_balance_eth": round(guardian_bal_wei / WEI_PER_ETH, 4),
                    "vault_address": self.vault_address,
                    "vault_balance_eth": round(vault_bal_wei / WEI_PER_ETH, 4),
                    "vault_paused": vault_paused,
                    "token_address": self.token_address,
                    "block_explorer_url": self.block_explorer_url,
                }
            except Exception as exc:
                logger.warning("RPC get_status failed (%s); falling back to simulated status", exc)

        async with self._lock:
            latest_block = self._advance_sim_block()
            return {
                "chain_id": self._cfg.chain_id,
                "chain_name": self._cfg.chain_name,
                "rpc_connected": False,
                "execution_mode": "SIMULATED",
                "latest_block": latest_block,
                "gas_price_gwei": self._current_sim_gas_gwei(),
                "guardian_address": self._guardian_address,
                "guardian_balance_eth": round(self._sim_guardian_balance_eth, 4),
                "vault_address": self.vault_address,
                "vault_balance_eth": round(self._sim_vault_balance_eth, 4),
                "vault_paused": self._sim_vault_paused,
                "token_address": self.token_address,
                "block_explorer_url": self.block_explorer_url,
            }

    async def inspect_address(self, address: str) -> dict[str, Any]:
        """Inspect an EVM address via live RPC or deterministic simulator profiling.

        Returns `{address, balance_eth, is_contract, tx_count, code_size, risk_hints}`.
        """
        norm = normalize_hex_address(address, fallback=self.vault_address)
        lower = norm.lower()

        rpc_connected = await self._is_rpc_connected()
        if rpc_connected and self._w3 is not None:
            try:
                bal_wei, code_bytes, tx_count = await asyncio.gather(
                    self._w3.eth.get_balance(norm),
                    self._w3.eth.get_code(norm),
                    self._w3.eth.get_transaction_count(norm),
                )
                balance_eth = round(int(bal_wei) / WEI_PER_ETH, 6)
                code_size = len(code_bytes)
                is_contract = code_size > 0
                risk_hints = self._derive_risk_hints(
                    norm=norm,
                    balance_eth=balance_eth,
                    is_contract=is_contract,
                    tx_count=int(tx_count),
                    code_size=code_size,
                )
                return {
                    "address": norm,
                    "balance_eth": balance_eth,
                    "is_contract": is_contract,
                    "tx_count": int(tx_count),
                    "code_size": code_size,
                    "risk_hints": risk_hints,
                }
            except Exception as exc:
                logger.warning("RPC inspect_address failed for %s (%s); using simulated intel", norm, exc)

        # Deterministic simulator profile
        if lower == self.vault_address.lower():
            return {
                "address": norm,
                "balance_eth": round(self._sim_vault_balance_eth, 4),
                "is_contract": True,
                "tx_count": 128 + self._sim_nonce,
                "code_size": 4820,
                "risk_hints": [
                    "Protected AegisGuardianVault contract",
                    "Vault status: PAUSED" if self._sim_vault_paused else "Vault status: ACTIVE",
                ],
            }

        if lower == self.token_address.lower():
            return {
                "address": norm,
                "balance_eth": 0.0,
                "is_contract": True,
                "tx_count": 312,
                "code_size": 3190,
                "risk_hints": ["Monitored ERC-20 MockRiskToken (AGST) contract"],
            }

        if lower == self._guardian_address.lower():
            return {
                "address": norm,
                "balance_eth": round(self._sim_guardian_balance_eth, 4),
                "is_contract": False,
                "tx_count": self._sim_nonce,
                "code_size": 0,
                "risk_hints": ["Authorized AegisAgent guardian relayer EOA"],
            }

        digest = hashlib.sha256(lower.encode("utf-8")).digest()
        is_known_risky = lower in KNOWN_RISKY_ADDRESSES or lower.startswith(("0xdead", "0xbad0", "0x666"))
        if is_known_risky:
            is_contract = (digest[0] % 3) != 0
            code_size = 45 if (is_contract and digest[1] % 2 == 0) else (1640 if is_contract else 0)
            tx_count = 1 + (digest[2] % 4)
            balance_eth = round(0.05 + (digest[3] / 255.0) * 1.8, 4)
        else:
            is_contract = (digest[0] % 4) == 0
            code_size = (800 + (digest[1] * 24)) if is_contract else 0
            tx_count = 3 + (digest[2] % 180)
            balance_eth = round((int.from_bytes(digest[3:5], "big") % 2400) / 100.0, 4)

        risk_hints = self._derive_risk_hints(
            norm=norm,
            balance_eth=balance_eth,
            is_contract=is_contract,
            tx_count=tx_count,
            code_size=code_size,
            known_risky=is_known_risky,
        )
        return {
            "address": norm,
            "balance_eth": balance_eth,
            "is_contract": is_contract,
            "tx_count": tx_count,
            "code_size": code_size,
            "risk_hints": risk_hints,
        }

    def _derive_risk_hints(
        self,
        *,
        norm: str,
        balance_eth: float,
        is_contract: bool,
        tx_count: int,
        code_size: int,
        known_risky: bool = False,
    ) -> list[str]:
        lower = norm.lower()
        hints: list[str] = []
        if lower == self.vault_address.lower():
            hints.append("Protected AegisGuardianVault contract")
        elif lower == self.token_address.lower():
            hints.append("Monitored MockRiskToken ERC-20 contract")
        elif lower == self._guardian_address.lower():
            hints.append("Authorized AegisAgent guardian relayer EOA")

        if known_risky or lower in KNOWN_RISKY_ADDRESSES:
            hints.append("Matched high-risk drainer / exploit watchlist pattern")
        if is_contract and 0 < code_size <= 100:
            hints.append("Minimal proxy / EIP-1167 clone bytecode detected")
        elif is_contract and code_size > 0 and lower not in (
            self.vault_address.lower(),
            self.token_address.lower(),
        ):
            hints.append("Unverified external smart contract")
        if not is_contract and tx_count <= 3:
            hints.append("Freshly funded EOA with very low transaction history")
        if balance_eth >= 15.0:
            hints.append(f"High-liquidity whale balance ({balance_eth:.2f} ETH)")
        if not hints:
            hints.append("No historical adverse labels on testnet")
        return hints

    async def simulate_action(
        self,
        action: str,
        amount_eth: float = 0.0,
        reason: str = "",
        target_address: str | None = None,
    ) -> dict[str, Any]:
        """Dry-run a protective or vault testnet action via `eth_call` + `estimate_gas` or simulator."""
        act = action.strip().upper()
        if act not in SUPPORTED_ACTIONS:
            return {
                "ok": False,
                "estimated_gas": 0,
                "gas_cost_eth": 0.0,
                "calldata": "0x",
                "summary": f"Unsupported action '{action}'",
                "warnings": [f"Action must be one of: {', '.join(sorted(SUPPORTED_ACTIONS))}"],
            }

        to_address, calldata, value_wei, base_gas, desc = self._build_action_tx_spec(
            act, amount_eth=amount_eth, reason=reason, target_address=target_address
        )
        warnings: list[str] = []

        # Attempt live RPC dry-run when connected
        rpc_connected = await self._is_rpc_connected()
        if rpc_connected and self._w3 is not None:
            tx_params: dict[str, Any] = {
                "from": self._guardian_address,
                "to": to_address,
                "data": calldata,
                "value": value_wei,
            }
            try:
                await self._w3.eth.call(tx_params)
                estimated_gas = int(await self._w3.eth.estimate_gas(tx_params))
                gas_price_wei = int(await self._w3.eth.gas_price)
                gas_cost_eth = round((estimated_gas * gas_price_wei) / WEI_PER_ETH, 8)
                return {
                    "ok": True,
                    "estimated_gas": estimated_gas,
                    "gas_cost_eth": gas_cost_eth,
                    "calldata": calldata,
                    "summary": (
                        f"Live RPC eth_call succeeded for {desc} "
                        f"(est. {estimated_gas:,} gas, ~{gas_cost_eth:.6f} ETH)"
                    ),
                    "warnings": warnings,
                }
            except Exception as exc:
                revert_msg = str(exc)
                logger.warning("Live RPC simulation for %s reverted/failed: %s", act, revert_msg)
                gas_price_gwei = self._current_sim_gas_gwei()
                gas_cost_eth = round((base_gas * gas_price_gwei * GWEI_PER_ETH) / WEI_PER_ETH, 8)
                return {
                    "ok": False,
                    "estimated_gas": base_gas,
                    "gas_cost_eth": gas_cost_eth,
                    "calldata": calldata,
                    "summary": f"Live RPC eth_call reverted for {desc}: {revert_msg[:180]}",
                    "warnings": [f"RPC revert: {revert_msg[:180]}"],
                }

        # Stateful simulator dry-run
        async with self._lock:
            ok = True
            safe_amount = max(0.0, float(amount_eth or 0.0))

            if act == "PAUSE_VAULT":
                if self._sim_vault_paused:
                    warnings.append(
                        "Vault is already paused; simulator allows idempotent confirmation "
                        "(on-chain contract enforces whenNotPaused)."
                    )
            elif act == "UNPAUSE_VAULT":
                if not self._sim_vault_paused:
                    warnings.append(
                        "Vault is already active; simulator allows idempotent unpause check."
                    )
            elif act == "DEPOSIT":
                if self._sim_vault_paused:
                    ok = False
                    warnings.append("VaultIsPaused(): deposits are blocked while vault is paused.")
                if safe_amount <= 0:
                    ok = False
                    warnings.append("ZeroAmount(): deposit amount must be greater than 0 ETH.")
            elif act == "WITHDRAW":
                if self._sim_vault_paused:
                    ok = False
                    warnings.append("VaultIsPaused(): withdrawals are blocked while vault is paused.")
                if safe_amount <= 0:
                    ok = False
                    warnings.append("ZeroAmount(): withdrawal amount must be greater than 0 ETH.")
                elif safe_amount > self._sim_vault_balance_eth:
                    ok = False
                    warnings.append(
                        f"InsufficientBalance(): requested {safe_amount:.4f} ETH exceeds "
                        f"vault liquidity ({self._sim_vault_balance_eth:.4f} ETH)."
                    )
            elif act == "REVOKE_APPROVAL":
                spender = normalize_hex_address(
                    target_address,
                    fallback="0xdeadBeef0000000000000000000000000000D4A1",
                )
                if spender.lower() in self._sim_revoked_spenders:
                    warnings.append(f"Allowance for {spender[:12]}... was already revoked in this session.")
            elif act == "EMERGENCY_RESCUE":
                if not self._sim_vault_paused:
                    warnings.append(
                        "Vault is not paused yet; execution will atomically pause before sweeping funds."
                    )
                if self._sim_vault_balance_eth <= 0:
                    warnings.append("Vault ETH balance is currently 0.0000 ETH.")

            # Dynamic gas estimate incorporating calldata payload size
            calldata_bytes = max(0, (len(calldata) - 2) // 2)
            estimated_gas = base_gas + calldata_bytes * 16
            gas_price_gwei = self._current_sim_gas_gwei()
            gas_cost_eth = round((estimated_gas * gas_price_gwei * GWEI_PER_ETH) / WEI_PER_ETH, 8)

            summary = (
                f"Simulated {desc} -> {'PASS' if ok else 'REVERT'} "
                f"(est. {estimated_gas:,} gas @ {gas_price_gwei:.2f} gwei, ~{gas_cost_eth:.6f} ETH)"
            )
            return {
                "ok": ok,
                "estimated_gas": estimated_gas,
                "gas_cost_eth": gas_cost_eth,
                "calldata": calldata,
                "summary": summary,
                "warnings": warnings,
            }

    async def execute_action(
        self,
        action: str,
        amount_eth: float = 0.0,
        reason: str = "",
        target_address: str | None = None,
    ) -> dict[str, Any]:
        """Execute a protective or vault action on live testnet or stateful simulator."""
        act = action.strip().upper()
        if act not in SUPPORTED_ACTIONS:
            return {
                "ok": False,
                "tx_hash": "0x" + "0" * 64,
                "mode": "SIMULATED",
                "explorer_url": self.block_explorer_url,
                "block_number": self._sim_latest_block,
                "gas_used": 0,
                "vault_paused": self._sim_vault_paused,
                "vault_balance_eth": round(self._sim_vault_balance_eth, 4),
                "summary": f"Unsupported action '{action}'",
            }

        to_address, calldata, value_wei, base_gas, desc = self._build_action_tx_spec(
            act, amount_eth=amount_eth, reason=reason, target_address=target_address
        )

        # Live ONCHAIN path when RPC + guardian private key signer are both available
        rpc_connected = await self._is_rpc_connected()
        if rpc_connected and self._w3 is not None and self._account is not None:
            try:
                nonce = await self._w3.eth.get_transaction_count(self._guardian_address, "pending")
                gas_price_wei = int(await self._w3.eth.gas_price)
                tx_draft: dict[str, Any] = {
                    "chainId": self._cfg.chain_id,
                    "from": self._guardian_address,
                    "to": to_address,
                    "nonce": nonce,
                    "data": calldata,
                    "value": value_wei,
                }
                try:
                    est = int(await self._w3.eth.estimate_gas(tx_draft))
                    tx_draft["gas"] = int(est * 1.2)
                except Exception:
                    tx_draft["gas"] = int(base_gas * 1.5)

                # Prefer EIP-1559 fees; fall back to legacy gasPrice
                try:
                    latest = await self._w3.eth.get_block("latest")
                    base_fee = int(latest.get("baseFeePerGas", gas_price_wei))
                    priority_fee = max(int(1.5 * GWEI_PER_ETH), int(gas_price_wei * 0.1))
                    tx_draft["maxPriorityFeePerGas"] = priority_fee
                    tx_draft["maxFeePerGas"] = base_fee * 2 + priority_fee
                except Exception:
                    tx_draft["gasPrice"] = int(gas_price_wei * 1.15)

                signed = self._account.sign_transaction(tx_draft)
                raw_tx = getattr(signed, "raw_transaction", None) or getattr(signed, "rawTransaction")
                tx_hash_bytes = await self._w3.eth.send_raw_transaction(raw_tx)
                tx_hash = tx_hash_bytes.hex()
                if not tx_hash.startswith("0x"):
                    tx_hash = "0x" + tx_hash

                receipt = await self._w3.eth.wait_for_transaction_receipt(tx_hash, timeout=90)
                status_ok = int(receipt.get("status", 0)) == 1
                block_number = int(receipt.get("blockNumber", self._sim_latest_block))
                gas_used = int(receipt.get("gasUsed", base_gas))

                # Refresh post-tx vault state
                status = await self.get_status()
                return {
                    "ok": status_ok,
                    "tx_hash": tx_hash,
                    "mode": "ONCHAIN",
                    "explorer_url": f"{self.block_explorer_url}/tx/{tx_hash}",
                    "block_number": block_number,
                    "gas_used": gas_used,
                    "vault_paused": bool(status["vault_paused"]),
                    "vault_balance_eth": float(status["vault_balance_eth"]),
                    "summary": (
                        f"Confirmed on-chain {desc} in block #{block_number} (gas used: {gas_used:,})"
                        if status_ok
                        else f"On-chain transaction reverted for {desc} in block #{block_number}"
                    ),
                }
            except Exception as exc:
                logger.warning("On-chain execution failed for %s (%s); returning failure receipt", act, exc)
                return {
                    "ok": False,
                    "tx_hash": "0x" + "0" * 64,
                    "mode": "ONCHAIN",
                    "explorer_url": self.block_explorer_url,
                    "block_number": self._sim_latest_block,
                    "gas_used": 0,
                    "vault_paused": self._sim_vault_paused,
                    "vault_balance_eth": round(self._sim_vault_balance_eth, 4),
                    "summary": f"On-chain execution error for {desc}: {str(exc)[:180]}",
                }

        # Stateful SIMULATED execution path
        async with self._lock:
            safe_amount = max(0.0, float(amount_eth or 0.0))
            ok = True
            detail_msg = ""

            if act == "PAUSE_VAULT":
                self._sim_vault_paused = True
                detail_msg = "Vault paused by AegisAgent guardian; deposits & withdrawals halted."
            elif act == "UNPAUSE_VAULT":
                self._sim_vault_paused = False
                detail_msg = "Vault resumed by guardian; normal deposits & withdrawals restored."
            elif act == "DEPOSIT":
                if self._sim_vault_paused:
                    ok = False
                    detail_msg = "Reverted (VaultIsPaused): cannot deposit while vault is paused."
                elif safe_amount <= 0:
                    ok = False
                    detail_msg = "Reverted (ZeroAmount): deposit amount must exceed 0 ETH."
                else:
                    self._sim_vault_balance_eth = round(self._sim_vault_balance_eth + safe_amount, 6)
                    self._sim_guardian_balance_eth = round(
                        max(0.01, self._sim_guardian_balance_eth - min(safe_amount, self._sim_guardian_balance_eth * 0.5)),
                        6,
                    )
                    detail_msg = (
                        f"Deposited {safe_amount:.4f} ETH into vault "
                        f"(new balance: {self._sim_vault_balance_eth:.4f} ETH)."
                    )
            elif act == "WITHDRAW":
                if self._sim_vault_paused:
                    ok = False
                    detail_msg = "Reverted (VaultIsPaused): cannot withdraw while vault is paused."
                elif safe_amount <= 0:
                    ok = False
                    detail_msg = "Reverted (ZeroAmount): withdraw amount must exceed 0 ETH."
                elif safe_amount > self._sim_vault_balance_eth:
                    ok = False
                    detail_msg = (
                        f"Reverted (InsufficientBalance): requested {safe_amount:.4f} ETH > "
                        f"{self._sim_vault_balance_eth:.4f} ETH."
                    )
                else:
                    self._sim_vault_balance_eth = round(self._sim_vault_balance_eth - safe_amount, 6)
                    self._sim_guardian_balance_eth = round(self._sim_guardian_balance_eth + safe_amount, 6)
                    detail_msg = (
                        f"Withdrew {safe_amount:.4f} ETH from vault "
                        f"(remaining balance: {self._sim_vault_balance_eth:.4f} ETH)."
                    )
            elif act == "REVOKE_APPROVAL":
                spender = normalize_hex_address(
                    target_address,
                    fallback="0xdeadBeef0000000000000000000000000000D4A1",
                )
                self._sim_revoked_spenders.add(spender.lower())
                detail_msg = f"Revoked ERC-20 allowance for spender {spender} (allowance reset to 0)."
            elif act == "EMERGENCY_RESCUE":
                recipient = normalize_hex_address(target_address, fallback=self._guardian_address)
                self._sim_vault_paused = True
                swept = (
                    min(safe_amount, self._sim_vault_balance_eth)
                    if safe_amount > 0
                    else self._sim_vault_balance_eth
                )
                self._sim_vault_balance_eth = round(max(0.0, self._sim_vault_balance_eth - swept), 6)
                self._sim_guardian_balance_eth = round(self._sim_guardian_balance_eth + swept, 6)
                detail_msg = (
                    f"Emergency rescue paused vault and swept {swept:.4f} ETH to {recipient}."
                )

            block_number = self._advance_sim_block(min_increment=1)
            self._sim_nonce += 1
            calldata_bytes = max(0, (len(calldata) - 2) // 2)
            gas_used = base_gas + calldata_bytes * 14 if ok else 23_400
            gas_cost_eth = (gas_used * self._current_sim_gas_gwei() * GWEI_PER_ETH) / WEI_PER_ETH
            self._sim_guardian_balance_eth = round(max(0.005, self._sim_guardian_balance_eth - gas_cost_eth), 6)

            tx_hash = self._make_sim_tx_hash(act, calldata)
            receipt_dict = {
                "ok": ok,
                "tx_hash": tx_hash,
                "mode": "SIMULATED",
                "explorer_url": f"{self.block_explorer_url}/tx/{tx_hash}",
                "block_number": block_number,
                "gas_used": gas_used,
                "vault_paused": self._sim_vault_paused,
                "vault_balance_eth": round(self._sim_vault_balance_eth, 4),
                "summary": f"[SIMULATED] {detail_msg}",
            }
            self._sim_tx_history.append(receipt_dict)
            if len(self._sim_tx_history) > 100:
                self._sim_tx_history = self._sim_tx_history[-100:]
            return receipt_dict

    async def fetch_recent_logs(
        self,
        from_block: int,
        to_block: int,
        addresses: list[str],
    ) -> list[dict[str, Any]]:
        """Query EVM logs over JSON-RPC for live monitor polling.

        Returns normalized JSON-serializable log dicts, or `[]` when RPC is
        disconnected or no valid addresses are supplied.
        """
        if from_block > to_block:
            return []
        rpc_connected = await self._is_rpc_connected()
        if not rpc_connected or self._w3 is None:
            return []

        norm_addresses: list[str] = []
        seen: set[str] = set()
        for addr in addresses:
            norm = normalize_hex_address(addr, fallback="")
            if norm and norm.lower() not in seen:
                seen.add(norm.lower())
                norm_addresses.append(norm)

        if not norm_addresses:
            return []

        filter_params: dict[str, Any] = {
            "fromBlock": int(from_block),
            "toBlock": int(to_block),
            "address": norm_addresses if len(norm_addresses) > 1 else norm_addresses[0],
        }
        try:
            raw_logs = await asyncio.wait_for(self._w3.eth.get_logs(filter_params), timeout=10.0)
        except Exception as exc:
            logger.warning(
                "RPC eth_getLogs(%s..%s) failed (%s); returning empty batch",
                from_block,
                to_block,
                exc,
            )
            return []

        normalized: list[dict[str, Any]] = []
        for entry in raw_logs:
            topics_raw = entry.get("topics", [])
            topics = [
                t.hex() if isinstance(t, (bytes, bytearray)) else (
                    t.to_0x_hex() if hasattr(t, "to_0x_hex") else str(t)
                )
                for t in topics_raw
            ]
            topics = [t if t.startswith("0x") else f"0x{t}" for t in topics]

            data_val = entry.get("data", "0x")
            if isinstance(data_val, (bytes, bytearray)):
                data_hex = "0x" + data_val.hex()
            elif hasattr(data_val, "to_0x_hex"):
                data_hex = data_val.to_0x_hex()
            else:
                data_hex = str(data_val)
                if not data_hex.startswith("0x"):
                    data_hex = "0x" + data_hex

            tx_hash_val = entry.get("transactionHash", "0x" + "0" * 64)
            if isinstance(tx_hash_val, (bytes, bytearray)):
                tx_hash = "0x" + tx_hash_val.hex()
            elif hasattr(tx_hash_val, "to_0x_hex"):
                tx_hash = tx_hash_val.to_0x_hex()
            else:
                tx_hash = str(tx_hash_val)
                if not tx_hash.startswith("0x"):
                    tx_hash = "0x" + tx_hash

            normalized.append(
                {
                    "address": normalize_hex_address(str(entry.get("address", ""))),
                    "topics": topics,
                    "data": data_hex,
                    "blockNumber": int(entry.get("blockNumber", to_block)),
                    "transactionHash": tx_hash,
                    "logIndex": int(entry.get("logIndex", 0)),
                    "transactionIndex": int(entry.get("transactionIndex", 0)),
                }
            )
        return normalized


web3_client = Web3TestnetClient()
