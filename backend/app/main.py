"""FastAPI entrypoint, lifecycle orchestration, and /ws/events WebSocket endpoint."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agent.graph import AegisAgentWorkflow
from app.agent.llm import RiskAnalyzerLLM
from app.agent.state import AegisState
from app.api.routes import router as api_router
from app.config import settings
from app.database import async_session_maker, engine, get_db, init_db
from app.models import (
    AgentRunORM,
    GuardrailPolicyORM,
    OnChainEventORM,
    WatchlistItemORM,
    utc_now,
)
from app.schemas import (
    AgentRun,
    OnChainEvent,
    orm_to_agent_run,
    orm_to_event,
    orm_to_policy,
)
from app.ws import ConnectionManager, ws_manager as default_ws_manager

logger = logging.getLogger(__name__)

AUTO_TRIGGER_SEVERITIES = {"MEDIUM", "HIGH", "CRITICAL"}


def _parse_created_at(raw_value: Any) -> datetime:
    if isinstance(raw_value, datetime):
        return raw_value if raw_value.tzinfo else raw_value.replace(tzinfo=timezone.utc)
    if isinstance(raw_value, str) and raw_value.strip():
        try:
            return datetime.fromisoformat(raw_value.replace("Z", "+00:00"))
        except ValueError:
            pass
    return utc_now()


class AegisOrchestrator:
    """Coordinates persistence, LangGraph execution, HITL approvals, and WebSocket events."""

    def __init__(
        self,
        *,
        session_factory: async_sessionmaker[AsyncSession],
        agent_workflow: AegisAgentWorkflow,
        ws_manager: ConnectionManager,
    ) -> None:
        self.session_factory = session_factory
        self.agent_workflow = agent_workflow
        self.ws_manager = ws_manager
        self._event_locks: dict[str, asyncio.Lock] = {}

    def _lock_for(self, key: str) -> asyncio.Lock:
        lock = self._event_locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._event_locks[key] = lock
        return lock

    async def _select_policy(
        self, session: AsyncSession, event_type: str | None = None
    ) -> dict[str, Any]:
        rows = (await session.execute(select(GuardrailPolicyORM))).scalars().all()
        enabled_rows = [row for row in rows if row.enabled]
        chosen: GuardrailPolicyORM | None = None
        if event_type and event_type.upper() == "UNLIMITED_APPROVAL":
            for row in enabled_rows:
                if "approval" in row.id.lower() or "approval" in row.name.lower():
                    chosen = row
                    break
        if chosen is None and enabled_rows:
            chosen = enabled_rows[0]
        if chosen is None and rows:
            chosen = rows[0]
        if chosen is not None:
            return orm_to_policy(chosen).model_dump()
        return {
            "id": "policy-fallback",
            "name": "Default Guardrail Policy",
            "description": "Fallback guardrail configuration",
            "enabled": True,
            "max_transfer_eth": 5.0,
            "block_unlimited_approval": True,
            "auto_pause_threshold": 90,
            "hitl_threshold": 65,
            "auto_execute": False,
            "allowed_actions": ["PAUSE_VAULT", "REVOKE_APPROVAL", "EMERGENCY_RESCUE"],
        }

    def _normalize_raw_event(self, raw_event: dict[str, Any]) -> dict[str, Any]:
        event_id = str(raw_event.get("id") or f"evt-{uuid.uuid4().hex[:12]}")
        tx_hash = str(raw_event.get("tx_hash") or f"0x{uuid.uuid4().hex}{uuid.uuid4().hex}")
        severity = str(raw_event.get("severity") or "INFO").upper()
        if severity not in ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"):
            severity = "INFO"
        source = str(raw_event.get("source") or "simulator").lower()
        if source not in ("rpc", "simulator", "user_trigger"):
            source = "simulator"
        status = str(raw_event.get("status") or "DETECTED").upper()
        if status not in ("DETECTED", "ANALYZING", "MITIGATED", "PENDING_APPROVAL", "DISMISSED"):
            status = "DETECTED"

        return {
            "id": event_id,
            "tx_hash": tx_hash,
            "block_number": int(raw_event.get("block_number") or 0),
            "chain_id": int(raw_event.get("chain_id") or settings.CHAIN_ID),
            "event_type": str(raw_event.get("event_type") or "NORMAL_TRANSFER").upper(),
            "severity": severity,
            "from_address": str(
                raw_event.get("from_address") or "0x0000000000000000000000000000000000000000"
            ),
            "to_address": str(raw_event.get("to_address") or settings.VAULT_CONTRACT_ADDRESS),
            "value_eth": float(raw_event.get("value_eth") or 0.0),
            "token_symbol": str(raw_event.get("token_symbol") or "ETH"),
            "summary": str(raw_event.get("summary") or "On-chain event detected"),
            "raw_data": dict(raw_event.get("raw_data") or {}),
            "source": source,
            "risk_score": int(raw_event.get("risk_score") or 0),
            "status": status,
            "created_at": _parse_created_at(raw_event.get("created_at")),
        }

    async def process_incoming_event(
        self,
        raw_event: dict[str, Any],
        *,
        force_run_agent: bool = False,
    ) -> tuple[OnChainEvent, AgentRun | None]:
        """Idempotently persist an OnChainEvent, broadcast it, and trigger LangGraph analysis."""
        normalized = self._normalize_raw_event(raw_event)
        lock_key = normalized["id"]

        async with self._lock_for(lock_key):
            newly_created = False
            async with self.session_factory() as session:
                existing = await session.get(OnChainEventORM, normalized["id"])
                if existing is None:
                    existing = (
                        await session.execute(
                            select(OnChainEventORM).where(
                                OnChainEventORM.tx_hash == normalized["tx_hash"]
                            )
                        )
                    ).scalar_one_or_none()

                if existing is None:
                    existing = OnChainEventORM(**normalized)
                    session.add(existing)
                    await session.commit()
                    await session.refresh(existing)
                    newly_created = True

                event_schema = orm_to_event(existing)
                event_id = existing.id

                existing_run = (
                    await session.execute(
                        select(AgentRunORM).where(AgentRunORM.event_id == event_id)
                    )
                ).scalar_one_or_none()

            if newly_created:
                await self.ws_manager.broadcast("event_detected", event_schema.model_dump())

            if existing_run is not None:
                return event_schema, orm_to_agent_run(existing_run)

            should_analyze = force_run_agent or event_schema.severity in AUTO_TRIGGER_SEVERITIES
            if not should_analyze:
                return event_schema, None

            run_schema = await self._execute_and_persist_run(
                trigger_type="event",
                prompt=(
                    f"Analyze {event_schema.severity} {event_schema.event_type} "
                    f"({event_schema.value_eth:.2f} {event_schema.token_symbol}) "
                    f"from {event_schema.from_address} to {event_schema.to_address}"
                ),
                event=event_schema.model_dump(),
                event_id=event_id,
                auto_execute_override=None,
            )

            async with self.session_factory() as session:
                refreshed_event = await session.get(OnChainEventORM, event_id)
                if refreshed_event is not None:
                    event_schema = orm_to_event(refreshed_event)

            return event_schema, run_schema

    async def run_agent_prompt(
        self,
        *,
        prompt: str,
        event_id: str | None = None,
        auto_execute_override: bool | None = None,
        trigger_type: str = "chat",
    ) -> AgentRun:
        """Execute LangGraph agent for an operator prompt or specific event."""
        event_dict: dict[str, Any] | None = None
        if event_id:
            async with self.session_factory() as session:
                evt = await session.get(OnChainEventORM, event_id)
                if evt is None:
                    raise HTTPException(status_code=404, detail=f"Event '{event_id}' not found")
                event_dict = orm_to_event(evt).model_dump()

        return await self._execute_and_persist_run(
            trigger_type=trigger_type,
            prompt=prompt,
            event=event_dict,
            event_id=event_id,
            auto_execute_override=auto_execute_override,
        )

    async def _execute_and_persist_run(
        self,
        *,
        trigger_type: str,
        prompt: str,
        event: dict[str, Any] | None,
        event_id: str | None,
        auto_execute_override: bool | None,
    ) -> AgentRun:
        run_id = f"run-{uuid.uuid4().hex[:12]}"
        event_type = str(event.get("event_type")) if event else None

        async with self.session_factory() as session:
            policy = await self._select_policy(session, event_type=event_type)
            if event_id:
                evt_row = await session.get(OnChainEventORM, event_id)
                if evt_row is not None:
                    evt_row.status = "ANALYZING"
                    await session.commit()

        initial_state: AegisState = {
            "run_id": run_id,
            "trigger_type": trigger_type,
            "event": event,
            "prompt": prompt,
            "policy": policy,
            "auto_execute_override": auto_execute_override,
        }
        final_state = await self.agent_workflow.run(initial_state)

        status = str(final_state.get("approval_status") or "COMPLETED")
        if status not in ("COMPLETED", "PENDING_APPROVAL", "APPROVED", "REJECTED", "FAILED"):
            status = "COMPLETED"

        now = utc_now()
        run_row = AgentRunORM(
            id=run_id,
            trigger_type=trigger_type,
            event_id=event_id,
            prompt=str(final_state.get("prompt") or prompt),
            risk_score=int(final_state.get("risk_score") or 0),
            threat_category=str(final_state.get("threat_category") or "General"),
            recommended_action=str(final_state.get("recommended_action") or "NONE"),
            policy_decision=str(final_state.get("policy_decision") or "LOG_ONLY"),
            simulation_ok=bool(final_state.get("simulation_ok", True)),
            simulation_summary=str(final_state.get("simulation_summary") or ""),
            status=status,
            assistant_message=str(final_state.get("assistant_message") or ""),
            tx_hash=final_state.get("tx_hash"),
            tx_mode=final_state.get("tx_mode"),
            trace=list(final_state.get("trace") or []),
            created_at=now,
            updated_at=now,
        )

        async with self.session_factory() as session:
            session.add(run_row)
            if event_id:
                evt_row = await session.get(OnChainEventORM, event_id)
                if evt_row is not None:
                    evt_row.risk_score = max(evt_row.risk_score, run_row.risk_score)
                    if status == "PENDING_APPROVAL":
                        evt_row.status = "PENDING_APPROVAL"
                    elif run_row.tx_hash and status in ("COMPLETED", "APPROVED"):
                        evt_row.status = "MITIGATED"
                    elif status == "COMPLETED":
                        evt_row.status = "DISMISSED"
                    else:
                        evt_row.status = "DETECTED"
            await session.commit()
            await session.refresh(run_row)

        run_schema = orm_to_agent_run(run_row)
        await self.ws_manager.broadcast("agent_run_updated", run_schema.model_dump())
        return run_schema

    async def approve_run(self, *, run_id: str, note: str = "") -> AgentRun:
        """Approve a PENDING_APPROVAL run, execute protective tx, and persist updates."""
        async with self.session_factory() as session:
            run_row = await session.get(AgentRunORM, run_id)
            if run_row is None:
                raise HTTPException(status_code=404, detail=f"Agent run '{run_id}' not found")
            if run_row.status != "PENDING_APPROVAL":
                raise HTTPException(
                    status_code=409,
                    detail=f"Agent run '{run_id}' is '{run_row.status}', not 'PENDING_APPROVAL'",
                )
            run_snapshot = orm_to_agent_run(run_row).model_dump()
            if run_row.event_id:
                evt = await session.get(OnChainEventORM, run_row.event_id)
                if evt is not None:
                    run_snapshot["action_amount_eth"] = float(evt.value_eth)
                    run_snapshot["target_address"] = (
                        (evt.raw_data or {}).get("spender") or evt.from_address or evt.to_address
                    )

        resumed = await self.agent_workflow.resume_approved_run(run_snapshot, note=note)

        async with self.session_factory() as session:
            run_row = await session.get(AgentRunORM, run_id)
            if run_row is None:
                raise HTTPException(status_code=404, detail=f"Agent run '{run_id}' not found")
            final_status = str(resumed.get("approval_status") or "APPROVED")
            if final_status not in ("APPROVED", "COMPLETED", "FAILED"):
                final_status = "APPROVED"
            run_row.status = final_status
            run_row.tx_hash = resumed.get("tx_hash")
            run_row.tx_mode = resumed.get("tx_mode")
            run_row.trace = list(resumed.get("trace") or run_row.trace)
            run_row.assistant_message = str(
                resumed.get("assistant_message") or run_row.assistant_message
            )
            run_row.updated_at = utc_now()

            if run_row.event_id and final_status in ("APPROVED", "COMPLETED"):
                evt_row = await session.get(OnChainEventORM, run_row.event_id)
                if evt_row is not None:
                    evt_row.status = "MITIGATED"

            await session.commit()
            await session.refresh(run_row)
            run_schema = orm_to_agent_run(run_row)

        await self.ws_manager.broadcast("agent_run_updated", run_schema.model_dump())
        return run_schema

    async def reject_run(self, *, run_id: str, note: str = "") -> AgentRun:
        """Reject a PENDING_APPROVAL run without executing any transaction."""
        async with self.session_factory() as session:
            run_row = await session.get(AgentRunORM, run_id)
            if run_row is None:
                raise HTTPException(status_code=404, detail=f"Agent run '{run_id}' not found")
            if run_row.status != "PENDING_APPROVAL":
                raise HTTPException(
                    status_code=409,
                    detail=f"Agent run '{run_id}' is '{run_row.status}', not 'PENDING_APPROVAL'",
                )

            rejection_step = {
                "node": "hitl_gate",
                "status": "skipped",
                "duration_ms": 1,
                "summary": (
                    f"Operator rejected {run_row.recommended_action}"
                    + (f" (note: {note})" if note else "")
                ),
                "details": {"approval_status": "REJECTED", "operator_note": note},
            }
            updated_trace = list(run_row.trace or [])
            updated_trace.append(rejection_step)

            run_row.status = "REJECTED"
            run_row.trace = updated_trace
            suffix = " Human operator rejected proposed on-chain execution."
            if note:
                suffix += f" Operator note: {note}"
            run_row.assistant_message = (run_row.assistant_message + suffix).strip()
            run_row.updated_at = utc_now()

            if run_row.event_id:
                evt_row = await session.get(OnChainEventORM, run_row.event_id)
                if evt_row is not None:
                    evt_row.status = "DISMISSED"

            await session.commit()
            await session.refresh(run_row)
            run_schema = orm_to_agent_run(run_row)

        await self.ws_manager.broadcast(
            "agent_trace", {"run_id": run_id, "step": rejection_step}
        )
        await self.ws_manager.broadcast("agent_run_updated", run_schema.model_dump())
        return run_schema


async def _heartbeat_loop(ws_manager: ConnectionManager, interval_seconds: int = 25) -> None:
    while True:
        await asyncio.sleep(interval_seconds)
        await ws_manager.broadcast(
            "heartbeat",
            {
                "status": "ok",
                "monitor_mode": settings.MONITOR_MODE,
                "active_clients": len(ws_manager.active_connections),
            },
        )


def create_app(
    *,
    session_factory: async_sessionmaker[AsyncSession] | None = None,
    target_engine: Any = None,
    web3_client_instance: Any = None,
    monitor_service_instance: Any = None,
    ws_manager_instance: ConnectionManager | None = None,
    start_monitor: bool = True,
) -> FastAPI:
    """Build and wire the FastAPI application (supports clean dependency injection in tests)."""
    sf = session_factory or async_session_maker
    eng = target_engine or engine
    ws_mgr = ws_manager_instance or default_ws_manager

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        await init_db(target_engine=eng, session_factory=sf)

        w3 = web3_client_instance
        if w3 is None:
            from app.web3_client.client import web3_client as default_web3_client

            w3 = default_web3_client

        async def _emit_trace(payload: dict[str, Any]) -> None:
            await ws_mgr.broadcast("agent_trace", payload)

        async def _emit_tx(payload: dict[str, Any]) -> None:
            await ws_mgr.broadcast("testnet_tx", payload)

        workflow = AegisAgentWorkflow(
            web3_client=w3,
            llm=RiskAnalyzerLLM(),
            emit_trace=_emit_trace,
            emit_tx=_emit_tx,
        )
        orchestrator = AegisOrchestrator(
            session_factory=sf,
            agent_workflow=workflow,
            ws_manager=ws_mgr,
        )

        async def _on_monitor_event(raw_event: dict[str, Any]) -> None:
            try:
                await orchestrator.process_incoming_event(raw_event, force_run_agent=False)
            except Exception as exc:
                logger.exception("Error processing monitored event: %s", exc)

        monitor = monitor_service_instance
        if monitor is None:
            from app.monitor.service import OnChainMonitorService

            monitor = OnChainMonitorService(
                on_event_callback=_on_monitor_event,
                web3_client=w3,
            )

        application.state.web3_client = w3
        application.state.ws_manager = ws_mgr
        application.state.agent_workflow = workflow
        application.state.orchestrator = orchestrator
        application.state.monitor_service = monitor

        async with sf() as session:
            active_addrs = (
                await session.execute(
                    select(WatchlistItemORM.address).where(WatchlistItemORM.active.is_(True))
                )
            ).scalars().all()
            if hasattr(monitor, "set_watched_addresses") and active_addrs:
                monitor.set_watched_addresses(list(active_addrs))
            primary_policy = await orchestrator._select_policy(session)
            if hasattr(monitor, "set_policy"):
                monitor.set_policy(primary_policy)

        heartbeat_task: asyncio.Task[None] | None = None
        if start_monitor:
            await monitor.start()
            heartbeat_task = asyncio.create_task(_heartbeat_loop(ws_mgr))

        try:
            yield
        finally:
            if heartbeat_task is not None:
                heartbeat_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await heartbeat_task
            if start_monitor:
                await monitor.stop()

    application = FastAPI(
        title="AegisAgent API",
        version="0.1.0",
        description="Autonomous AI On-Chain Security Guardian & Testnet Execution Platform",
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ],
        allow_origin_regex=r".*",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(api_router)

    if session_factory is not None:

        async def _override_get_db() -> AsyncIterator[AsyncSession]:
            async with sf() as session:
                yield session

        application.dependency_overrides[get_db] = _override_get_db

    @application.websocket("/ws/events")
    async def websocket_events(websocket: WebSocket) -> None:
        mgr: ConnectionManager = application.state.ws_manager
        await mgr.connect(websocket)
        await mgr.send_personal(
            websocket,
            "heartbeat",
            {
                "status": "connected",
                "monitor_mode": settings.MONITOR_MODE,
                "llm_provider": settings.resolved_llm_provider(),
            },
        )
        try:
            while True:
                data = await websocket.receive_text()
                if data.strip().lower() == "ping":
                    await mgr.send_personal(websocket, "heartbeat", {"status": "pong"})
        except WebSocketDisconnect:
            mgr.disconnect(websocket)
        except Exception:
            mgr.disconnect(websocket)

    return application


app = create_app()
