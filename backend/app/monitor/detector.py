"""Multi-factor heuristic anomaly detector for on-chain events.

Evaluates raw or decoded on-chain events against configurable GuardrailPolicy
parameters and behavioral threat signatures:
  1. Value vs `max_transfer_eth` threshold
  2. Unlimited ERC-20 approvals (`MAX_UINT256`)
  3. EIP-1967 proxy implementation upgrades
  4. Flash-loan patterns and rapid burst velocity
  5. Known suspicious spender / drainer address heuristics
  6. Vault drain & large outflow patterns
"""

from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Any

from app.monitor.decoder import EventDecoder, UNLIMITED_APPROVAL_THRESHOLD

SUSPICIOUS_ADDRESS_PREFIXES = ("0xdead", "0xbad0", "0x666", "0x999")
KNOWN_SUSPICIOUS_ADDRESSES = {
    "0xdeadbeef0000000000000000000000000000d4a1",
    "0xbad000000000000000000000000000000000f1a5",
    "0x666000000000000000000000000000000000c0de",
    "0x999000000000000000000000000000000000b4d1",
    "0x000000000000000000000000000000000000dead",
}

CANONICAL_EVENT_TYPES = {
    "WHALE_TRANSFER",
    "UNLIMITED_APPROVAL",
    "FLASH_LOAN_ANOMALY",
    "PROXY_UPGRADE",
    "VAULT_WITHDRAWAL",
    "GUARDIAN_PAUSED",
    "NORMAL_TRANSFER",
}


def _score_to_severity(score: int) -> str:
    if score >= 85:
        return "CRITICAL"
    if score >= 65:
        return "HIGH"
    if score >= 40:
        return "MEDIUM"
    if score >= 20:
        return "LOW"
    return "INFO"


def _is_suspicious_address(address: str | None) -> bool:
    if not address:
        return False
    lower = address.strip().lower()
    if lower in KNOWN_SUSPICIOUS_ADDRESSES:
        return True
    return any(lower.startswith(prefix) for prefix in SUSPICIOUS_ADDRESS_PREFIXES)


def _parse_int_safe(value: Any) -> int:
    if value is None:
        return 0
    try:
        if isinstance(value, str) and value.startswith(("0x", "0X")):
            return int(value, 16)
        return int(value)
    except (TypeError, ValueError):
        return 0


class AnomalyDetector:
    """Transparent multi-factor anomaly scorer conforming to API_CONTRACT.md Section 5."""

    def __init__(self, burst_window_seconds: float = 60.0) -> None:
        self._decoder = EventDecoder()
        self._burst_window_seconds = burst_window_seconds
        self._recent_actor_hits: dict[str, deque[float]] = defaultdict(lambda: deque(maxlen=25))

    def _record_and_count_burst(self, actor: str) -> int:
        if not actor:
            return 1
        key = actor.lower()
        now = time.monotonic()
        bucket = self._recent_actor_hits[key]
        while bucket and (now - bucket[0]) > self._burst_window_seconds:
            bucket.popleft()
        bucket.append(now)
        return len(bucket)

    def evaluate(
        self,
        raw_event: dict[str, Any],
        policy: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Evaluate an on-chain event and return `{event_type, severity, risk_score, indicators, summary}`."""
        pol = policy or {}
        max_transfer_eth = float(pol.get("max_transfer_eth", 5.0))
        block_unlimited_approval = bool(pol.get("block_unlimited_approval", True))

        raw_data: dict[str, Any] = dict(raw_event.get("raw_data") or {})
        raw_type = str(
            raw_event.get("event_type")
            or raw_event.get("scenario")
            or raw_data.get("scenario")
            or "NORMAL_TRANSFER"
        ).strip().upper()
        value_eth = max(0.0, float(raw_event.get("value_eth", 0.0) or 0.0))
        token_symbol = str(raw_event.get("token_symbol", "ETH") or "ETH")
        from_address = str(raw_event.get("from_address", "") or "")
        to_address = str(raw_event.get("to_address", "") or "")
        spender = str(raw_data.get("spender") or "")

        # Optionally decode embedded calldata for extra signal
        calldata_hex = str(raw_data.get("calldata") or raw_event.get("calldata") or "")
        decoded_call = self._decoder.decode_calldata(calldata_hex) if calldata_hex else {}
        call_flags: dict[str, Any] = decoded_call.get("flags") or {}

        indicators: list[str] = []
        score = 8  # Baseline telemetry noise floor
        event_type = raw_type

        if raw_type == "WHALE_DRAIN":
            event_type = "WHALE_TRANSFER"
        elif event_type not in CANONICAL_EVENT_TYPES:
            event_type = "NORMAL_TRANSFER"

        # 1. Defensive / Guardian operational events (informational unless paired with threats)
        if event_type == "GUARDIAN_PAUSED" or raw_data.get("guardian_action"):
            event_type = "GUARDIAN_PAUSED"
            indicators.append("Authorized guardian defensive control event recorded on-chain")
            reason = str(raw_data.get("reason") or "Security guardrail pause")
            return {
                "event_type": "GUARDIAN_PAUSED",
                "severity": "INFO",
                "risk_score": 15,
                "indicators": indicators,
                "summary": f"Guardian protective state change executed on {to_address[:12] or 'vault'} ({reason})",
            }

        # 2. Unlimited ERC-20 approval detection
        allowance_val = _parse_int_safe(raw_data.get("allowance") or raw_data.get("value"))
        is_unlimited = (
            event_type == "UNLIMITED_APPROVAL"
            or bool(raw_data.get("is_unlimited_approval"))
            or bool(call_flags.get("is_unlimited_approval"))
            or allowance_val >= UNLIMITED_APPROVAL_THRESHOLD
        )
        if is_unlimited:
            event_type = "UNLIMITED_APPROVAL"
            base_approval_pts = 76 if block_unlimited_approval else 58
            score = max(score, base_approval_pts)
            indicators.append(
                f"Unlimited ERC-20 approval (MAX_UINT256) detected on {token_symbol}"
                + (" — violates block_unlimited_approval guardrail" if block_unlimited_approval else "")
            )
            if spender:
                indicators.append(f"Approved spender contract/EOA: {spender}")

        # 3. EIP-1967 Proxy implementation upgrade detection
        is_proxy_upgrade = (
            event_type == "PROXY_UPGRADE"
            or bool(raw_data.get("proxy_upgrade"))
            or bool(call_flags.get("proxy_upgrade"))
            or bool(raw_data.get("new_implementation"))
        )
        if is_proxy_upgrade:
            event_type = "PROXY_UPGRADE"
            score = max(score, 84)
            new_impl = str(raw_data.get("new_implementation") or raw_data.get("implementation") or "unknown")
            indicators.append(f"EIP-1967 proxy implementation upgrade targeting {new_impl[:14]}...")
            if raw_data.get("timelock_bypassed", True):
                score += 8
                indicators.append("Upgrade executed outside standard governance timelock window")

        # 4. Flash-loan / atomic multi-hop exploit signature
        is_flash_loan = (
            event_type == "FLASH_LOAN_ANOMALY"
            or bool(raw_data.get("flash_loan"))
            or int(raw_data.get("single_block_hops", 0) or 0) >= 3
        )
        if is_flash_loan:
            event_type = "FLASH_LOAN_ANOMALY"
            score = max(score, 84)
            hops = int(raw_data.get("single_block_hops", 4) or 4)
            indicators.append(f"Single-block flash-loan borrow/swap/repay loop ({hops} atomic hops)")
            oracle_dev_bps = int(raw_data.get("oracle_deviation_bps", 0) or 0)
            if oracle_dev_bps >= 150:
                score += 8
                indicators.append(f"Pool price oracle deviation spiked by {oracle_dev_bps} bps")

        # 5. Value vs guardrail max_transfer_eth & Vault drain pattern
        is_vault_outflow = (
            raw_type in ("WHALE_DRAIN", "VAULT_WITHDRAWAL")
            or bool(raw_data.get("vault_withdrawal"))
            or bool(call_flags.get("vault_withdrawal"))
            or float(raw_data.get("vault_drain_pct", 0.0) or 0.0) > 0.0
        )
        if value_eth > 0 and max_transfer_eth > 0 and value_eth > max_transfer_eth:
            ratio = value_eth / max_transfer_eth
            if ratio >= 3.0:
                val_pts = 74
            elif ratio >= 2.0:
                val_pts = 66
            else:
                val_pts = 54
            score = max(score, val_pts) + min(12, int((ratio - 1.0) * 6))
            indicators.append(
                f"Transfer value {value_eth:.2f} {token_symbol} exceeds policy ceiling "
                f"{max_transfer_eth:.2f} ETH ({ratio:.1f}x threshold)"
            )
            if event_type == "NORMAL_TRANSFER":
                event_type = "WHALE_TRANSFER"
        elif value_eth > 0 and max_transfer_eth > 0 and value_eth >= max_transfer_eth * 0.75:
            score = max(score, 38)
            indicators.append(
                f"Transfer value {value_eth:.2f} {token_symbol} approaching policy limit ({max_transfer_eth:.2f} ETH)"
            )

        vault_drain_pct = float(raw_data.get("vault_drain_pct", 0.0) or 0.0)
        if is_vault_outflow:
            if vault_drain_pct >= 50.0 or (value_eth > max_transfer_eth and raw_type == "WHALE_DRAIN"):
                score = max(score + 10, 86)
                indicators.append(
                    f"Vault drain signature detected ({vault_drain_pct:.0f}% of active vault liquidity)"
                    if vault_drain_pct > 0
                    else "Rapid high-value outflow from protected AegisGuardianVault"
                )
            elif event_type == "VAULT_WITHDRAWAL":
                score = max(score, 32 if value_eth <= max_transfer_eth else 72)
                indicators.append(f"Vault withdrawal of {value_eth:.2f} {token_symbol} observed")

        # 6. On-chain SuspiciousActivityFlagged score hint
        flagged_score = int(raw_data.get("severityScore", 0) or raw_data.get("severity_score", 0) or 0)
        if flagged_score > 0:
            score = max(score, min(100, flagged_score))
            indicators.append(f"On-chain SuspiciousActivityFlagged alert emitted with score {flagged_score}/100")

        # 7. Known suspicious spender / drainer address check
        suspicious_targets = [
            addr for addr in (from_address, to_address, spender) if _is_suspicious_address(addr)
        ]
        if suspicious_targets:
            score += 10
            indicators.append(
                f"Matched known suspicious/drainer address pattern ({suspicious_targets[0][:12]}...)"
            )

        if raw_data.get("is_unverified_contract"):
            score += 6
            indicators.append("Interacting contract bytecode is unverified on block explorer")

        # 8. Rapid burst velocity detection for same actor
        burst_count = self._record_and_count_burst(from_address)
        if burst_count >= 3 and event_type != "NORMAL_TRANSFER":
            score += min(15, (burst_count - 2) * 5)
            indicators.append(
                f"Rapid burst velocity: {burst_count} events from {from_address[:10]}... within "
                f"{int(self._burst_window_seconds)}s"
            )

        # Keep benign routine transfers firmly in LOW/INFO band
        if event_type == "NORMAL_TRANSFER" and not suspicious_targets and value_eth <= max_transfer_eth * 0.75:
            score = min(score, 18)
            if not indicators:
                indicators.append(
                    f"Routine {value_eth:.3f} {token_symbol} transfer within policy threshold ({max_transfer_eth:.2f} ETH)"
                )

        risk_score = max(0, min(100, int(round(score))))
        severity = _score_to_severity(risk_score)
        summary = self._build_summary(
            event_type=event_type,
            severity=severity,
            value_eth=value_eth,
            token_symbol=token_symbol,
            from_address=from_address,
            to_address=to_address,
            spender=spender,
            max_transfer_eth=max_transfer_eth,
            raw_data=raw_data,
        )

        return {
            "event_type": event_type,
            "severity": severity,
            "risk_score": risk_score,
            "indicators": indicators,
            "summary": summary,
        }

    def _build_summary(
        self,
        *,
        event_type: str,
        severity: str,
        value_eth: float,
        token_symbol: str,
        from_address: str,
        to_address: str,
        spender: str,
        max_transfer_eth: float,
        raw_data: dict[str, Any],
    ) -> str:
        from_short = f"{from_address[:10]}..." if len(from_address) > 12 else (from_address or "unknown")
        to_short = f"{to_address[:10]}..." if len(to_address) > 12 else (to_address or "vault")

        if event_type == "WHALE_TRANSFER":
            return (
                f"{severity} vault drain / whale transfer of {value_eth:.2f} {token_symbol} "
                f"from {from_short} to {to_short} exceeding {max_transfer_eth:.1f} ETH guardrail"
            )
        if event_type == "UNLIMITED_APPROVAL":
            target = spender or to_address
            target_short = f"{target[:12]}..." if len(target) > 14 else (target or "spender")
            return (
                f"Unlimited ERC-20 approval (MAX_UINT256) on {token_symbol} granted by "
                f"{from_short} to spender {target_short}"
            )
        if event_type == "FLASH_LOAN_ANOMALY":
            hops = int(raw_data.get("single_block_hops", 4) or 4)
            return (
                f"Flash-loan anomaly ({value_eth:.2f} {token_symbol}, {hops} atomic hops) "
                f"from {from_short} targeting {to_short}"
            )
        if event_type == "PROXY_UPGRADE":
            new_impl = str(raw_data.get("new_implementation") or raw_data.get("implementation") or to_short)
            impl_short = f"{new_impl[:12]}..." if len(new_impl) > 14 else new_impl
            return (
                f"Unscheduled EIP-1967 proxy upgrade on {to_short} initiated by {from_short} "
                f"pointing to {impl_short}"
            )
        if event_type == "VAULT_WITHDRAWAL":
            return (
                f"Vault withdrawal of {value_eth:.2f} {token_symbol} initiated by "
                f"{from_short} from {to_short}"
            )
        return (
            f"Standard {value_eth:.3f} {token_symbol} transfer from {from_short} to {to_short} "
            f"(within guardrail policy)"
        )
