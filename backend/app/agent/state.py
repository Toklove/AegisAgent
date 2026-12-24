"""Typed state schema for the AegisAgent LangGraph StateGraph."""

from __future__ import annotations

from typing import Any, TypedDict


class AegisState(TypedDict, total=False):
    run_id: str
    trigger_type: str
    event: dict[str, Any] | None
    prompt: str
    policy: dict[str, Any]
    chain_enrichment: dict[str, Any]
    risk_score: int
    threat_category: str
    risk_reasoning: str
    recommended_action: str
    policy_decision: str
    simulation_ok: bool
    simulation_summary: str
    simulation_data: dict[str, Any]
    approval_status: str
    tx_hash: str | None
    tx_mode: str | None
    tx_receipt: dict[str, Any] | None
    assistant_message: str
    trace: list[dict[str, Any]]
    auto_execute_override: bool | None
    # Internal working fields
    target_address: str | None
    action_amount_eth: float
    confidence: float
    evidence: list[str]
    llm_provider: str
    resumed_from_hitl: bool
