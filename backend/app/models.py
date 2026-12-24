"""SQLAlchemy 2.0 ORM models for AegisAgent."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


class WatchlistItemORM(Base):
    __tablename__ = "watchlist_items"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    address: Mapped[str] = mapped_column(String(66), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, default="vault")
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False, default=11155111)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )


class OnChainEventORM(Base):
    __tablename__ = "onchain_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tx_hash: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    block_number: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False, default=11155111)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    from_address: Mapped[str] = mapped_column(String(66), nullable=False)
    to_address: Mapped[str] = mapped_column(String(66), nullable=False)
    value_eth: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    token_symbol: Mapped[str] = mapped_column(String(32), nullable=False, default="ETH")
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    raw_data: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="simulator")
    risk_score: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="DETECTED", index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, index=True
    )


class AgentRunORM(Base):
    __tablename__ = "agent_runs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    trigger_type: Mapped[str] = mapped_column(String(32), nullable=False, default="event")
    event_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    prompt: Mapped[str] = mapped_column(Text, nullable=False, default="")
    risk_score: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    threat_category: Mapped[str] = mapped_column(String(120), nullable=False, default="General")
    recommended_action: Mapped[str] = mapped_column(String(64), nullable=False, default="NONE")
    policy_decision: Mapped[str] = mapped_column(String(32), nullable=False, default="LOG_ONLY")
    simulation_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    simulation_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="COMPLETED", index=True)
    assistant_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    tx_hash: Mapped[str | None] = mapped_column(String(80), nullable=True)
    tx_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    trace: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


class GuardrailPolicyORM(Base):
    __tablename__ = "guardrail_policies"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    max_transfer_eth: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    block_unlimited_approval: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    auto_pause_threshold: Mapped[int] = mapped_column(Integer, nullable=False, default=90)
    hitl_threshold: Mapped[int] = mapped_column(Integer, nullable=False, default=65)
    auto_execute: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    allowed_actions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
