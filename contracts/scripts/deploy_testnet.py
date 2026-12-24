#!/usr/bin/env python3
"""Compile and deploy AegisGuardianVault and MockRiskToken to an EVM testnet.

Usage:
    cd contracts
    uv run --with web3 --with eth-account --with py-solc-x python scripts/deploy_testnet.py

Environment variables (read from shell env or repo root .env):
    WEB3_RPC_URL          JSON-RPC endpoint (Sepolia, Base Sepolia, Arbitrum Sepolia, or Anvil)
    GUARDIAN_PRIVATE_KEY  Hex private key of the funded deployer/guardian account
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

SOLC_VERSION = "0.8.24"
CONTRACTS_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = CONTRACTS_DIR.parent
SRC_DIR = CONTRACTS_DIR / "src"
ABI_DIR = CONTRACTS_DIR / "abi"
DEPLOYMENTS_PATH = CONTRACTS_DIR / "deployments.json"

KNOWN_NETWORKS: dict[int, tuple[str, str]] = {
    11155111: ("Ethereum Sepolia", "https://sepolia.etherscan.io"),
    84532: ("Base Sepolia", "https://sepolia.basescan.org"),
    421614: ("Arbitrum Sepolia", "https://sepolia.arbiscan.io"),
    31337: ("Local Anvil", "http://127.0.0.1:8545"),
}


def load_dotenv_files() -> None:
    """Load simple KEY=VALUE entries from repo root .env and contracts/.env without overriding shell env."""
    for env_file in (REPO_ROOT / ".env", CONTRACTS_DIR / ".env"):
        if not env_file.is_file():
            continue
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


def normalize_private_key(key: str) -> str:
    cleaned = key.strip()
    if not cleaned.startswith("0x"):
        cleaned = f"0x{cleaned}"
    return cleaned


def compile_contracts() -> dict[str, dict[str, Any]]:
    """Compile Solidity sources via py-solc-x and return ABI + bytecode for each contract."""
    try:
        import solcx
    except ImportError as exc:
        raise RuntimeError(
            "py-solc-x is not installed. Run with:\n"
            "  uv run --with web3 --with eth-account --with py-solc-x python scripts/deploy_testnet.py"
        ) from exc

    installed = [str(v) for v in solcx.get_installed_solc_versions()]
    if SOLC_VERSION not in installed:
        print(f"[compile] Installing solc {SOLC_VERSION}...")
        solcx.install_solc(SOLC_VERSION)

    vault_src = (SRC_DIR / "AegisGuardianVault.sol").read_text(encoding="utf-8")
    token_src = (SRC_DIR / "MockRiskToken.sol").read_text(encoding="utf-8")

    standard_input = {
        "language": "Solidity",
        "sources": {
            "AegisGuardianVault.sol": {"content": vault_src},
            "MockRiskToken.sol": {"content": token_src},
        },
        "settings": {
            "optimizer": {"enabled": True, "runs": 200},
            "evmVersion": "cancun",
            "outputSelection": {
                "*": {
                    "*": ["abi", "evm.bytecode.object"],
                }
            },
        },
    }

    print(f"[compile] Compiling contracts with solc {SOLC_VERSION}...")
    compiled = solcx.compile_standard(standard_input, solc_version=SOLC_VERSION)

    errors = [e for e in compiled.get("errors", []) if e.get("severity") == "error"]
    if errors:
        formatted = "\n".join(e.get("formattedMessage", str(e)) for e in errors)
        raise RuntimeError(f"Solidity compilation failed:\n{formatted}")

    artifacts: dict[str, dict[str, Any]] = {}
    for filename, contract_name in (
        ("AegisGuardianVault.sol", "AegisGuardianVault"),
        ("MockRiskToken.sol", "MockRiskToken"),
    ):
        contract_data = compiled["contracts"][filename][contract_name]
        abi = contract_data["abi"]
        bytecode = contract_data["evm"]["bytecode"]["object"]
        artifacts[contract_name] = {"abi": abi, "bytecode": f"0x{bytecode}"}

        ABI_DIR.mkdir(parents=True, exist_ok=True)
        (ABI_DIR / f"{contract_name}.json").write_text(
            json.dumps(abi, indent=2) + "\n",
            encoding="utf-8",
        )

    print("[compile] Compilation succeeded and refreshed contracts/abi/*.json")
    return artifacts


def build_fee_params(w3: Any) -> dict[str, int]:
    """Build EIP-1559 fee parameters when supported, otherwise fall back to legacy gasPrice."""
    try:
        latest_block = w3.eth.get_block("latest")
        base_fee = latest_block.get("baseFeePerGas")
        if base_fee is not None:
            try:
                priority_fee = w3.eth.max_priority_fee
            except Exception:
                priority_fee = w3.to_wei(1.5, "gwei")
            priority_fee = max(int(priority_fee), int(w3.to_wei(0.1, "gwei")))
            max_fee = int(base_fee * 2) + priority_fee
            return {
                "maxPriorityFeePerGas": priority_fee,
                "maxFeePerGas": max_fee,
            }
    except Exception:
        pass
    return {"gasPrice": int(w3.eth.gas_price)}


def deploy_contract(
    w3: Any,
    account: Any,
    name: str,
    artifact: dict[str, Any],
    constructor_args: list[Any],
    nonce: int,
) -> dict[str, Any]:
    """Sign, broadcast, and wait for a contract deployment transaction."""
    contract = w3.eth.contract(abi=artifact["abi"], bytecode=artifact["bytecode"])
    constructor_tx = contract.constructor(*constructor_args)

    tx_params: dict[str, Any] = {
        "from": account.address,
        "nonce": nonce,
        "chainId": w3.eth.chain_id,
        **build_fee_params(w3),
    }
    estimated_gas = constructor_tx.estimate_gas({"from": account.address})
    tx_params["gas"] = int(estimated_gas * 1.2)

    tx = constructor_tx.build_transaction(tx_params)
    signed = account.sign_transaction(tx)
    raw_tx = getattr(signed, "raw_transaction", None) or getattr(signed, "rawTransaction")
    tx_hash = w3.eth.send_raw_transaction(raw_tx)
    print(f"[deploy] Broadcast {name} deployment tx: {tx_hash.hex()}")

    receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=240)
    if receipt.status != 1:
        raise RuntimeError(f"Deployment transaction for {name} reverted: {tx_hash.hex()}")

    print(
        f"[deploy] {name} deployed at {receipt.contractAddress} "
        f"(block {receipt.blockNumber}, gas {receipt.gasUsed})"
    )
    return {
        "address": receipt.contractAddress,
        "tx_hash": tx_hash.hex(),
        "block_number": receipt.blockNumber,
        "gas_used": receipt.gasUsed,
    }


def save_deployments(chain_id: int, entry: dict[str, Any]) -> None:
    """Persist deployment metadata to contracts/deployments.json."""
    existing: dict[str, Any] = {}
    if DEPLOYMENTS_PATH.is_file():
        try:
            existing = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = {}

    networks = existing.get("networks", {})
    networks[str(chain_id)] = entry

    payload = {
        "latest": entry,
        "networks": networks,
    }
    DEPLOYMENTS_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"[deploy] Saved deployment record to {DEPLOYMENTS_PATH}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Compile and deploy AegisGuardianVault & MockRiskToken to an EVM testnet."
    )
    parser.add_argument(
        "--rpc-url",
        default=None,
        help="Override WEB3_RPC_URL environment variable.",
    )
    parser.add_argument(
        "--private-key",
        default=None,
        help="Override GUARDIAN_PRIVATE_KEY environment variable.",
    )
    parser.add_argument(
        "--guardian",
        default=None,
        help="Initial guardian address for AegisGuardianVault (defaults to deployer address).",
    )
    parser.add_argument(
        "--daily-limit-eth",
        default="5.0",
        help="Initial 24h withdrawal limit in ETH for AegisGuardianVault (default: 5.0).",
    )
    parser.add_argument(
        "--initial-token-supply",
        default="1000000",
        help="Initial AGST token supply minted to deployer in whole tokens (default: 1000000).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Compile contracts and validate RPC/account balance without broadcasting transactions.",
    )
    return parser.parse_args()


def print_missing_env_help(missing: list[str]) -> None:
    print("\nMissing required deployment configuration:", ", ".join(missing), file=sys.stderr)
    print(
        "\nSet these variables in your shell or in the root .env file:\n"
        "  WEB3_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com\n"
        "  GUARDIAN_PRIVATE_KEY=0x<your_funded_testnet_private_key>\n"
        "\nNeed testnet ETH?\n"
        "  - Ethereum Sepolia: https://cloud.google.com/application/web3/faucet/ethereum/sepolia\n"
        "  - Base Sepolia:     https://portal.cdp.coinbase.com/products/faucet\n"
        "  - Local Anvil:      anvil  (uses http://127.0.0.1:8545)\n",
        file=sys.stderr,
    )


def main() -> int:
    load_dotenv_files()
    args = parse_args()

    rpc_url = (args.rpc_url or os.environ.get("WEB3_RPC_URL", "")).strip()
    private_key = (args.private_key or os.environ.get("GUARDIAN_PRIVATE_KEY", "")).strip()

    missing = []
    if not rpc_url:
        missing.append("WEB3_RPC_URL")
    if not private_key:
        missing.append("GUARDIAN_PRIVATE_KEY")

    if missing:
        print_missing_env_help(missing)
        return 1

    try:
        from eth_account import Account
        from web3 import Web3
    except ImportError:
        print(
            "Missing Python web3 dependencies. Run via:\n"
            "  uv run --with web3 --with eth-account --with py-solc-x python scripts/deploy_testnet.py",
            file=sys.stderr,
        )
        return 1

    try:
        account = Account.from_key(normalize_private_key(private_key))
    except Exception as exc:
        print(f"Invalid GUARDIAN_PRIVATE_KEY: {exc}", file=sys.stderr)
        return 1

    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    if not w3.is_connected():
        print(f"Failed to connect to RPC endpoint: {rpc_url}", file=sys.stderr)
        return 1

    chain_id = int(w3.eth.chain_id)
    chain_name, explorer_url = KNOWN_NETWORKS.get(
        chain_id, (f"EVM Chain {chain_id}", os.environ.get("BLOCK_EXPLORER_URL", ""))
    )
    balance_wei = w3.eth.get_balance(account.address)
    balance_eth = w3.from_wei(balance_wei, "ether")

    guardian_address = Web3.to_checksum_address(args.guardian or account.address)
    daily_limit_wei = int(Decimal(str(args.daily_limit_eth)) * Decimal(10**18))
    initial_supply_wei = int(Decimal(str(args.initial_token_supply)) * Decimal(10**18))

    print(f"[network] Connected to {chain_name} (chain_id={chain_id})")
    print(f"[account] Deployer: {account.address} | Balance: {balance_eth:.6f} ETH")
    print(f"[config]  Guardian: {guardian_address} | Daily limit: {args.daily_limit_eth} ETH")

    artifacts = compile_contracts()

    if args.dry_run:
        print("[dry-run] Compilation and RPC checks passed. Skipping broadcast.")
        return 0

    if balance_wei == 0:
        print(
            f"\nDeployer account {account.address} has 0 ETH on {chain_name}. "
            "Fund it with testnet ETH before deploying.",
            file=sys.stderr,
        )
        return 1

    nonce = w3.eth.get_transaction_count(account.address, "pending")
    vault_info = deploy_contract(
        w3=w3,
        account=account,
        name="AegisGuardianVault",
        artifact=artifacts["AegisGuardianVault"],
        constructor_args=[guardian_address, daily_limit_wei],
        nonce=nonce,
    )
    token_info = deploy_contract(
        w3=w3,
        account=account,
        name="MockRiskToken",
        artifact=artifacts["MockRiskToken"],
        constructor_args=[initial_supply_wei],
        nonce=nonce + 1,
    )

    deployment_entry = {
        "chain_id": chain_id,
        "chain_name": chain_name,
        "block_explorer_url": explorer_url,
        "deployer": account.address,
        "guardian": guardian_address,
        "daily_limit_eth": str(args.daily_limit_eth),
        "deployed_at": datetime.now(timezone.utc).isoformat(),
        "contracts": {
            "AegisGuardianVault": vault_info,
            "MockRiskToken": token_info,
        },
    }
    save_deployments(chain_id, deployment_entry)

    print("\n" + "=" * 72)
    print("AegisAgent Testnet Deployment Complete!")
    print("=" * 72)
    if explorer_url and explorer_url.startswith("https://"):
        print(f"Vault Explorer: {explorer_url}/address/{vault_info['address']}")
        print(f"Token Explorer: {explorer_url}/address/{token_info['address']}")
    print("\nCopy these lines into your root .env file:\n")
    print(f"MONITOR_MODE=hybrid")
    print(f"CHAIN_ID={chain_id}")
    print(f"NEXT_PUBLIC_CHAIN_ID={chain_id}")
    print(f"CHAIN_NAME={chain_name}")
    if explorer_url:
        print(f"BLOCK_EXPLORER_URL={explorer_url}")
    print(f"VAULT_CONTRACT_ADDRESS={vault_info['address']}")
    print(f"NEXT_PUBLIC_VAULT_ADDRESS={vault_info['address']}")
    print(f"TOKEN_CONTRACT_ADDRESS={token_info['address']}")
    print(f"NEXT_PUBLIC_TOKEN_ADDRESS={token_info['address']}")
    print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
