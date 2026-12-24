"""EVM event log and transaction calldata decoder for AegisAgent.

Decodes standard ERC-20 events (`Transfer`, `Approval` including `MAX_UINT256`
unlimited approval detection), EIP-1967 proxy events (`Upgraded`, `AdminChanged`),
`AegisGuardianVault` events (`Deposited`, `Withdrawn`, `GuardianPaused`,
`VaultUnpaused`, `EmergencyRescued`, `SuspiciousActivityFlagged`, etc.), and
common 4-byte EVM function selectors without requiring external ABI libraries.
"""

from __future__ import annotations

from typing import Any

from app.web3_client.abi_loader import (
    function_selector,
    keccak256_hex,
    normalize_hex_address,
)

MAX_UINT256 = (1 << 256) - 1
UNLIMITED_APPROVAL_THRESHOLD = 1 << 255
WEI_PER_ETH = 10**18


def _strip_0x(hex_str: str | None) -> str:
    if not hex_str:
        return ""
    s = str(hex_str).strip()
    return s[2:] if s.startswith(("0x", "0X")) else s


def _read_word_uint(data_hex: str, word_index: int) -> int:
    start = word_index * 64
    chunk = data_hex[start : start + 64]
    if len(chunk) < 64:
        return 0
    try:
        return int(chunk, 16)
    except ValueError:
        return 0


def _read_word_address(data_hex: str, word_index: int) -> str:
    start = word_index * 64
    chunk = data_hex[start : start + 64]
    if len(chunk) < 64:
        return "0x0000000000000000000000000000000000000000"
    return normalize_hex_address("0x" + chunk[-40:])


def _read_topic_address(topic: str | None) -> str:
    body = _strip_0x(topic)
    if len(body) < 40:
        return "0x0000000000000000000000000000000000000000"
    return normalize_hex_address("0x" + body[-40:])


def _read_dynamic_string(data_hex: str, offset_word_index: int) -> str:
    byte_offset = _read_word_uint(data_hex, offset_word_index)
    hex_offset = byte_offset * 2
    if hex_offset + 64 > len(data_hex):
        return ""
    try:
        length = int(data_hex[hex_offset : hex_offset + 64], 16)
    except ValueError:
        return ""
    str_start = hex_offset + 64
    str_end = min(len(data_hex), str_start + length * 2)
    try:
        return bytes.fromhex(data_hex[str_start:str_end]).decode("utf-8", errors="replace")
    except ValueError:
        return ""


# Precomputed canonical Ethereum Keccak-256 event topic0 hashes
TOPIC_TRANSFER = keccak256_hex("Transfer(address,address,uint256)")
TOPIC_APPROVAL = keccak256_hex("Approval(address,address,uint256)")
TOPIC_UPGRADED = keccak256_hex("Upgraded(address)")
TOPIC_ADMIN_CHANGED = keccak256_hex("AdminChanged(address,address)")
TOPIC_DEPOSITED = keccak256_hex("Deposited(address,uint256,uint256)")
TOPIC_WITHDRAWN = keccak256_hex("Withdrawn(address,uint256,uint256)")
TOPIC_GUARDIAN_PAUSED = keccak256_hex("GuardianPaused(address,string,uint256)")
TOPIC_VAULT_UNPAUSED = keccak256_hex("VaultUnpaused(address,uint256)")
TOPIC_EMERGENCY_RESCUED = keccak256_hex("EmergencyRescued(address,address,uint256)")
TOPIC_SUSPICIOUS_FLAGGED = keccak256_hex(
    "SuspiciousActivityFlagged(address,address,string,uint256,uint256)"
)
TOPIC_GUARDIAN_UPDATED = keccak256_hex("GuardianUpdated(address,address)")
TOPIC_DAILY_LIMIT_UPDATED = keccak256_hex("DailyWithdrawLimitUpdated(uint256,uint256)")

KNOWN_EVENT_TOPICS: dict[str, tuple[str, str]] = {
    TOPIC_TRANSFER: ("Transfer", "Transfer(address,address,uint256)"),
    TOPIC_APPROVAL: ("Approval", "Approval(address,address,uint256)"),
    TOPIC_UPGRADED: ("Upgraded", "Upgraded(address)"),
    TOPIC_ADMIN_CHANGED: ("AdminChanged", "AdminChanged(address,address)"),
    TOPIC_DEPOSITED: ("Deposited", "Deposited(address,uint256,uint256)"),
    TOPIC_WITHDRAWN: ("Withdrawn", "Withdrawn(address,uint256,uint256)"),
    TOPIC_GUARDIAN_PAUSED: ("GuardianPaused", "GuardianPaused(address,string,uint256)"),
    TOPIC_VAULT_UNPAUSED: ("VaultUnpaused", "VaultUnpaused(address,uint256)"),
    TOPIC_EMERGENCY_RESCUED: ("EmergencyRescued", "EmergencyRescued(address,address,uint256)"),
    TOPIC_SUSPICIOUS_FLAGGED: (
        "SuspiciousActivityFlagged",
        "SuspiciousActivityFlagged(address,address,string,uint256,uint256)",
    ),
    TOPIC_GUARDIAN_UPDATED: ("GuardianUpdated", "GuardianUpdated(address,address)"),
    TOPIC_DAILY_LIMIT_UPDATED: ("DailyWithdrawLimitUpdated", "DailyWithdrawLimitUpdated(uint256,uint256)"),
}

# Canonical 4-byte function selectors
SELECTOR_SIGNATURES: dict[str, tuple[str, str]] = {
    "0x095ea7b3": ("approve", "approve(address,uint256)"),
    "0xa9059cbb": ("transfer", "transfer(address,uint256)"),
    "0x23b872dd": ("transferFrom", "transferFrom(address,address,uint256)"),
    "0x2e1a7d4d": ("withdraw", "withdraw(uint256)"),
    "0xd0e30db0": ("deposit", "deposit()"),
    "0x3659cfe6": ("upgradeTo", "upgradeTo(address)"),
    "0x4f1ef286": ("upgradeToAndCall", "upgradeToAndCall(address,bytes)"),
    "0x8456cb59": ("pause", "pause()"),
    "0x3f4ba83a": ("unpause", "unpause()"),
    function_selector("pauseByGuardian(string)"): ("pauseByGuardian", "pauseByGuardian(string)"),
    function_selector("emergencyRescue(address)"): ("emergencyRescue", "emergencyRescue(address)"),
    function_selector("flagSuspiciousActivity(address,string,uint256)"): (
        "flagSuspiciousActivity",
        "flagSuspiciousActivity(address,string,uint256)",
    ),
    function_selector("revokeApproval(address)"): ("revokeApproval", "revokeApproval(address)"),
    function_selector("faucet(uint256)"): ("faucet", "faucet(uint256)"),
    function_selector("setGuardian(address)"): ("setGuardian", "setGuardian(address)"),
    function_selector("setDailyWithdrawLimit(uint256)"): (
        "setDailyWithdrawLimit",
        "setDailyWithdrawLimit(uint256)",
    ),
}


class EventDecoder:
    """Decodes EVM event logs and transaction calldata into structured telemetry."""

    def decode_log(self, log: dict[str, Any]) -> dict[str, Any]:
        """Decode a raw EVM log dict (`topics`, `data`, `address`, `blockNumber`, `transactionHash`)."""
        raw_topics = log.get("topics") or []
        topics = [
            "0x" + _strip_0x(t.hex() if isinstance(t, (bytes, bytearray)) else str(t)).lower()
            for t in raw_topics
        ]
        data_raw = log.get("data", "0x")
        data_hex = _strip_0x(
            data_raw.hex() if isinstance(data_raw, (bytes, bytearray)) else str(data_raw)
        ).lower()
        emitter = normalize_hex_address(str(log.get("address", "")))
        tx_hash = str(log.get("transactionHash") or log.get("tx_hash") or "")
        block_number = int(log.get("blockNumber") or log.get("block_number") or 0)

        if not topics:
            return {
                "known": False,
                "event_name": "UnknownLog",
                "signature": "",
                "topic0": "",
                "address": emitter,
                "block_number": block_number,
                "tx_hash": tx_hash,
                "args": {},
                "flags": {},
                "event_type_hint": "NORMAL_TRANSFER",
                "summary": f"Anonymous log emitted by {emitter[:12]}...",
            }

        topic0 = topics[0]
        event_info = KNOWN_EVENT_TOPICS.get(topic0)
        if not event_info:
            return {
                "known": False,
                "event_name": "UnknownEvent",
                "signature": "",
                "topic0": topic0,
                "address": emitter,
                "block_number": block_number,
                "tx_hash": tx_hash,
                "args": {"raw_topics": topics, "raw_data": "0x" + data_hex},
                "flags": {},
                "event_type_hint": "NORMAL_TRANSFER",
                "summary": f"Unrecognized event topic {topic0[:14]}... on {emitter[:12]}...",
            }

        event_name, signature = event_info
        args: dict[str, Any] = {}
        flags: dict[str, Any] = {}
        event_type_hint = "NORMAL_TRANSFER"
        summary = f"Decoded {event_name} on {emitter[:12]}..."

        if topic0 == TOPIC_TRANSFER:
            sender = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            recipient = _read_topic_address(topics[2]) if len(topics) > 2 else _read_word_address(data_hex, 1)
            value_wei = _read_word_uint(data_hex, 0)
            value_eth = round(value_wei / WEI_PER_ETH, 6)
            args = {
                "from": sender,
                "to": recipient,
                "value": str(value_wei),
                "value_eth": value_eth,
            }
            event_type_hint = "WHALE_TRANSFER" if value_eth >= 5.0 else "NORMAL_TRANSFER"
            summary = f"ERC-20 Transfer of {value_eth:.4f} tokens from {sender[:10]}... to {recipient[:10]}..."

        elif topic0 == TOPIC_APPROVAL:
            owner = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            spender = _read_topic_address(topics[2]) if len(topics) > 2 else _read_word_address(data_hex, 1)
            value_wei = _read_word_uint(data_hex, 0)
            is_unlimited = value_wei >= UNLIMITED_APPROVAL_THRESHOLD
            is_revocation = value_wei == 0
            args = {
                "owner": owner,
                "spender": spender,
                "value": str(value_wei),
                "allowance": str(value_wei),
                "value_eth": 0.0 if is_unlimited else round(value_wei / WEI_PER_ETH, 6),
            }
            flags = {
                "is_unlimited_approval": is_unlimited,
                "is_revocation": is_revocation,
            }
            if is_unlimited:
                event_type_hint = "UNLIMITED_APPROVAL"
                summary = (
                    f"Unlimited ERC-20 Approval (MAX_UINT256) granted by {owner[:10]}... "
                    f"to spender {spender[:12]}..."
                )
            elif is_revocation:
                event_type_hint = "NORMAL_TRANSFER"
                summary = f"ERC-20 Approval revoked (0) by {owner[:10]}... for spender {spender[:12]}..."
            else:
                event_type_hint = "NORMAL_TRANSFER"
                summary = f"ERC-20 Approval of {args['value_eth']:.4f} tokens to {spender[:12]}..."

        elif topic0 == TOPIC_UPGRADED:
            impl = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            args = {"implementation": impl, "new_implementation": impl}
            flags = {"proxy_upgrade": True}
            event_type_hint = "PROXY_UPGRADE"
            summary = f"EIP-1967 Proxy Upgraded on {emitter[:12]}... -> new implementation {impl[:12]}..."

        elif topic0 == TOPIC_ADMIN_CHANGED:
            prev_admin = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            new_admin = _read_topic_address(topics[2]) if len(topics) > 2 else _read_word_address(data_hex, 1)
            args = {"previousAdmin": prev_admin, "newAdmin": new_admin}
            flags = {"proxy_upgrade": True, "admin_changed": True}
            event_type_hint = "PROXY_UPGRADE"
            summary = f"EIP-1967 AdminChanged on {emitter[:12]}... from {prev_admin[:10]}... to {new_admin[:10]}..."

        elif topic0 == TOPIC_DEPOSITED:
            sender = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            amount_wei = _read_word_uint(data_hex, 0)
            new_bal_wei = _read_word_uint(data_hex, 1)
            amount_eth = round(amount_wei / WEI_PER_ETH, 6)
            args = {
                "sender": sender,
                "amount": str(amount_wei),
                "value_eth": amount_eth,
                "newBalance": str(new_bal_wei),
            }
            event_type_hint = "NORMAL_TRANSFER"
            summary = f"Vault Deposited {amount_eth:.4f} ETH from {sender[:10]}..."

        elif topic0 == TOPIC_WITHDRAWN:
            recipient = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            amount_wei = _read_word_uint(data_hex, 0)
            rem_bal_wei = _read_word_uint(data_hex, 1)
            amount_eth = round(amount_wei / WEI_PER_ETH, 6)
            args = {
                "recipient": recipient,
                "amount": str(amount_wei),
                "value_eth": amount_eth,
                "remainingBalance": str(rem_bal_wei),
            }
            flags = {"vault_withdrawal": True}
            event_type_hint = "WHALE_TRANSFER" if amount_eth >= 5.0 else "VAULT_WITHDRAWAL"
            summary = f"Vault Withdrawn {amount_eth:.4f} ETH to {recipient[:10]}..."

        elif topic0 == TOPIC_GUARDIAN_PAUSED:
            caller = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            reason = _read_dynamic_string(data_hex, 0)
            timestamp = _read_word_uint(data_hex, 1)
            args = {"caller": caller, "reason": reason, "timestamp": timestamp}
            flags = {"guardian_action": True}
            event_type_hint = "GUARDIAN_PAUSED"
            summary = f"Vault GuardianPaused by {caller[:10]}... (reason: {reason or 'security pause'})"

        elif topic0 == TOPIC_VAULT_UNPAUSED:
            caller = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            timestamp = _read_word_uint(data_hex, 0)
            args = {"caller": caller, "timestamp": timestamp}
            flags = {"guardian_action": True}
            event_type_hint = "GUARDIAN_PAUSED"
            summary = f"VaultUnpaused by {caller[:10]}..."

        elif topic0 == TOPIC_EMERGENCY_RESCUED:
            caller = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            recipient = _read_topic_address(topics[2]) if len(topics) > 2 else _read_word_address(data_hex, 1)
            amount_wei = _read_word_uint(data_hex, 0)
            amount_eth = round(amount_wei / WEI_PER_ETH, 6)
            args = {
                "caller": caller,
                "recipient": recipient,
                "amount": str(amount_wei),
                "value_eth": amount_eth,
            }
            flags = {"emergency_rescue": True, "guardian_action": True}
            event_type_hint = "VAULT_WITHDRAWAL"
            summary = f"Vault EmergencyRescued {amount_eth:.4f} ETH by {caller[:10]}... to {recipient[:10]}..."

        elif topic0 == TOPIC_SUSPICIOUS_FLAGGED:
            reporter = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            actor = _read_topic_address(topics[2]) if len(topics) > 2 else _read_word_address(data_hex, 1)
            category = _read_dynamic_string(data_hex, 0)
            severity_score = _read_word_uint(data_hex, 1)
            timestamp = _read_word_uint(data_hex, 2)
            args = {
                "reporter": reporter,
                "actor": actor,
                "category": category,
                "severityScore": severity_score,
                "timestamp": timestamp,
            }
            flags = {"onchain_flagged": True, "severity_score": severity_score}
            event_type_hint = category.upper() if category else "WHALE_TRANSFER"
            summary = (
                f"SuspiciousActivityFlagged ({category or 'ANOMALY'}, score {severity_score}) "
                f"against actor {actor[:12]}..."
            )

        elif topic0 == TOPIC_GUARDIAN_UPDATED:
            prev_g = _read_topic_address(topics[1]) if len(topics) > 1 else _read_word_address(data_hex, 0)
            new_g = _read_topic_address(topics[2]) if len(topics) > 2 else _read_word_address(data_hex, 1)
            args = {"previousGuardian": prev_g, "newGuardian": new_g}
            flags = {"admin_changed": True}
            event_type_hint = "GUARDIAN_PAUSED"
            summary = f"Vault GuardianUpdated from {prev_g[:10]}... to {new_g[:10]}..."

        elif topic0 == TOPIC_DAILY_LIMIT_UPDATED:
            prev_lim = _read_word_uint(data_hex, 0)
            new_lim = _read_word_uint(data_hex, 1)
            args = {
                "previousLimit": str(prev_lim),
                "newLimit": str(new_lim),
                "newLimitEth": round(new_lim / WEI_PER_ETH, 6),
            }
            event_type_hint = "NORMAL_TRANSFER"
            summary = f"Vault DailyWithdrawLimitUpdated to {args['newLimitEth']:.4f} ETH"

        return {
            "known": True,
            "event_name": event_name,
            "signature": signature,
            "topic0": topic0,
            "address": emitter,
            "block_number": block_number,
            "tx_hash": tx_hash,
            "args": args,
            "flags": flags,
            "event_type_hint": event_type_hint,
            "summary": summary,
        }

    def decode_calldata(self, calldata: str) -> dict[str, Any]:
        """Decode transaction calldata starting with a 4-byte EVM function selector."""
        body = _strip_0x(calldata).lower()
        if len(body) < 8:
            return {
                "known": False,
                "selector": "0x" + body if body else "0x",
                "function_name": "eth_transfer" if not body else "unknown",
                "signature": "",
                "args": {},
                "flags": {},
                "summary": "Plain ETH transfer (empty calldata)" if not body else "Short/invalid calldata",
            }

        selector = "0x" + body[:8]
        params_hex = body[8:]
        info = SELECTOR_SIGNATURES.get(selector)
        if not info:
            return {
                "known": False,
                "selector": selector,
                "function_name": "unknown",
                "signature": "",
                "args": {"raw_params": "0x" + params_hex},
                "flags": {},
                "summary": f"Unrecognized function selector {selector}",
            }

        fn_name, signature = info
        args: dict[str, Any] = {}
        flags: dict[str, Any] = {}
        summary = f"Call {signature}"

        if fn_name == "approve":
            spender = _read_word_address(params_hex, 0)
            amount = _read_word_uint(params_hex, 1)
            is_unlimited = amount >= UNLIMITED_APPROVAL_THRESHOLD
            is_revocation = amount == 0
            args = {"spender": spender, "value": str(amount)}
            flags = {
                "is_unlimited_approval": is_unlimited,
                "is_revocation": is_revocation,
            }
            if is_unlimited:
                summary = f"approve({spender[:12]}..., MAX_UINT256) [UNLIMITED]"
            elif is_revocation:
                summary = f"approve({spender[:12]}..., 0) [REVOKE]"
            else:
                summary = f"approve({spender[:12]}..., {amount / WEI_PER_ETH:.4f})"

        elif fn_name == "transfer":
            to_addr = _read_word_address(params_hex, 0)
            amount = _read_word_uint(params_hex, 1)
            args = {"to": to_addr, "value": str(amount), "value_eth": round(amount / WEI_PER_ETH, 6)}
            summary = f"transfer({to_addr[:12]}..., {args['value_eth']:.4f})"

        elif fn_name == "transferFrom":
            from_addr = _read_word_address(params_hex, 0)
            to_addr = _read_word_address(params_hex, 1)
            amount = _read_word_uint(params_hex, 2)
            args = {
                "from": from_addr,
                "to": to_addr,
                "value": str(amount),
                "value_eth": round(amount / WEI_PER_ETH, 6),
            }
            summary = f"transferFrom({from_addr[:10]}... -> {to_addr[:10]}..., {args['value_eth']:.4f})"

        elif fn_name == "withdraw":
            amount = _read_word_uint(params_hex, 0)
            args = {"amount": str(amount), "value_eth": round(amount / WEI_PER_ETH, 6)}
            flags = {"vault_withdrawal": True}
            summary = f"withdraw({args['value_eth']:.4f} ETH)"

        elif fn_name == "deposit":
            args = {}
            summary = "deposit()"

        elif fn_name == "pauseByGuardian":
            reason = _read_dynamic_string(params_hex, 0)
            args = {"reason": reason}
            flags = {"guardian_action": True}
            summary = f"pauseByGuardian('{reason}')"

        elif fn_name in ("unpause", "pause"):
            flags = {"guardian_action": True}
            summary = f"{fn_name}()"

        elif fn_name == "emergencyRescue":
            recipient = _read_word_address(params_hex, 0)
            args = {"recipient": recipient}
            flags = {"emergency_rescue": True, "guardian_action": True}
            summary = f"emergencyRescue({recipient[:12]}...)"

        elif fn_name == "revokeApproval":
            spender = _read_word_address(params_hex, 0)
            args = {"spender": spender}
            flags = {"is_revocation": True}
            summary = f"revokeApproval({spender[:12]}...)"

        elif fn_name in ("upgradeTo", "upgradeToAndCall"):
            impl = _read_word_address(params_hex, 0)
            args = {"newImplementation": impl}
            flags = {"proxy_upgrade": True}
            summary = f"{fn_name}({impl[:12]}...)"

        elif fn_name == "flagSuspiciousActivity":
            actor = _read_word_address(params_hex, 0)
            category = _read_dynamic_string(params_hex, 1)
            score = _read_word_uint(params_hex, 2)
            args = {"actor": actor, "category": category, "severityScore": score}
            flags = {"onchain_flagged": True}
            summary = f"flagSuspiciousActivity({actor[:12]}..., '{category}', {score})"

        elif fn_name == "faucet":
            amount = _read_word_uint(params_hex, 0)
            args = {"amount": str(amount), "value_eth": round(amount / WEI_PER_ETH, 6)}
            summary = f"faucet({args['value_eth']:.4f})"

        elif fn_name == "setGuardian":
            new_g = _read_word_address(params_hex, 0)
            args = {"newGuardian": new_g}
            flags = {"admin_changed": True}
            summary = f"setGuardian({new_g[:12]}...)"

        elif fn_name == "setDailyWithdrawLimit":
            new_lim = _read_word_uint(params_hex, 0)
            args = {"newLimit": str(new_lim), "value_eth": round(new_lim / WEI_PER_ETH, 6)}
            summary = f"setDailyWithdrawLimit({args['value_eth']:.4f} ETH)"

        return {
            "known": True,
            "selector": selector,
            "function_name": fn_name,
            "signature": signature,
            "args": args,
            "flags": flags,
            "summary": summary,
        }
