"""LLM risk analyzer with OpenAI/Anthropic/Gemini support and heuristic fallback."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from app.config import Settings, settings as default_settings

logger = logging.getLogger(__name__)

VALID_ACTIONS = {
    "PAUSE_VAULT",
    "REVOKE_APPROVAL",
    "EMERGENCY_RESCUE",
    "MONITOR_ONLY",
    "NONE",
}

SYSTEM_PROMPT = """You are AegisAgent, an autonomous EVM on-chain security guardian.
Analyze the incoming on-chain event or operator request along with enriched blockchain telemetry
and guardrail policy thresholds.

Return ONLY valid JSON with these exact keys:
{
  "risk_score": <integer 0-100>,
  "threat_category": "<concise category string>",
  "recommended_action": "<PAUSE_VAULT | REVOKE_APPROVAL | EMERGENCY_RESCUE | MONITOR_ONLY | NONE>",
  "assistant_message": "<2-3 sentence expert security summary with actionable context>",
  "confidence": <float 0.0-1.0>,
  "evidence": ["<short factual bullet 1>", "<short factual bullet 2>"]
}
Never include markdown code fences or extra commentary outside the JSON object."""


def _extract_json_object(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        cleaned = cleaned[start : end + 1]
    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError("LLM response did not decode to a JSON object")
    return data


class RiskAnalyzerLLM:
    """Routes security risk analysis to configured LLM provider or deterministic heuristic engine."""

    def __init__(self, app_settings: Settings | None = None) -> None:
        self.settings = app_settings or default_settings

    @property
    def active_provider(self) -> str:
        return self.settings.resolved_llm_provider()

    async def analyze(
        self,
        *,
        prompt: str,
        event: dict[str, Any] | None,
        chain_enrichment: dict[str, Any],
        policy: dict[str, Any],
    ) -> dict[str, Any]:
        provider = self.active_provider
        if provider != "heuristic":
            try:
                result = await self._invoke_llm(
                    provider=provider,
                    prompt=prompt,
                    event=event,
                    chain_enrichment=chain_enrichment,
                    policy=policy,
                )
                return self._normalize_result(result, provider=provider)
            except Exception as exc:
                logger.warning(
                    "LLM provider '%s' failed (%s); falling back to heuristic security reasoner",
                    provider,
                    exc,
                )

        heuristic = self._heuristic_analyze(
            prompt=prompt,
            event=event,
            chain_enrichment=chain_enrichment,
            policy=policy,
        )
        return self._normalize_result(heuristic, provider="heuristic")

    async def _invoke_llm(
        self,
        *,
        provider: str,
        prompt: str,
        event: dict[str, Any] | None,
        chain_enrichment: dict[str, Any],
        policy: dict[str, Any],
    ) -> dict[str, Any]:
        from langchain_core.messages import HumanMessage, SystemMessage

        model: Any = None
        if provider == "openai":
            from langchain_openai import ChatOpenAI

            model = ChatOpenAI(
                model=self.settings.OPENAI_MODEL,
                api_key=self.settings.OPENAI_API_KEY,
                temperature=0.1,
                timeout=20,
            )
        elif provider == "anthropic":
            from langchain_anthropic import ChatAnthropic

            model = ChatAnthropic(
                model=self.settings.ANTHROPIC_MODEL,
                api_key=self.settings.ANTHROPIC_API_KEY,
                temperature=0.1,
                timeout=20,
            )
        elif provider == "gemini":
            from langchain_google_genai import ChatGoogleGenerativeAI

            model = ChatGoogleGenerativeAI(
                model=self.settings.GEMINI_MODEL,
                google_api_key=self.settings.GEMINI_API_KEY,
                temperature=0.1,
            )
        else:
            raise ValueError(f"Unsupported LLM provider: {provider}")

        payload = {
            "operator_prompt": prompt,
            "onchain_event": event,
            "chain_enrichment": chain_enrichment,
            "active_policy": policy,
        }
        messages = [
            SystemMessage(content=SYSTEM_PROMPT),
            HumanMessage(content=json.dumps(payload, default=str)),
        ]
        response = await model.ainvoke(messages)
        content = response.content if isinstance(response.content, str) else str(response.content)
        return _extract_json_object(content)

    def _normalize_result(self, raw: dict[str, Any], *, provider: str) -> dict[str, Any]:
        score = int(max(0, min(100, int(raw.get("risk_score", 25)))))
        action = str(raw.get("recommended_action", "MONITOR_ONLY")).upper()
        if action not in VALID_ACTIONS:
            action = "MONITOR_ONLY"
        confidence = float(raw.get("confidence", 0.85))
        confidence = round(max(0.0, min(1.0, confidence)), 2)
        evidence_raw = raw.get("evidence") or []
        evidence = [str(item) for item in evidence_raw] if isinstance(evidence_raw, list) else []
        return {
            "risk_score": score,
            "threat_category": str(raw.get("threat_category", "On-Chain Telemetry Analysis")),
            "recommended_action": action,
            "assistant_message": str(
                raw.get("assistant_message", "Completed on-chain security assessment.")
            ),
            "confidence": confidence,
            "evidence": evidence,
            "provider": provider,
        }

    def _heuristic_analyze(
        self,
        *,
        prompt: str,
        event: dict[str, Any] | None,
        chain_enrichment: dict[str, Any],
        policy: dict[str, Any],
    ) -> dict[str, Any]:
        max_eth = float(policy.get("max_transfer_eth", 5.0))
        block_unlimited = bool(policy.get("block_unlimited_approval", True))
        address_intel = chain_enrichment.get("address_intel") or {}
        testnet = chain_enrichment.get("testnet_status") or {}
        risk_hints: list[str] = list(address_intel.get("risk_hints") or [])
        vault_balance = float(testnet.get("vault_balance_eth", 0.0))
        vault_paused = bool(testnet.get("vault_paused", False))
        chain_name = str(testnet.get("chain_name", self.settings.CHAIN_NAME))

        evidence: list[str] = []
        if risk_hints:
            evidence.append(f"On-chain address risk hints: {', '.join(risk_hints)}")

        # Branch 1: Event-driven security analysis
        if event:
            event_type = str(event.get("event_type", "NORMAL_TRANSFER")).upper()
            value_eth = float(event.get("value_eth", 0.0))
            base_score = int(event.get("risk_score", 20))
            token = str(event.get("token_symbol", "ETH"))
            from_addr = str(event.get("from_address", "unknown"))
            to_addr = str(event.get("to_address", "unknown"))
            raw_data = event.get("raw_data") or {}
            indicators = list(raw_data.get("anomaly_indicators") or [])

            if indicators:
                evidence.append(f"Detector indicators: {', '.join(str(i) for i in indicators)}")

            if event_type in ("WHALE_TRANSFER", "WHALE_DRAIN", "VAULT_WITHDRAWAL"):
                ratio = (value_eth / max_eth) if max_eth > 0 else 1.0
                if value_eth >= max_eth or base_score >= 70:
                    score = max(base_score, min(97, int(76 + min(ratio, 4.0) * 5)))
                    evidence.extend(
                        [
                            f"Transfer value {value_eth:.2f} {token} exceeds guardrail limit ({max_eth:.2f} ETH)",
                            f"Caller {from_addr[:10]}... targeting {to_addr[:10]}... on {chain_name}",
                        ]
                    )
                    return {
                        "risk_score": score,
                        "threat_category": "Vault Drain Attempt",
                        "recommended_action": "PAUSE_VAULT",
                        "assistant_message": (
                            f"High-risk vault outflow detected ({value_eth:.2f} {token} from "
                            f"{from_addr[:10]}...), exceeding the {max_eth:.2f} ETH policy ceiling "
                            f"by {ratio:.1f}x. Recommending immediate `PAUSE_VAULT` to halt "
                            f"potential asset drain on {chain_name}."
                        ),
                        "confidence": 0.94,
                        "evidence": evidence,
                    }
                evidence.append(
                    f"Withdrawal of {value_eth:.2f} {token} is within the {max_eth:.2f} ETH policy limit"
                )
                return {
                    "risk_score": min(base_score, 42),
                    "threat_category": "Standard Vault Withdrawal",
                    "recommended_action": "MONITOR_ONLY",
                    "assistant_message": (
                        f"Observed {value_eth:.2f} {token} vault withdrawal from {from_addr[:10]}... "
                        f"within configured guardrail limits ({max_eth:.2f} ETH). Continuing passive monitoring."
                    ),
                    "confidence": 0.87,
                    "evidence": evidence,
                }

            if event_type == "UNLIMITED_APPROVAL":
                score = max(base_score, 85 if block_unlimited else 68)
                spender = str(raw_data.get("spender", to_addr))
                evidence.extend(
                    [
                        f"MAX_UINT256 ERC-20 allowance granted on {token}",
                        f"Spender {spender[:12]}... flagged under unlimited-approval shield",
                    ]
                )
                return {
                    "risk_score": score,
                    "threat_category": "Unlimited ERC-20 Approval",
                    "recommended_action": "REVOKE_APPROVAL",
                    "assistant_message": (
                        f"Unlimited ERC-20 approval (`MAX_UINT256`) detected on {token} from "
                        f"{from_addr[:10]}... to spender {spender[:12]}.... Recommending "
                        f"`REVOKE_APPROVAL` to reset allowance to 0 and neutralize drainer exposure."
                    ),
                    "confidence": 0.92,
                    "evidence": evidence,
                }

            if event_type == "FLASH_LOAN_ANOMALY":
                score = max(base_score, 93)
                evidence.extend(
                    [
                        f"Single-block borrow/repay pattern involving {value_eth:.2f} {token}",
                        "High-probability price oracle manipulation or reentrancy vector",
                    ]
                )
                return {
                    "risk_score": score,
                    "threat_category": "Flash Loan Exploit Vector",
                    "recommended_action": "PAUSE_VAULT",
                    "assistant_message": (
                        f"CRITICAL flash-loan anomaly ({value_eth:.2f} {token}) detected from "
                        f"{from_addr[:10]}... targeting {to_addr[:10]}.... Recommending immediate "
                        f"`PAUSE_VAULT` to block follow-on liquidity extraction."
                    ),
                    "confidence": 0.95,
                    "evidence": evidence,
                }

            if event_type == "PROXY_UPGRADE":
                score = max(base_score, 91)
                evidence.extend(
                    [
                        "EIP-1967 implementation slot change detected outside governance timelock",
                        f"Initiator {from_addr[:10]}... modified contract proxy state",
                    ]
                )
                return {
                    "risk_score": score,
                    "threat_category": "Unauthorized Proxy Upgrade",
                    "recommended_action": "EMERGENCY_RESCUE",
                    "assistant_message": (
                        f"CRITICAL proxy implementation upgrade detected on {to_addr[:10]}... "
                        f"from {from_addr[:10]}.... Recommending `EMERGENCY_RESCUE` to safeguard "
                        f"vault liquidity ({vault_balance:.2f} ETH) before malicious bytecode executes."
                    ),
                    "confidence": 0.91,
                    "evidence": evidence,
                }

            # NORMAL_TRANSFER, GUARDIAN_PAUSED, or low-risk event
            score = min(max(base_score, 8), 35)
            evidence.append(
                f"Event {event_type} ({value_eth:.2f} {token}) shows no policy violation"
            )
            return {
                "risk_score": score,
                "threat_category": "Routine On-Chain Activity",
                "recommended_action": "NONE",
                "assistant_message": (
                    f"Event `{event_type}` ({value_eth:.2f} {token} from {from_addr[:10]}...) "
                    f"scored {score}/100 with no guardrail breaches. Logged for audit telemetry."
                ),
                "confidence": 0.93,
                "evidence": evidence,
            }

        # Branch 2: Natural-language operator prompt analysis
        lower = prompt.lower()
        target_addr = chain_enrichment.get("inspected_address") or testnet.get("vault_address", "")

        if any(k in lower for k in ("rescue", "sweep", "evacuate", "emergency rescue")):
            evidence.append("Operator requested emergency asset rescue procedure")
            return {
                "risk_score": 90,
                "threat_category": "Emergency Asset Rescue",
                "recommended_action": "EMERGENCY_RESCUE",
                "assistant_message": (
                    f"Operator initiated emergency rescue assessment for vault ({vault_balance:.2f} ETH "
                    f"on {chain_name}). Prepared `EMERGENCY_RESCUE` transaction simulation and "
                    f"guardrail verification."
                ),
                "confidence": 0.92,
                "evidence": evidence,
            }

        if any(k in lower for k in ("revoke", "allowance", "unlimited approval", "drainer")):
            evidence.append("Operator flagged ERC-20 allowance revocation or approval risk")
            return {
                "risk_score": 82,
                "threat_category": "ERC-20 Allowance Remediation",
                "recommended_action": "REVOKE_APPROVAL",
                "assistant_message": (
                    f"Evaluated ERC-20 approval exposure for {target_addr[:12]}... on {chain_name}. "
                    f"Recommending `REVOKE_APPROVAL` to zero out risky spender allowances."
                ),
                "confidence": 0.90,
                "evidence": evidence,
            }

        if any(
            k in lower
            for k in (
                "pause",
                "freeze",
                "lock vault",
                "halt",
                "stop drain",
                "flash loan",
                "exploit",
                "attack",
                "reentrancy",
                "hack",
                "drain",
            )
        ):
            score = 88 if any(k in lower for k in ("exploit", "attack", "drain", "flash loan", "hack")) else 78
            evidence.extend(
                [
                    "Prompt indicates active threat or explicit guardian pause request",
                    f"Vault state on {chain_name}: paused={vault_paused}, balance={vault_balance:.2f} ETH",
                ]
            )
            return {
                "risk_score": score,
                "threat_category": "Guardian Vault Protection",
                "recommended_action": "PAUSE_VAULT",
                "assistant_message": (
                    f"Assessed protective pause directive on {chain_name} (vault balance "
                    f"{vault_balance:.2f} ETH, currently {'paused' if vault_paused else 'active'}). "
                    f"Recommending `PAUSE_VAULT` with pre-execution `eth_call` simulation."
                ),
                "confidence": 0.91,
                "evidence": evidence,
            }

        if any(k in lower for k in ("proxy", "upgrade", "implementation")):
            evidence.append("Operator requested proxy upgrade threat inspection")
            return {
                "risk_score": 84,
                "threat_category": "Proxy Upgrade Risk Assessment",
                "recommended_action": "PAUSE_VAULT",
                "assistant_message": (
                    f"Analyzed proxy upgrade risk for {target_addr[:12]}... on {chain_name}. "
                    f"Recommending precautionary `PAUSE_VAULT` pending governance verification."
                ),
                "confidence": 0.88,
                "evidence": evidence,
            }

        # Default: Informational inspection / security posture report
        intel_balance = float(address_intel.get("balance_eth", vault_balance))
        is_contract = bool(address_intel.get("is_contract", True))
        score = 52 if risk_hints else 18
        action = "MONITOR_ONLY" if risk_hints else "NONE"
        evidence.extend(
            [
                f"Inspected {target_addr[:12]}... (contract={is_contract}, balance={intel_balance:.3f} ETH)",
                f"Vault status: paused={vault_paused}, balance={vault_balance:.2f} ETH on {chain_name}",
            ]
        )
        return {
            "risk_score": score,
            "threat_category": "Security Posture Inspection",
            "recommended_action": action,
            "assistant_message": (
                f"Inspected {target_addr[:12]}... on {chain_name}: balance {intel_balance:.3f} ETH, "
                f"{'smart contract' if is_contract else 'EOA'}. Aegis Primary Vault holds "
                f"{vault_balance:.2f} ETH and is currently {'PAUSED' if vault_paused else 'ACTIVE'}. "
                f"{'Flagged minor risk hints — continuing monitoring.' if risk_hints else 'No immediate defensive action required.'}"
            ),
            "confidence": 0.89,
            "evidence": evidence,
        }
