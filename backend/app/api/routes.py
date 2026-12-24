"""REST API endpoints strictly implementing API_CONTRACT.md Section 3."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import (
    AgentRunORM,
    GuardrailPolicyORM,
    OnChainEventORM,
    WatchlistItemORM,
    utc_now,
)
from app.schemas import (
    AgentRun,
    AgentRunRequest,
    ApprovalActionRequest,
    DeleteResponse,
    GuardrailPolicy,
    GuardrailPolicyPatchRequest,
    HealthResponse,
    InjectEventRequest,
    InjectEventResponse,
    OnChainEvent,
    OverviewKPIs,
    OverviewResponse,
    TestnetActionRequest,
    TestnetExecuteResponse,
    TestnetSimulateResponse,
    TestnetStatus,
    WatchlistCreateRequest,
    WatchlistItem,
    orm_to_agent_run,
    orm_to_event,
    orm_to_policy,
    orm_to_watchlist,
)

router = APIRouter(prefix="/api", tags=["aegis"])


def _get_orchestrator(request: Request) -> Any:
    return request.app.state.orchestrator


def _get_web3_client(request: Request) -> Any:
    return request.app.state.web3_client


def _get_monitor_service(request: Request) -> Any:
    return request.app.state.monitor_service


def _get_ws_manager(request: Request) -> Any:
    return request.app.state.ws_manager


@router.get("/health", response_model=HealthResponse)
async def get_health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        monitor_mode=settings.MONITOR_MODE,
        llm_provider=settings.resolved_llm_provider(),
    )


@router.get("/overview", response_model=OverviewResponse)
async def get_overview(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> OverviewResponse:
    monitored_targets = (
        await db.execute(
            select(func.count(WatchlistItemORM.id)).where(WatchlistItemORM.active.is_(True))
        )
    ).scalar_one()
    total_events = (await db.execute(select(func.count(OnChainEventORM.id)))).scalar_one()
    critical_alerts = (
        await db.execute(
            select(func.count(OnChainEventORM.id)).where(
                OnChainEventORM.severity.in_(["CRITICAL", "HIGH"])
            )
        )
    ).scalar_one()
    pending_approvals = (
        await db.execute(
            select(func.count(AgentRunORM.id)).where(AgentRunORM.status == "PENDING_APPROVAL")
        )
    ).scalar_one()
    mitigated_threats = (
        await db.execute(
            select(func.count(OnChainEventORM.id)).where(OnChainEventORM.status == "MITIGATED")
        )
    ).scalar_one()
    avg_risk_raw = (
        await db.execute(select(func.avg(OnChainEventORM.risk_score)))
    ).scalar_one()
    avg_risk_score = round(float(avg_risk_raw or 0.0), 1)

    recent_event_rows = (
        await db.execute(
            select(OnChainEventORM).order_by(desc(OnChainEventORM.created_at)).limit(15)
        )
    ).scalars().all()
    recent_run_rows = (
        await db.execute(select(AgentRunORM).order_by(desc(AgentRunORM.created_at)).limit(10))
    ).scalars().all()

    web3_client = _get_web3_client(request)
    testnet_dict = await web3_client.get_status()

    return OverviewResponse(
        kpis=OverviewKPIs(
            monitored_targets=int(monitored_targets),
            total_events=int(total_events),
            critical_alerts=int(critical_alerts),
            pending_approvals=int(pending_approvals),
            mitigated_threats=int(mitigated_threats),
            avg_risk_score=avg_risk_score,
        ),
        testnet=TestnetStatus.model_validate(testnet_dict),
        recent_events=[orm_to_event(row) for row in recent_event_rows],
        recent_runs=[orm_to_agent_run(row) for row in recent_run_rows],
    )


# --- Watchlist ---


@router.get("/watchlist", response_model=list[WatchlistItem])
async def list_watchlist(db: AsyncSession = Depends(get_db)) -> list[WatchlistItem]:
    rows = (
        await db.execute(select(WatchlistItemORM).order_by(desc(WatchlistItemORM.created_at)))
    ).scalars().all()
    return [orm_to_watchlist(row) for row in rows]


@router.post("/watchlist", response_model=WatchlistItem)
async def create_watchlist_item(
    payload: WatchlistCreateRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> WatchlistItem:
    item = WatchlistItemORM(
        id=f"wl-{uuid.uuid4().hex[:10]}",
        label=payload.label.strip(),
        address=payload.address.strip(),
        kind=payload.kind,
        chain_id=payload.chain_id if payload.chain_id is not None else settings.CHAIN_ID,
        active=True,
        created_at=utc_now(),
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    monitor_service = _get_monitor_service(request)
    if hasattr(monitor_service, "set_watched_addresses"):
        active_addrs = (
            await db.execute(
                select(WatchlistItemORM.address).where(WatchlistItemORM.active.is_(True))
            )
        ).scalars().all()
        monitor_service.set_watched_addresses(list(active_addrs))
    return orm_to_watchlist(item)


@router.delete("/watchlist/{item_id}", response_model=DeleteResponse)
async def delete_watchlist_item(
    item_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> DeleteResponse:
    row = await db.get(WatchlistItemORM, item_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Watchlist item '{item_id}' not found")
    await db.delete(row)
    await db.commit()
    monitor_service = _get_monitor_service(request)
    if hasattr(monitor_service, "set_watched_addresses"):
        active_addrs = (
            await db.execute(
                select(WatchlistItemORM.address).where(WatchlistItemORM.active.is_(True))
            )
        ).scalars().all()
        monitor_service.set_watched_addresses(list(active_addrs))
    return DeleteResponse(deleted=True, id=item_id)


# --- On-Chain Events ---


@router.get("/events", response_model=list[OnChainEvent])
async def list_events(
    severity: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
) -> list[OnChainEvent]:
    stmt = select(OnChainEventORM)
    if severity and severity.strip():
        stmt = stmt.where(OnChainEventORM.severity == severity.strip().upper())
    stmt = stmt.order_by(desc(OnChainEventORM.created_at)).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()
    return [orm_to_event(row) for row in rows]


@router.post("/events/inject", response_model=InjectEventResponse)
async def inject_event(
    payload: InjectEventRequest,
    request: Request,
) -> InjectEventResponse:
    monitor_service = _get_monitor_service(request)
    orchestrator = _get_orchestrator(request)

    raw_event = await monitor_service.trigger_scenario(
        scenario=payload.scenario,
        value_eth=payload.value_eth,
        from_address=payload.from_address,
    )
    # Mark injected events clearly as user_trigger if source wasn't already set
    if not raw_event.get("source"):
        raw_event["source"] = "user_trigger"

    event_schema, agent_run = await orchestrator.process_incoming_event(
        raw_event,
        force_run_agent=True,
    )
    if agent_run is None:
        raise HTTPException(status_code=500, detail="Agent run did not complete for injected event")
    return InjectEventResponse(event=event_schema, agent_run=agent_run)


# --- LangGraph Agent Runs & HITL ---


@router.get("/agent/runs", response_model=list[AgentRun])
async def list_agent_runs(
    limit: int = Query(default=30, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
) -> list[AgentRun]:
    rows = (
        await db.execute(select(AgentRunORM).order_by(desc(AgentRunORM.created_at)).limit(limit))
    ).scalars().all()
    return [orm_to_agent_run(row) for row in rows]


@router.post("/agent/run", response_model=AgentRun)
async def run_agent(
    payload: AgentRunRequest,
    request: Request,
) -> AgentRun:
    orchestrator = _get_orchestrator(request)
    return await orchestrator.run_agent_prompt(
        prompt=payload.prompt,
        event_id=payload.event_id,
        auto_execute_override=payload.auto_execute_override,
        trigger_type="event" if payload.event_id else "chat",
    )


@router.post("/agent/runs/{run_id}/approve", response_model=AgentRun)
async def approve_agent_run(
    run_id: str,
    request: Request,
    payload: ApprovalActionRequest | None = Body(default=None),
) -> AgentRun:
    orchestrator = _get_orchestrator(request)
    note = (payload.note or "").strip() if payload else ""
    return await orchestrator.approve_run(run_id=run_id, note=note)


@router.post("/agent/runs/{run_id}/reject", response_model=AgentRun)
async def reject_agent_run(
    run_id: str,
    request: Request,
    payload: ApprovalActionRequest | None = Body(default=None),
) -> AgentRun:
    orchestrator = _get_orchestrator(request)
    note = (payload.note or "").strip() if payload else ""
    return await orchestrator.reject_run(run_id=run_id, note=note)


# --- Guardrail Policies ---


@router.get("/policies", response_model=list[GuardrailPolicy])
async def list_policies(db: AsyncSession = Depends(get_db)) -> list[GuardrailPolicy]:
    rows = (await db.execute(select(GuardrailPolicyORM).order_by(GuardrailPolicyORM.id))).scalars().all()
    return [orm_to_policy(row) for row in rows]


@router.patch("/policies/{policy_id}", response_model=GuardrailPolicy)
async def patch_policy(
    policy_id: str,
    payload: GuardrailPolicyPatchRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> GuardrailPolicy:
    row = await db.get(GuardrailPolicyORM, policy_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Policy '{policy_id}' not found")

    updates = payload.model_dump(exclude_unset=True)
    for field_name, value in updates.items():
        setattr(row, field_name, value)

    await db.commit()
    await db.refresh(row)
    policy_schema = orm_to_policy(row)
    monitor_service = _get_monitor_service(request)
    if hasattr(monitor_service, "set_policy") and policy_schema.enabled:
        monitor_service.set_policy(policy_schema.model_dump())
    return policy_schema


# --- Testnet Lab ---


@router.get("/testnet/status", response_model=TestnetStatus)
async def get_testnet_status(request: Request) -> TestnetStatus:
    web3_client = _get_web3_client(request)
    status_dict = await web3_client.get_status()
    return TestnetStatus.model_validate(status_dict)


@router.post("/testnet/simulate", response_model=TestnetSimulateResponse)
async def simulate_testnet_action(
    payload: TestnetActionRequest,
    request: Request,
) -> TestnetSimulateResponse:
    web3_client = _get_web3_client(request)
    sim = await web3_client.simulate_action(
        action=payload.action,
        amount_eth=payload.amount_eth,
        reason=payload.reason,
        target_address=payload.target_address,
    )
    return TestnetSimulateResponse.model_validate(sim)


@router.post("/testnet/execute", response_model=TestnetExecuteResponse)
async def execute_testnet_action(
    payload: TestnetActionRequest,
    request: Request,
) -> TestnetExecuteResponse:
    web3_client = _get_web3_client(request)
    ws_manager = _get_ws_manager(request)
    receipt = await web3_client.execute_action(
        action=payload.action,
        amount_eth=payload.amount_eth,
        reason=payload.reason,
        target_address=payload.target_address,
    )
    response = TestnetExecuteResponse.model_validate(receipt)
    await ws_manager.broadcast(
        "testnet_tx",
        {"action": payload.action, **response.model_dump()},
    )
    return response
