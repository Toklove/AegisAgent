#!/usr/bin/env python3
"""Trigger live testnet transactions against AegisGuardianVault and MockRiskToken.

Supports generating real on-chain events for live AegisAgent monitoring demos.

Usage:
    cd contracts
    uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action deposit --amount 0.02
    uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action withdraw --amount 0.01
    uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action unlimited-approve
    uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action pause --reason "Suspicious whale drain"
    uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action flag --category WHALE_DRAIN --severity 94
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

CONTRACTS_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = CONTRACTS_DIR.parent
ABI_DIR = CONTRACTS_DIR / "abi"
DEPLOYMENTS_PATH = CONTRACTS_DIR / "deployments.json"
MAX_UINT256 = (1 << 256) - 1
DEFAULT_DEMO_SPENDER = "0x000000000000000000000000000000000000dEaD"

KNOWN_EXPLORERS: dict[int, str] = {
    11155111: "https://sepolia.etherscan.io",
    84532: "https://sepolia.basescan.org",
    421614: "https://sepolia.arbiscan.io",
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


def load_deployment_address(contract_name: str, chain_id: int) -> str | None:
    """Fallback to contracts/deployments.json if contract address env var is unset."""
    if not DEPLOYMENTS_PATH.is_file():
        return None
    try:
        data = json.loads(DEPLOYMENTS_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None

    network_entry = data.get("networks", {}).get(str(chain_id)) or data.get("latest")
    if not isinstance(network_entry, dict):
        return None
    contracts = network_entry.get("contracts", {})
    contract_info = contracts.get(contract_name, {})
    return contract_info.get("address")


def load_abi(contract_name: str) -> list[dict[str, Any]]:
    abi_path = ABI_DIR / f"{contract_name}.json"
    if not abi_path.is_file():
        raise FileNotFoundError(f"ABI file not found: {abi_path}")
    return json.loads(abi_path.read_text(encoding="utf-8"))


def normalize_private_key(key: str) -> str:
    cleaned = key.strip()
    if not cleaned.startswith("0x"):
        cleaned = f"0x{cleaned}"
    return cleaned


def build_fee_params(w3: Any) -> dict[str, int]:
    try:
        latest_block = w3.eth.get_block("latest")
        base_fee = latest_block.get("baseFeePerGas")
        if base_fee is not None:
            try:
                priority_fee = w3.eth.max_priority_fee
            except Exception:
                priority_fee = w3.to_wei(1.5, "gwei")
            priority_fee = max(int(priority_fee), int(w3.to_wei(0.1, "gwei")))
            return {
                "maxPriorityFeePerGas": priority_fee,
                "maxFeePerGas": int(base_fee * 2) + priority_fee,
            }
    except Exception:
        pass
    return {"gasPrice": int(w3.eth.gas_price)}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Send demo testnet transactions to AegisGuardianVault or MockRiskToken."
    )
    parser.add_argument(
        "--action",
        required=True,
        choices=[
            "deposit",
            "withdraw",
            "unlimited-approve",
            "revoke-approve",
            "pause",
            "unpause",
            "flag",
            "faucet",
        ],
        help="On-chain action to execute.",
    )
    parser.add_argument(
        "--amount",
        default="0.01",
        help="Amount in ETH (for deposit/withdraw) or AGST tokens (for faucet). Default: 0.01.",
    )
    parser.add_argument(
        "--spender",
        default=None,
        help="Spender address for unlimited-approve / revoke-approve (defaults to demo spender).",
    )
    parser.add_argument(
        "--reason",
        default="AegisAgent automated threat containment demo",
        help="Reason string passed to pauseByGuardian.",
    )
    parser.add_argument(
        "--actor",
        default=None,
        help="Actor address passed to flagSuspiciousActivity (defaults to sender).",
    )
    parser.add_argument(
        "--category",
        default="WHALE_DRAIN_ATTEMPT",
        help="Threat category passed to flagSuspiciousActivity.",
    )
    parser.add_argument(
        "--severity",
        type=int,
        default=92,
        help="Severity score (0-100) passed to flagSuspiciousActivity (default: 92).",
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
        "--vault-address",
        default=None,
        help="Override VAULT_CONTRACT_ADDRESS.",
    )
    parser.add_argument(
        "--token-address",
        default=None,
        help="Override TOKEN_CONTRACT_ADDRESS.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Simulate transaction via eth_call and gas estimation without broadcasting.",
    )
    return parser.parse_args()


def decode_receipt_events(contract: Any, receipt: Any) -> list[dict[str, Any]]:
    decoded: list[dict[str, Any]] = []
    for event_cls in contract.events:
        try:
            logs = event_cls().process_receipt(receipt)
        except Exception:
            continue
        for entry in logs:
            decoded.append(
                {
                    "event": entry["event"],
                    "args": {k: str(v) for k, v in dict(entry["args"]).items()},
                }
            )
    return decoded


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
        print(
            f"Missing required environment variables: {', '.join(missing)}\n"
            "Set WEB3_RPC_URL and GUARDIAN_PRIVATE_KEY in your shell or root .env file.",
            file=sys.stderr,
        )
        return 1

    try:
        from eth_account import Account
        from web3 import Web3
    except ImportError:
        print(
            "Missing web3 dependencies. Run via:\n"
            "  uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action deposit",
            file=sys.stderr,
        )
        return 1

    account = Account.from_key(normalize_private_key(private_key))
    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    if not w3.is_connected():
        print(f"Unable to connect to RPC endpoint: {rpc_url}", file=sys.stderr)
        return 1

    chain_id = int(w3.eth.chain_id)
    explorer_url = os.environ.get("BLOCK_EXPLORER_URL") or KNOWN_EXPLORERS.get(chain_id, "")

    is_token_action = args.action in {"unlimited-approve", "revoke-approve", "faucet"}
    contract_name = "MockRiskToken" if is_token_action else "AegisGuardianVault"
    env_var = "TOKEN_CONTRACT_ADDRESS" if is_token_action else "VAULT_CONTRACT_ADDRESS"
    cli_addr = args.token_address if is_token_action else args.vault_address

    target_addr = (
        cli_addr
        or load_deployment_address(contract_name, chain_id)
        or os.environ.get(env_var, "")
    ).strip()

    if not target_addr or not Web3.is_address(target_addr):
        print(
            f"Missing or invalid {contract_name} address. Deploy contracts first with:\n"
            "  make deploy-testnet\n"
            f"or set {env_var} in your .env file.",
            file=sys.stderr,
        )
        return 1

    checksum_target = Web3.to_checksum_address(target_addr)
    contract = w3.eth.contract(address=checksum_target, abi=load_abi(contract_name))

    value_wei = 0
    if args.action == "deposit":
        value_wei = int(Decimal(str(args.amount)) * Decimal(10**18))
        fn_call = contract.functions.deposit()
        description = f"deposit({args.amount} ETH)"
    elif args.action == "withdraw":
        amount_wei = int(Decimal(str(args.amount)) * Decimal(10**18))
        fn_call = contract.functions.withdraw(amount_wei)
        description = f"withdraw({args.amount} ETH)"
    elif args.action == "unlimited-approve":
        spender = Web3.to_checksum_address(args.spender or DEFAULT_DEMO_SPENDER)
        fn_call = contract.functions.approve(spender, MAX_UINT256)
        description = f"approve({spender}, MAX_UINT256)"
    elif args.action == "revoke-approve":
        spender = Web3.to_checksum_address(args.spender or DEFAULT_DEMO_SPENDER)
        fn_call = contract.functions.revokeApproval(spender)
        description = f"revokeApproval({spender})"
    elif args.action == "pause":
        fn_call = contract.functions.pauseByGuardian(args.reason)
        description = f"pauseByGuardian({args.reason!r})"
    elif args.action == "unpause":
        fn_call = contract.functions.unpause()
        description = "unpause()"
    elif args.action == "flag":
        actor = Web3.to_checksum_address(args.actor or account.address)
        if not 0 <= args.severity <= 100:
            print("--severity must be between 0 and 100.", file=sys.stderr)
            return 1
        fn_call = contract.functions.flagSuspiciousActivity(actor, args.category, args.severity)
        description = f"flagSuspiciousActivity({actor}, {args.category!r}, {args.severity})"
    elif args.action == "faucet":
        amount_tokens = Decimal(str(args.amount))
        if args.amount == "0.01":
            amount_tokens = Decimal("1000")
        amount_wei = int(amount_tokens * Decimal(10**18))
        fn_call = contract.functions.faucet(amount_wei)
        description = f"faucet({amount_tokens} AGST)"
    else:
        print(f"Unsupported action: {args.action}", file=sys.stderr)
        return 1

    print(f"[tx] Target:  {contract_name} ({checksum_target}) on chain_id={chain_id}")
    print(f"[tx] Sender:  {account.address}")
    print(f"[tx] Action:  {description}")

    call_opts: dict[str, Any] = {"from": account.address}
    if value_wei > 0:
        call_opts["value"] = value_wei

    try:
        fn_call.call(call_opts)
        estimated_gas = fn_call.estimate_gas(call_opts)
    except Exception as exc:
        print(f"[tx] Simulation (eth_call / estimate_gas) reverted: {exc}", file=sys.stderr)
        return 1

    print(f"[tx] Simulation OK | Estimated gas: {estimated_gas}")

    if args.dry_run:
        print("[dry-run] Skipping broadcast.")
        return 0

    tx_params: dict[str, Any] = {
        "from": account.address,
        "nonce": w3.eth.get_transaction_count(account.address, "pending"),
        "chainId": chain_id,
        "gas": int(estimated_gas * 1.25),
        **build_fee_params(w3),
    }
    if value_wei > 0:
        tx_params["value"] = value_wei

    tx = fn_call.build_transaction(tx_params)
    signed = account.sign_transaction(tx)
    raw_tx = getattr(signed, "raw_transaction", None) or getattr(signed, "rawTransaction")
    tx_hash = w3.eth.send_raw_transaction(raw_tx)
    print(f"[tx] Broadcast hash: {tx_hash.hex()}")

    receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=240)
    status_label = "SUCCESS" if receipt.status == 1 else "REVERTED"
    print(
        f"[tx] Confirmed ({status_label}) in block {receipt.blockNumber} "
        f"| gasUsed={receipt.gasUsed}"
    )

    events = decode_receipt_events(contract, receipt)
    if events:
        print("[tx] Emitted events:")
        for ev in events:
            print(f"  - {ev['event']}: {json.dumps(ev['args'])}")

    if explorer_url and explorer_url.startswith("https://"):
        print(f"[tx] Explorer: {explorer_url}/tx/{tx_hash.hex()}")

    return 0 if receipt.status == 1 else 1


if __name__ == "__main__":
    raise SystemExit(main())
