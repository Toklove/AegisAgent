"""Async LangGraph node implementations for AegisAgent."""

from __future__ import annotations

import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from app.agent.llm import RiskAnalyzerLLM
from app.agent.state import AegisState
from app.config import settings

ADDRESS_RE = re.compile(r"0x[a-fA-F0-9]{40}")
ETH_AMOUNT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:eth|ether)", re.IGNORECASE)

TraceCallback = Callable[[dict[str, Any]], Awaitable[None]]
TxCallback = Callable[[dict[str, Any]], Awaitable[None]]


@dataclass
class AgentDependencies:
    """Injected runtime services used by LangGraph nodes."""

    web3_client: Any
    llm: RiskAnalyzerLLM
    emit_trace: TraceCallback | None = None
    emit_tx: TxCallback | None = None


async def _record_step(
    state: AegisState,
    *,
    node: str,
    status: str,
    start_ts: float,
    summary: str,
    details: dict[str, Any],
    deps: AgentDependencies,
) -> list[dict[str, Any]]:
    duration_ms = max(1, int((time.perf_counter() - start_ts) * 1000))
    step = {
        "node": node,
        "status": status,
        "duration_ms": duration_ms,
        "summary": summary,
        "details": details,
    }
    updated_trace = list(state.get("trace") or [])
    updated_trace.append(step)
    if deps.emit_trace is not None:
        try:
            await deps.emit_trace({"run_id": state.get("run_id", ""), "step": step})
        except Exception:
            pass
    return updated_trace


async def monitor_ingest_node(state: AegisState, deps: AgentDependencies) -> AegisState:
    """Node 1: Normalize incoming on-chain event or natural-language operator prompt."""
    t0 = time.perf_counter()
    event = state.get("event")
    prompt = (state.get("prompt") or "").strip()

    target_address: str | None = state.get("target_address")
    amount_eth: float = float(state.get("action_amount_eth") or 0.0)

    if event:
        event_type = str(event.get("event_type", "UNKNOWN"))
        value_eth = float(event.get("value_eth", 0.0))
        from_addr = str(event.get("from_address", ""))
        to_addr = str(event.get("to_address", ""))
        raw_data = event.get("raw_data") or {}
        if not prompt:
            prompt = (
                f"Analyze {event.get('severity', 'MEDIUM')} {event_type} "
                f"({value_eth:.2f} {event.get('token_symbol', 'ETH')}) "
                f"from {from_addr} to {to_addr}"
            )
        target_address = str(raw_data.get("spender") or from_addr or to_addr or settings.VAULT_CONTRACT_ADDRESS)
        amount_eth = value_eth
        summary = (
            f"Ingested {event_type} event ({value_eth:.2f} {event.get('token_symbol', 'ETH')}) "
            f"at block {event.get('block_number', 0)}"
        )
        details = {
            "trigger_type": state.get("trigger_type", "event"),
            "event_id": event.get("id"),
            "event_type": event_type,
            "target_address": target_address,
            "value_eth": value_eth,
        }
    else:
        found_addrs = ADDRESS_RE.findall(prompt)
        target_address = found_addrs[0] if found_addrs else settings.VAULT_CONTRACT_ADDRESS
        amount_match = ETH_AMOUNT_RE.search(prompt)
        if amount_match:
            amount_eth = float(amount_match.group(1))
        summary = (
            f"Parsed operator prompt targeting {target_address[:12]}..."
            + (f" ({amount_eth:.2f} ETH)" if amount_eth > 0 else "")
        )
        details = {
            "trigger_type": state.get("trigger_type", "chat"),
            "extracted_addresses": found_addrs,
            "target_address": target_address,
            "action_amount_eth": amount_eth,
        }

    trace = await _record_step(
        state,
        node="monitor_ingest",
        status="completed",
        start_ts=t0,
        summary=summary,
        details=details,
        deps=deps,
    )
    return {
        "prompt": prompt,
        "target_address": target_address,
        "action_amount_eth": amount_eth,
        "trace": trace,
    }


async def onchain_enrich_node(state: AegisState, deps: AgentDependencies) -> AegisState:
    """Node 2: Enrich context with live/simulated chain state and target address intel."""
    t0 = time.perf_counter()
    target = state.get("target_address") or settings.VAULT_CONTRACT_ADDRESS

    testnet_status: dict[str, Any] = {}
    address_intel: dict[str, Any] = {}
    error_note: str | None = None

    try:
        testnet_status = await deps.web3_client.get_status()
        address_intel = await deps.web3_client.inspect_address(target)
    except Exception as exc:
        error_note = str(exc)

    enrichment = {
        "inspected_address": target,
        "testnet_status": testnet_status,
        "address_intel": address_intel,
    }
    if error_note:
        enrichment["error"] = error_note

    vault_paused = testnet_status.get("vault_paused", False)
    vault_bal = float(testnet_status.get("vault_balance_eth", 0.0))
    hints = address_intel.get("risk_hints") or []
    summary = (
        f"Enriched {target[:12]}... (contract={address_intel.get('is_contract', False)}, "
        f"balance={float(address_intel.get('balance_eth', 0.0)):.3f} ETH); "
        f"vault balance={vault_bal:.2f} ETH, paused={vault_paused}"
    )
    details = {
        "inspected_address": target,
        "is_contract": address_intel.get("is_contract", False),
        "code_size": address_intel.get("code_size", 0),
        "tx_count": address_intel.get("tx_count", 0),
        "risk_hints": hints,
        "vault_paused": vault_paused,
        "vault_balance_eth": vault_bal,
        "execution_mode": testnet_status.get("execution_mode", "SIMULATED"),
    }

    trace = await _record_step(
        state,
        node="onchain_enrich",
        status="completed" if not error_note else "failed",
        start_ts=t0,
        summary=summary if not error_note else f"Enrichment warning: {error_note}",
        details=details,
        deps=deps,
    )
    return {"chain_enrichment": enrichment, "trace": trace}


async def risk_analyzer_node(state: AegisState, deps: AgentDependencies) -> AegisState:
    """Node 3: Score threat (0-100), classify category, and recommend protective action."""
    t0 = time.perf_counter()
    analysis = await deps.llm.analyze(
        prompt=state.get("prompt", ""),
        event=state.get("event"),
        chain_enrichment=state.get("chain_enrichment") or {},
        policy=state.get("policy") or {},
    )

    risk_score = int(analysis["risk_score"])
    threat_category = str(analysis["threat_category"])
    recommended_action = str(analysis["recommended_action"])
    assistant_message = str(analysis["assistant_message"])
    confidence = float(analysis["confidence"])
    evidence = list(analysis["evidence"])
    provider = str(analysis["provider"])

    summary = (
        f"Scored {risk_score}/100 ({threat_category}) -> recommended {recommended_action}"
    )
    details = {
        "risk_score": risk_score,
        "threat_category": threat_category,
        "recommended_action": recommended_action,
        "confidence": confidence,
        "provider": provider,
        "evidence": evidence,
    }

    trace = await _record_step(
        state,
        node="risk_analyzer",
        status="completed",
        start_ts=t0,
        summary=summary,
        details=details,
        deps=deps,
    )
    return {
        "risk_score": risk_score,
        "threat_category": threat_category,
        "risk_reasoning": "; ".join(evidence) if evidence else assistant_message,
        "recommended_action": recommended_action,
        "assistant_message": assistant_message,
        "confidence": confidence,
        "evidence": evidence,
        "llm_provider": provider,
        "trace": trace,
    }


async def policy_guard_node(state: AegisState, deps: AgentDependencies) -> AegisState:
    """Node 4: Enforce active GuardrailPolicy thresholds and allowed actions."""
    t0 = time.perf_counter()
    policy = state.get("policy") or {}
    event = state.get("event") or {}

    risk_score = int(state.get("risk_score", 0))
    recommended_action = str(state.get("recommended_action", "NONE"))
    override = state.get("auto_execute_override")

    enabled = bool(policy.get("enabled", True))
    max_transfer_eth = float(policy.get("max_transfer_eth", 5.0))
    block_unlimited = bool(policy.get("block_unlimited_approval", True))
    auto_pause_threshold = int(policy.get("auto_pause_threshold", 90))
    hitl_threshold = int(policy.get("hitl_threshold", 65))
    auto_execute = bool(policy.get("auto_execute", False))
    allowed_actions = list(
        policy.get("allowed_actions")
        or ["PAUSE_VAULT", "REVOKE_APPROVAL", "EMERGENCY_RESCUE"]
    )
    policy_name = str(policy.get("name", "Default Guardrail Policy"))

    event_type = str(event.get("event_type", "")).upper()
    value_eth = float(event.get("value_eth", 0.0))

    reason = ""
    if recommended_action in ("NONE", "MONITOR_ONLY"):
        decision = "LOG_ONLY"
        reason = "No active on-chain remediation required"
    elif not enabled:
        decision = "LOG_ONLY"
        reason = f"Policy '{policy_name}' is disabled; logging only"
    elif allowed_actions and recommended_action not in allowed_actions:
        decision = "BLOCKED"
        reason = f"Action {recommended_action} is not permitted by '{policy_name}'"
    elif override is True:
        decision = "AUTO_EXECUTE"
        reason = "Operator auto_execute_override=true authorized autonomous execution"
    elif override is False:
        decision = "REQUIRE_APPROVAL"
        reason = "Operator auto_execute_override=false enforced HITL approval"
    elif auto_execute and risk_score >= auto_pause_threshold:
        decision = "AUTO_EXECUTE"
        reason = (
            f"Risk {risk_score} >= auto_pause_threshold ({auto_pause_threshold}) "
            f"with auto_execute=true"
        )
    elif risk_score >= hitl_threshold:
        decision = "REQUIRE_APPROVAL"
        reason = (
            f"Risk {risk_score} >= hitl_threshold ({hitl_threshold}); "
            f"routing to HITL approval"
        )
    elif block_unlimited and event_type == "UNLIMITED_APPROVAL":
        decision = "REQUIRE_APPROVAL"
        reason = "Unlimited ERC-20 approval triggered block_unlimited_approval guardrail"
    elif value_eth > max_transfer_eth:
        decision = "REQUIRE_APPROVAL"
        reason = f"Value {value_eth:.2f} ETH exceeds max_transfer_eth ({max_transfer_eth:.2f})"
    else:
        decision = "LOG_ONLY"
        reason = f"Risk {risk_score} below HITL threshold ({hitl_threshold})"

    approval_status = "COMPLETED" if decision in ("LOG_ONLY", "BLOCKED") else state.get(
        "approval_status", "PENDING"
    )
    simulation_summary = (
        "No transaction simulation required (policy decision: " + decision + ")."
        if decision in ("LOG_ONLY", "BLOCKED")
        else state.get("simulation_summary", "")
    )

    summary = f"Evaluated '{policy_name}' -> {decision} ({reason})"
    details = {
        "policy_id": policy.get("id", "default"),
        "policy_decision": decision,
        "risk_score": risk_score,
        "auto_pause_threshold": auto_pause_threshold,
        "hitl_threshold": hitl_threshold,
        "auto_execute": auto_execute,
        "auto_execute_override": override,
        "allowed_actions": allowed_actions,
    }

    trace = await _record_step(
        state,
        node="policy_guard",
        status="completed",
        start_ts=t0,
        summary=summary,
        details=details,
        deps=deps,
    )
    return {
        "policy_decision": decision,
        "approval_status": approval_status,
        "simulation_ok": True,
        "simulation_summary": simulation_summary,
        "trace": trace,
    }


async def tx_simulator_node(state: AegisState, deps: AgentDependencies) -> AegisState:
    """Node 5: Run eth_call dry-run simulation via web3_client before execution or HITL."""
    t0 = time.perf_counter()
    action = str(state.get("recommended_action", "PAUSE_VAULT"))
    amount_eth = float(state.get("action_amount_eth") or 0.0)
    reason = str(state.get("threat_category", "AegisAgent defensive mitigation"))
    target_address = state.get("target_address")

    try:
        sim = await deps.web3_client.simulate_action(
            action=action,
            amount_eth=amount_eth,
            reason=reason,
            target_address=target_address,
        )
        sim_ok = bool(sim.get("ok", True))
        sim_summary = str(
            sim.get("summary")
            or f"Simulated {action} (est. gas {sim.get('estimated_gas', 45000)})"
        )
    except Exception as exc:
        sim = {"ok": False, "warnings": [str(exc)], "summary": f"Simulation error: {exc}"}
        sim_ok = False
        sim_summary = f"Simulation failed for {action}: {exc}"

    step_status = "completed" if sim_ok else "failed"
    summary = f"Simulated {action}: {'OK' if sim_ok else 'FAILED'} — {sim_summary}"
    details = {
        "action": action,
        "ok": sim_ok,
        "estimated_gas": sim.get("estimated_gas", 0),
        "gas_cost_eth": sim.get("gas_cost_eth", 0.0),
        "warnings": sim.get("warnings", []),
    }

    trace = await _record_step(
        state,
        node="tx_simulator",
        status=step_status,
        start_ts=t0,
        summary=summary,
        details=details,
        deps=deps,
    )
    return {
        "simulation_ok": sim_ok,
        "simulation_summary": sim_summary,
        "simulation_data": sim,
        "trace": trace,
    }


async def hitl_gate_node(state: AegisState, deps: AgentDependencies) -> AegisState:
    """Node 6: Pause for human approval when required, or pass through to execution."""
    t0 = time.perf_counter()
    sim_ok = bool(state.get("simulation_ok", False))
    policy_decision = str(state.get("policy_decision", "LOG_ONLY"))
    current_approval = str(state.get("approval_status", "PENDING"))
    action = str(state.get("recommended_action", "NONE"))

    if not sim_ok:
        approval_status = "FAILED"
        step_status = "failed"
        summary = f"Blocked {action} at HITL gate because pre-flight simulation failed"
    elif policy_decision == "REQUIRE_APPROVAL" and current_approval != "APPROVED":
        approval_status = "PENDING_APPROVAL"
        step_status = "waiting"
        summary = f"Paused workflow awaiting human approval for {action}"
    elif policy_decision == "AUTO_EXECUTE" or current_approval == "APPROVED":
        approval_status = "APPROVED"
        step_status = "completed"
        summary = (
            f"Human approval confirmed for {action}; dispatching to executor"
            if current_approval == "APPROVED"
            else f"Policy AUTO_EXECUTE cleared HITL gate for {action}"
        )
    else:
        approval_status = "COMPLETED"
        step_status = "skipped"
        summary = f"Skipped HITL gate (decision={policy_decision})"

    trace = await _record_step(
        state,
        node="hitl_gate",
        status=step_status,
        start_ts=t0,
        summary=summary,
        details={
            "policy_decision": policy_decision,
            "approval_status": approval_status,
            "simulation_ok": sim_ok,
        },
        deps=deps,
    )
    return {"approval_status": approval_status, "trace": trace}


async def testnet_executor_node(state: AegisState, deps: AgentDependencies) -> AegisState:
    """Node 7: Execute protective transaction on testnet (or dry-run simulator)."""
    t0 = time.perf_counter()
    action = str(state.get("recommended_action", "PAUSE_VAULT"))
    amount_eth = float(state.get("action_amount_eth") or 0.0)
    reason = str(state.get("threat_category", "AegisAgent mitigation"))
    target_address = state.get("target_address")
    resumed = bool(state.get("resumed_from_hitl", False))

    try:
        receipt = await deps.web3_client.execute_action(
            action=action,
            amount_eth=amount_eth,
            reason=reason,
            target_address=target_address,
        )
        ok = bool(receipt.get("ok", True))
        tx_hash = receipt.get("tx_hash")
        tx_mode = receipt.get("mode", "SIMULATED")
        final_status = ("APPROVED" if resumed else "COMPLETED") if ok else "FAILED"
        step_status = "completed" if ok else "failed"
        summary = (
            f"Executed {action} ({tx_mode}) tx {str(tx_hash)[:14]}..."
            if ok
            else f"Execution failed for {action}: {receipt.get('summary', 'unknown error')}"
        )
        if deps.emit_tx is not None and ok:
            try:
                await deps.emit_tx(
                    {
                        "run_id": state.get("run_id", ""),
                        "action": action,
                        **receipt,
                    }
                )
            except Exception:
                pass
    except Exception as exc:
        receipt = {"ok": False, "summary": str(exc)}
        tx_hash = None
        tx_mode = None
        final_status = "FAILED"
        step_status = "failed"
        summary = f"Testnet execution error for {action}: {exc}"

    trace = await _record_step(
        state,
        node="testnet_executor",
        status=step_status,
        start_ts=t0,
        summary=summary,
        details={
            "action": action,
            "tx_hash": tx_hash,
            "tx_mode": tx_mode,
            "gas_used": receipt.get("gas_used", 0),
            "vault_paused": receipt.get("vault_paused"),
        },
        deps=deps,
    )
    return {
        "tx_hash": tx_hash,
        "tx_mode": tx_mode,
        "tx_receipt": receipt,
        "approval_status": final_status,
        "trace": trace,
    }
