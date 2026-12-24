"""Async SQLAlchemy 2.0 database engine, session factory, and initial seeding."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import settings
from app.models import (
    AgentRunORM,
    Base,
    GuardrailPolicyORM,
    OnChainEventORM,
    WatchlistItemORM,
)


def _ensure_sqlite_dir(database_url: str) -> None:
    """Create parent directory for file-backed SQLite URLs if needed."""
    if not database_url.startswith("sqlite") or ":memory:" in database_url:
        return
    # Format: sqlite+aiosqlite:///./aegis_agent.db or sqlite+aiosqlite:////app/data/aegis_agent.db
    parts = database_url.split(":///", 1)
    if len(parts) != 2:
        return
    db_path = Path(parts[1])
    if db_path.parent and str(db_path.parent) not in (".", ""):
        db_path.parent.mkdir(parents=True, exist_ok=True)


def create_engine_and_session(
    database_url: str | None = None,
) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    url = database_url or settings.DATABASE_URL
    _ensure_sqlite_dir(url)
    eng = create_async_engine(url, echo=False, future=True)
    maker = async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)
    return eng, maker


engine, async_session_maker = create_engine_and_session()


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an AsyncSession."""
    async with async_session_maker() as session:
        yield session


async def seed_initial_data(session: AsyncSession) -> None:
    """Populate realistic initial records on first startup when tables are empty."""
    now = datetime.now(timezone.utc)
    chain_id = settings.CHAIN_ID
    vault_addr = settings.VAULT_CONTRACT_ADDRESS
    token_addr = settings.TOKEN_CONTRACT_ADDRESS
    treasury_addr = "0x9B3a54D092fF22b4fC39aB74f7B3A42B18C91E02"

    # 1. Watchlist items (3 default targets)
    wl_count = (await session.execute(select(func.count(WatchlistItemORM.id)))).scalar_one()
    if wl_count == 0:
        session.add_all(
            [
                WatchlistItemORM(
                    id="wl-primary-vault",
                    label="Aegis Primary Vault",
                    address=vault_addr,
                    kind="vault",
                    chain_id=chain_id,
                    active=True,
                    created_at=now - timedelta(hours=6),
                ),
                WatchlistItemORM(
                    id="wl-mock-risk-token",
                    label="MockRiskToken ERC-20",
                    address=token_addr,
                    kind="token",
                    chain_id=chain_id,
                    active=True,
                    created_at=now - timedelta(hours=5, minutes=40),
                ),
                WatchlistItemORM(
                    id="wl-treasury-hot",
                    label="Treasury Hot Wallet",
                    address=treasury_addr,
                    kind="wallet",
                    chain_id=chain_id,
                    active=True,
                    created_at=now - timedelta(hours=5),
                ),
            ]
        )

    # 2. Guardrail policies (2 default policies)
    policy_count = (await session.execute(select(func.count(GuardrailPolicyORM.id)))).scalar_one()
    if policy_count == 0:
        session.add_all(
            [
                GuardrailPolicyORM(
                    id="policy-primary-vault",
                    name="Primary Vault Protection Guardrail",
                    description=(
                        "Monitors AegisGuardianVault withdrawals, flash-loan anomalies, "
                        "and proxy upgrades. Routes high-risk threats to HITL approval or "
                        "auto-pause when score exceeds threshold."
                    ),
                    enabled=True,
                    max_transfer_eth=5.0,
                    block_unlimited_approval=True,
                    auto_pause_threshold=90,
                    hitl_threshold=65,
                    auto_execute=False,
                    allowed_actions=["PAUSE_VAULT", "REVOKE_APPROVAL", "EMERGENCY_RESCUE"],
                ),
                GuardrailPolicyORM(
                    id="policy-approval-shield",
                    name="ERC-20 Unlimited Approval Shield",
                    description=(
                        "Detects MAX_UINT256 ERC-20 allowance grants targeting unverified "
                        "spender contracts and prepares automated allowance revocation."
                    ),
                    enabled=True,
                    max_transfer_eth=2.5,
                    block_unlimited_approval=True,
                    auto_pause_threshold=95,
                    hitl_threshold=70,
                    auto_execute=False,
                    allowed_actions=["REVOKE_APPROVAL", "PAUSE_VAULT"],
                ),
            ]
        )

    # 3. Initial historical OnChainEvents (3 events)
    event_count = (await session.execute(select(func.count(OnChainEventORM.id)))).scalar_one()
    if event_count == 0:
        evt_whale_id = "evt-seed-whale-001"
        evt_approval_id = "evt-seed-approval-002"
        evt_normal_id = "evt-seed-normal-003"

        session.add_all(
            [
                OnChainEventORM(
                    id=evt_whale_id,
                    tx_hash="0x8a4c9f1b2e3d7a65c1b8902e4f5a7b9d1c3e5f709a1b3c5d7e9f0a2b4c6d8e01",
                    block_number=7210448,
                    chain_id=chain_id,
                    event_type="WHALE_TRANSFER",
                    severity="CRITICAL",
                    from_address="0xD3aD00000000000000000000000000000000bEEF",
                    to_address=vault_addr,
                    value_eth=14.25,
                    token_symbol="ETH",
                    summary=(
                        "Anomalous 14.25 ETH withdrawal attempt on Aegis Primary Vault "
                        "exceeding 5.0 ETH guardrail threshold"
                    ),
                    raw_data={
                        "method": "withdraw(uint256)",
                        "threshold_eth": 5.0,
                        "anomaly_indicators": [
                            "withdrawal_exceeds_guardrail",
                            "fresh_caller_address",
                            "high_priority_gas_tip",
                        ],
                    },
                    source="simulator",
                    risk_score=91,
                    status="PENDING_APPROVAL",
                    created_at=now - timedelta(minutes=18),
                ),
                OnChainEventORM(
                    id=evt_approval_id,
                    tx_hash="0x3f7b1d9e4c6a8021b5d7f9a1c3e507294b6d8f0a2c4e6081a3c5e7f901234567",
                    block_number=7210431,
                    chain_id=chain_id,
                    event_type="UNLIMITED_APPROVAL",
                    severity="HIGH",
                    from_address=treasury_addr,
                    to_address=token_addr,
                    value_eth=0.0,
                    token_symbol="AGST",
                    summary=(
                        "Unlimited ERC-20 allowance (MAX_UINT256) granted on MockRiskToken "
                        "to unverified spender contract"
                    ),
                    raw_data={
                        "method": "approve(address,uint256)",
                        "spender": "0xBadC0de000000000000000000000000000001337",
                        "allowance": "MAX_UINT256",
                        "anomaly_indicators": ["unlimited_approval", "unverified_spender"],
                    },
                    source="simulator",
                    risk_score=84,
                    status="MITIGATED",
                    created_at=now - timedelta(minutes=42),
                ),
                OnChainEventORM(
                    id=evt_normal_id,
                    tx_hash="0x1122aabbccddeeff00112233445566778899aabbccddeeff0011223344556677",
                    block_number=7210412,
                    chain_id=chain_id,
                    event_type="NORMAL_TRANSFER",
                    severity="INFO",
                    from_address=treasury_addr,
                    to_address=vault_addr,
                    value_eth=0.45,
                    token_symbol="ETH",
                    summary="Routine 0.45 ETH treasury deposit into Aegis Primary Vault",
                    raw_data={"method": "deposit()", "anomaly_indicators": []},
                    source="simulator",
                    risk_score=12,
                    status="DISMISSED",
                    created_at=now - timedelta(hours=1, minutes=15),
                ),
            ]
        )

    # 4. Initial historical AgentRuns (2 runs)
    run_count = (await session.execute(select(func.count(AgentRunORM.id)))).scalar_one()
    if run_count == 0:
        session.add_all(
            [
                AgentRunORM(
                    id="run-seed-hitl-001",
                    trigger_type="event",
                    event_id="evt-seed-whale-001",
                    prompt=(
                        "Analyze CRITICAL WHALE_TRANSFER (14.25 ETH) targeting "
                        f"Aegis Primary Vault ({vault_addr})"
                    ),
                    risk_score=91,
                    threat_category="Vault Drain Attempt",
                    recommended_action="PAUSE_VAULT",
                    policy_decision="REQUIRE_APPROVAL",
                    simulation_ok=True,
                    simulation_summary=(
                        "Dry-run eth_call for pauseVault() succeeded — est. 46,200 gas "
                        "(0.000085 ETH). Vault transitions to paused=true without revert."
                    ),
                    status="PENDING_APPROVAL",
                    assistant_message=(
                        "CRITICAL threat detected (score 91/100): an unverified caller attempted "
                        "a 14.25 ETH withdrawal, exceeding the 5.0 ETH guardrail limit by 2.85x. "
                        "Simulated `pauseVault()` cleanly; awaiting human-in-the-loop approval "
                        "because policy auto-execute is disabled."
                    ),
                    tx_hash=None,
                    tx_mode=None,
                    trace=[
                        {
                            "node": "monitor_ingest",
                            "status": "completed",
                            "duration_ms": 8,
                            "summary": "Ingested WHALE_TRANSFER event (14.25 ETH) on Sepolia block 7210448",
                            "details": {"event_id": "evt-seed-whale-001", "value_eth": 14.25},
                        },
                        {
                            "node": "onchain_enrich",
                            "status": "completed",
                            "duration_ms": 34,
                            "summary": "Enriched caller & vault state: caller is newly funded EOA; vault active (4.85 ETH)",
                            "details": {"vault_paused": False, "caller_tx_count": 2},
                        },
                        {
                            "node": "risk_analyzer",
                            "status": "completed",
                            "duration_ms": 62,
                            "summary": "Scored 91/100 (Vault Drain Attempt) -> recommended PAUSE_VAULT",
                            "details": {"confidence": 0.94, "provider": "heuristic"},
                        },
                        {
                            "node": "policy_guard",
                            "status": "completed",
                            "duration_ms": 6,
                            "summary": "Matched Primary Vault Protection Guardrail -> REQUIRE_APPROVAL (auto_execute=false)",
                            "details": {"policy_id": "policy-primary-vault", "hitl_threshold": 65},
                        },
                        {
                            "node": "tx_simulator",
                            "status": "completed",
                            "duration_ms": 48,
                            "summary": "Simulated pauseVault() via eth_call: OK (46,200 gas)",
                            "details": {"estimated_gas": 46200, "ok": True},
                        },
                        {
                            "node": "hitl_gate",
                            "status": "waiting",
                            "duration_ms": 4,
                            "summary": "Paused workflow for human operator approval before executing PAUSE_VAULT",
                            "details": {"approval_status": "PENDING_APPROVAL"},
                        },
                    ],
                    created_at=now - timedelta(minutes=17),
                    updated_at=now - timedelta(minutes=17),
                ),
                AgentRunORM(
                    id="run-seed-mitigated-002",
                    trigger_type="event",
                    event_id="evt-seed-approval-002",
                    prompt=(
                        "Analyze HIGH UNLIMITED_APPROVAL on MockRiskToken "
                        f"({token_addr}) from Treasury Hot Wallet"
                    ),
                    risk_score=84,
                    threat_category="Unlimited ERC-20 Approval",
                    recommended_action="REVOKE_APPROVAL",
                    policy_decision="AUTO_EXECUTE",
                    simulation_ok=True,
                    simulation_summary=(
                        "Dry-run eth_call for approve(spender, 0) succeeded — est. 38,900 gas "
                        "(0.000072 ETH)."
                    ),
                    status="COMPLETED",
                    assistant_message=(
                        "HIGH-severity unlimited ERC-20 approval (MAX_UINT256) on MockRiskToken "
                        "to unverified contract 0xBadC0de...1337 was neutralized by resetting "
                        "allowance to 0 in simulated testnet execution."
                    ),
                    tx_hash="0x9d2e4f6a8b0c1d3e5f7a9b1c3d5e7f90a2b4c6d8e0f1a2b3c4d5e6f7a8b9c0d2",
                    tx_mode="SIMULATED",
                    trace=[
                        {
                            "node": "monitor_ingest",
                            "status": "completed",
                            "duration_ms": 7,
                            "summary": "Ingested UNLIMITED_APPROVAL event for AGST token",
                            "details": {"event_id": "evt-seed-approval-002", "token": "AGST"},
                        },
                        {
                            "node": "onchain_enrich",
                            "status": "completed",
                            "duration_ms": 29,
                            "summary": "Verified spender 0xBadC0de...1337 has unverified contract bytecode",
                            "details": {"is_contract": True, "risk_hints": ["unverified_spender"]},
                        },
                        {
                            "node": "risk_analyzer",
                            "status": "completed",
                            "duration_ms": 54,
                            "summary": "Scored 84/100 (Unlimited ERC-20 Approval) -> recommended REVOKE_APPROVAL",
                            "details": {"confidence": 0.91, "provider": "heuristic"},
                        },
                        {
                            "node": "policy_guard",
                            "status": "completed",
                            "duration_ms": 5,
                            "summary": "Policy block_unlimited_approval=true -> AUTO_EXECUTE",
                            "details": {"policy_id": "policy-approval-shield"},
                        },
                        {
                            "node": "tx_simulator",
                            "status": "completed",
                            "duration_ms": 41,
                            "summary": "Simulated approve(spender, 0): OK (38,900 gas)",
                            "details": {"estimated_gas": 38900, "ok": True},
                        },
                        {
                            "node": "hitl_gate",
                            "status": "completed",
                            "duration_ms": 3,
                            "summary": "Auto-execute policy cleared HITL gate",
                            "details": {"approval_status": "APPROVED"},
                        },
                        {
                            "node": "testnet_executor",
                            "status": "completed",
                            "duration_ms": 88,
                            "summary": "Executed REVOKE_APPROVAL (SIMULATED) tx 0x9d2e4f6a...c0d2",
                            "details": {
                                "tx_mode": "SIMULATED",
                                "tx_hash": "0x9d2e4f6a8b0c1d3e5f7a9b1c3d5e7f90a2b4c6d8e0f1a2b3c4d5e6f7a8b9c0d2",
                            },
                        },
                    ],
                    created_at=now - timedelta(minutes=41),
                    updated_at=now - timedelta(minutes=41),
                ),
            ]
        )

    await session.commit()


async def init_db(
    target_engine: AsyncEngine | None = None,
    session_factory: async_sessionmaker[AsyncSession] | None = None,
) -> None:
    """Create tables and seed initial data if empty."""
    eng = target_engine or engine
    maker = session_factory or async_session_maker
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with maker() as session:
        await seed_initial_data(session)
