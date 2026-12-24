"""Pydantic v2 request and response schemas matching API_CONTRACT.md."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.models import (
    AgentRunORM,
    GuardrailPolicyORM,
    OnChainEventORM,
    WatchlistItemORM,
)


def format_iso(dt: datetime | None) -> str:
    if dt is None:
        return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


# --- Domain Models ---


class WatchlistItem(BaseModel):
    id: str
    label: str
    address: str
    kind: Literal["vault", "wallet", "token", "protocol"]
    chain_id: int
    active: bool
    created_at: str


class WatchlistCreateRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=120)
    address: str = Field(..., min_length=4, max_length=66)
    kind: Literal["vault", "wallet", "token", "protocol"] = "vault"
    chain_id: int | None = None


class DeleteResponse(BaseModel):
    deleted: bool = True
    id: str


class OnChainEvent(BaseModel):
    id: str
    tx_hash: str
    block_number: int
    chain_id: int
    event_type: str
    severity: Literal["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"]
    from_address: str
    to_address: str
    value_eth: float
    token_symbol: str
    summary: str
    raw_data: dict[str, Any] = Field(default_factory=dict)
    source: Literal["rpc", "simulator", "user_trigger"]
    risk_score: int
    status: Literal["DETECTED", "ANALYZING", "MITIGATED", "PENDING_APPROVAL", "DISMISSED"]
    created_at: str


class InjectEventRequest(BaseModel):
    scenario: Literal[
        "WHALE_DRAIN",
        "UNLIMITED_APPROVAL",
        "FLASH_LOAN_ANOMALY",
        "PROXY_UPGRADE",
        "NORMAL_TRANSFER",
    ]
    value_eth: float | None = None
    from_address: str | None = None


class TraceStep(BaseModel):
    node: Literal[
        "monitor_ingest",
        "onchain_enrich",
        "risk_analyzer",
        "policy_guard",
        "tx_simulator",
        "hitl_gate",
        "testnet_executor",
    ]
    status: Literal["completed", "waiting", "skipped", "failed"]
    duration_ms: int
    summary: str
    details: dict[str, Any] = Field(default_factory=dict)


class AgentRun(BaseModel):
    id: str
    trigger_type: Literal["event", "chat", "testnet_action"]
    event_id: str | None = None
    prompt: str
    risk_score: int
    threat_category: str
    recommended_action: Literal[
        "PAUSE_VAULT",
        "REVOKE_APPROVAL",
        "EMERGENCY_RESCUE",
        "MONITOR_ONLY",
        "NONE",
    ]
    policy_decision: Literal["AUTO_EXECUTE", "REQUIRE_APPROVAL", "LOG_ONLY", "BLOCKED"]
    simulation_ok: bool
    simulation_summary: str
    status: Literal["COMPLETED", "PENDING_APPROVAL", "APPROVED", "REJECTED", "FAILED"]
    assistant_message: str
    tx_hash: str | None = None
    tx_mode: Literal["ONCHAIN", "SIMULATED"] | None = None
    trace: list[TraceStep] = Field(default_factory=list)
    created_at: str
    updated_at: str


class InjectEventResponse(BaseModel):
    event: OnChainEvent
    agent_run: AgentRun


class AgentRunRequest(BaseModel):
    prompt: str = Field(..., min_length=1)
    event_id: str | None = None
    auto_execute_override: bool | None = None


class ApprovalActionRequest(BaseModel):
    note: str | None = None


class GuardrailPolicy(BaseModel):
    id: str
    name: str
    description: str
    enabled: bool
    max_transfer_eth: float
    block_unlimited_approval: bool
    auto_pause_threshold: int
    hitl_threshold: int
    auto_execute: bool
    allowed_actions: list[str]


class GuardrailPolicyPatchRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    enabled: bool | None = None
    max_transfer_eth: float | None = Field(default=None, ge=0.0)
    block_unlimited_approval: bool | None = None
    auto_pause_threshold: int | None = Field(default=None, ge=0, le=100)
    hitl_threshold: int | None = Field(default=None, ge=0, le=100)
    auto_execute: bool | None = None
    allowed_actions: list[str] | None = None


class TestnetStatus(BaseModel):
    chain_id: int
    chain_name: str
    rpc_connected: bool
    execution_mode: Literal["ONCHAIN", "SIMULATED"]
    latest_block: int
    gas_price_gwei: float
    guardian_address: str
    guardian_balance_eth: float
    vault_address: str
    vault_balance_eth: float
    vault_paused: bool
    token_address: str
    block_explorer_url: str


class TestnetActionRequest(BaseModel):
    action: Literal[
        "PAUSE_VAULT",
        "UNPAUSE_VAULT",
        "DEPOSIT",
        "WITHDRAW",
        "REVOKE_APPROVAL",
        "EMERGENCY_RESCUE",
    ]
    amount_eth: float = Field(default=0.0, ge=0.0)
    reason: str = ""
    target_address: str | None = None


class TestnetSimulateResponse(BaseModel):
    ok: bool
    estimated_gas: int
    gas_cost_eth: float
    calldata: str
    summary: str
    warnings: list[str] = Field(default_factory=list)


class TestnetExecuteResponse(BaseModel):
    ok: bool
    tx_hash: str
    mode: Literal["ONCHAIN", "SIMULATED"]
    explorer_url: str
    block_number: int
    gas_used: int
    vault_paused: bool
    vault_balance_eth: float
    summary: str


class OverviewKPIs(BaseModel):
    monitored_targets: int
    total_events: int
    critical_alerts: int
    pending_approvals: int
    mitigated_threats: int
    avg_risk_score: float


class OverviewResponse(BaseModel):
    kpis: OverviewKPIs
    testnet: TestnetStatus
    recent_events: list[OnChainEvent]
    recent_runs: list[AgentRun]


class HealthResponse(BaseModel):
    status: str = "ok"
    monitor_mode: str
    llm_provider: str


# --- ORM -> Schema Converters ---


def orm_to_watchlist(row: WatchlistItemORM) -> WatchlistItem:
    return WatchlistItem(
        id=row.id,
        label=row.label,
        address=row.address,
        kind=row.kind,  # type: ignore[arg-type]
        chain_id=row.chain_id,
        active=row.active,
        created_at=format_iso(row.created_at),
    )


def orm_to_event(row: OnChainEventORM) -> OnChainEvent:
    source = row.source if row.source in ("rpc", "simulator", "user_trigger") else "simulator"
    severity = (
        row.severity
        if row.severity in ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO")
        else "INFO"
    )
    status = (
        row.status
        if row.status in ("DETECTED", "ANALYZING", "MITIGATED", "PENDING_APPROVAL", "DISMISSED")
        else "DETECTED"
    )
    return OnChainEvent(
        id=row.id,
        tx_hash=row.tx_hash,
        block_number=row.block_number,
        chain_id=row.chain_id,
        event_type=row.event_type,
        severity=severity,  # type: ignore[arg-type]
        from_address=row.from_address,
        to_address=row.to_address,
        value_eth=float(row.value_eth),
        token_symbol=row.token_symbol,
        summary=row.summary,
        raw_data=row.raw_data or {},
        source=source,  # type: ignore[arg-type]
        risk_score=int(row.risk_score),
        status=status,  # type: ignore[arg-type]
        created_at=format_iso(row.created_at),
    )


def orm_to_agent_run(row: AgentRunORM) -> AgentRun:
    trace_steps = [
        TraceStep.model_validate(step) if isinstance(step, dict) else step
        for step in (row.trace or [])
    ]
    tx_mode = row.tx_mode if row.tx_mode in ("ONCHAIN", "SIMULATED") else None
    return AgentRun(
        id=row.id,
        trigger_type=row.trigger_type,  # type: ignore[arg-type]
        event_id=row.event_id,
        prompt=row.prompt,
        risk_score=int(row.risk_score),
        threat_category=row.threat_category,
        recommended_action=row.recommended_action,  # type: ignore[arg-type]
        policy_decision=row.policy_decision,  # type: ignore[arg-type]
        simulation_ok=bool(row.simulation_ok),
        simulation_summary=row.simulation_summary,
        status=row.status,  # type: ignore[arg-type]
        assistant_message=row.assistant_message,
        tx_hash=row.tx_hash,
        tx_mode=tx_mode,  # type: ignore[arg-type]
        trace=trace_steps,
        created_at=format_iso(row.created_at),
        updated_at=format_iso(row.updated_at),
    )


def orm_to_policy(row: GuardrailPolicyORM) -> GuardrailPolicy:
    return GuardrailPolicy(
        id=row.id,
        name=row.name,
        description=row.description,
        enabled=bool(row.enabled),
        max_transfer_eth=float(row.max_transfer_eth),
        block_unlimited_approval=bool(row.block_unlimited_approval),
        auto_pause_threshold=int(row.auto_pause_threshold),
        hitl_threshold=int(row.hitl_threshold),
        auto_execute=bool(row.auto_execute),
        allowed_actions=list(row.allowed_actions or []),
    )
