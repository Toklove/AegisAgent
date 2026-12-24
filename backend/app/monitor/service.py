"""Async on-chain monitoring service supporting simulator, RPC, and hybrid modes."""

from __future__ import annotations

import asyncio
import logging
import os
import uuid
from collections import deque
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from typing import Any

from app.monitor.decoder import EventDecoder
from app.monitor.detector import AnomalyDetector
from app.monitor.simulator import OnChainSimulator
from app.web3_client.abi_loader import normalize_hex_address
from app.web3_client.client import Web3TestnetClient

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _get_monitor_settings() -> tuple[str, int]:
    """Read MONITOR_MODE and POLL_INTERVAL_SECONDS from `app.config.settings` or env."""
    try:
        from app.config import settings as cfg

        mode = str(getattr(cfg, "MONITOR_MODE", os.getenv("MONITOR_MODE", "simulator"))).lower()
        interval = int(
            getattr(cfg, "POLL_INTERVAL_SECONDS", int(os.getenv("POLL_INTERVAL_SECONDS", "6")))
        )
    except Exception:
        mode = os.getenv("MONITOR_MODE", "simulator").lower()
        interval = int(os.getenv("POLL_INTERVAL_SECONDS", "6"))
    if mode not in ("simulator", "rpc", "hybrid"):
        mode = "simulator"
    return mode, max(1, interval)


class OnChainMonitorService:
    """Background EVM log poller and hybrid simulator emitting enriched OnChainEvent dicts."""

    def __init__(
        self,
        on_event_callback: Callable[[dict[str, Any]], Awaitable[None]],
        web3_client: Web3TestnetClient,
        *,
        policy: dict[str, Any] | None = None,
    ) -> None:
        self._on_event_callback = on_event_callback
        self._web3_client = web3_client
        self._policy = policy or {}

        self._mode, self._poll_interval = _get_monitor_settings()
        self._decoder = EventDecoder()
        self._detector = AnomalyDetector()
        self._simulator = OnChainSimulator(
            vault_address=web3_client.vault_address,
            token_address=web3_client.token_address,
        )

        self._watched_addresses: list[str] = [
            web3_client.vault_address,
            web3_client.token_address,
        ]
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._last_polled_block: int | None = None
        self._seen_log_keys: deque[str] = deque(maxlen=500)
        self._seen_log_set: set[str] = set()
        self._idle_rpc_ticks: int = 0

    @property
    def mode(self) -> str:
        return self._mode

    def is_running(self) -> bool:
        return self._task is not None and not self._task.done()

    def set_watched_addresses(self, addresses: list[str]) -> None:
        """Update the active watchlist addresses scanned during RPC polling."""
        deduped: list[str] = []
        seen: set[str] = set()
        for addr in addresses:
            norm = normalize_hex_address(addr, fallback="")
            if norm and norm.lower() not in seen:
                seen.add(norm.lower())
                deduped.append(norm)
        if not deduped:
            deduped = [self._web3_client.vault_address, self._web3_client.token_address]
        self._watched_addresses = deduped

    def set_policy(self, policy: dict[str, Any]) -> None:
        """Update the guardrail policy used by the anomaly detector."""
        self._policy = dict(policy)

    async def start(self) -> None:
        """Start the background monitoring loop if not already running."""
        if self.is_running():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run_loop(), name="aegis-onchain-monitor")
        logger.info(
            "OnChainMonitorService started (mode=%s, poll_interval=%ss, targets=%d)",
            self._mode,
            self._poll_interval,
            len(self._watched_addresses),
        )

    async def stop(self) -> None:
        """Gracefully stop the background monitoring loop."""
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            except Exception as exc:
                logger.warning("Monitor task exited with error on stop: %s", exc)
            self._task = None
        logger.info("OnChainMonitorService stopped")

    def _enrich_event(
        self,
        raw_event: dict[str, Any],
        *,
        source: str,
        policy: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        evaluation = self._detector.evaluate(raw_event, policy=policy or self._policy)
        raw_data = dict(raw_event.get("raw_data") or {})
        raw_data["anomaly_indicators"] = list(evaluation["indicators"])

        return {
            "id": str(raw_event.get("id") or f"evt_{uuid.uuid4().hex[:12]}"),
            "tx_hash": str(raw_event.get("tx_hash") or "0x" + "0" * 64),
            "block_number": int(raw_event.get("block_number") or 0),
            "chain_id": int(raw_event.get("chain_id") or self._web3_client.chain_id),
            "event_type": str(evaluation["event_type"]),
            "severity": str(evaluation["severity"]),
            "from_address": str(raw_event.get("from_address") or ""),
            "to_address": str(raw_event.get("to_address") or self._web3_client.vault_address),
            "value_eth": float(raw_event.get("value_eth", 0.0) or 0.0),
            "token_symbol": str(raw_event.get("token_symbol") or "ETH"),
            "summary": str(evaluation["summary"]),
            "raw_data": raw_data,
            "source": source,
            "risk_score": int(evaluation["risk_score"]),
            "status": "DETECTED",
            "created_at": str(raw_event.get("created_at") or _utc_now_iso()),
        }

    async def trigger_scenario(
        self,
        scenario: str,
        value_eth: float | None = None,
        from_address: str | None = None,
    ) -> dict[str, Any]:
        """Generate, evaluate, emit, and return a user-triggered security scenario event."""
        raw_event = self._simulator.generate_event(
            scenario=scenario,
            value_eth=value_eth,
            from_address=from_address,
            vault_address=self._web3_client.vault_address,
            chain_id=self._web3_client.chain_id,
        )
        enriched = self._enrich_event(raw_event, source="user_trigger")
        if self._on_event_callback is not None:
            await self._on_event_callback(enriched)
        return enriched

    async def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=self._poll_interval)
                break
            except asyncio.TimeoutError:
                pass

            try:
                await self._poll_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("OnChainMonitorService poll tick error: %s", exc)

    async def _poll_once(self) -> None:
        emitted_rpc = 0
        if self._mode in ("rpc", "hybrid"):
            emitted_rpc = await self._poll_rpc_logs()

        if self._mode == "simulator":
            await self._emit_simulated_tick()
        elif self._mode == "hybrid":
            if emitted_rpc == 0:
                self._idle_rpc_ticks += 1
                if self._idle_rpc_ticks >= 2:
                    self._idle_rpc_ticks = 0
                    await self._emit_simulated_tick()
            else:
                self._idle_rpc_ticks = 0

    async def _emit_simulated_tick(self) -> None:
        raw_event = self._simulator.generate_event(
            scenario=None,
            vault_address=self._web3_client.vault_address,
            chain_id=self._web3_client.chain_id,
        )
        enriched = self._enrich_event(raw_event, source="simulator")
        if self._on_event_callback is not None:
            await self._on_event_callback(enriched)

    def _mark_log_seen(self, key: str) -> bool:
        if key in self._seen_log_set:
            return False
        if len(self._seen_log_keys) == self._seen_log_keys.maxlen:
            oldest = self._seen_log_keys.popleft()
            self._seen_log_set.discard(oldest)
        self._seen_log_keys.append(key)
        self._seen_log_set.add(key)
        return True

    async def _poll_rpc_logs(self) -> int:
        status = await self._web3_client.get_status()
        if not status.get("rpc_connected"):
            return 0

        latest_block = int(status.get("latest_block", 0))
        if latest_block <= 0:
            return 0

        if self._last_polled_block is None:
            from_block = max(0, latest_block - 10)
        else:
            from_block = self._last_polled_block + 1
            if from_block > latest_block:
                return 0
            # Bound lookback window for public RPC rate limits
            from_block = max(from_block, latest_block - 250)

        logs = await self._web3_client.fetch_recent_logs(
            from_block=from_block,
            to_block=latest_block,
            addresses=self._watched_addresses,
        )
        self._last_polled_block = latest_block

        emitted = 0
        for log in logs:
            tx_hash = str(log.get("transactionHash", ""))
            log_idx = int(log.get("logIndex", 0))
            if not self._mark_log_seen(f"{tx_hash}:{log_idx}"):
                continue

            decoded = self._decoder.decode_log(log)
            raw_event = self._decoded_log_to_raw_event(decoded)
            enriched = self._enrich_event(raw_event, source="rpc")
            if self._on_event_callback is not None:
                await self._on_event_callback(enriched)
            emitted += 1
        return emitted

    def _decoded_log_to_raw_event(self, decoded: dict[str, Any]) -> dict[str, Any]:
        args = dict(decoded.get("args") or {})
        flags = dict(decoded.get("flags") or {})
        emitter = str(decoded.get("address") or self._web3_client.vault_address)

        from_addr = str(
            args.get("from")
            or args.get("owner")
            or args.get("sender")
            or args.get("caller")
            or args.get("actor")
            or args.get("recipient")
            or emitter
        )
        to_addr = str(
            args.get("to")
            or args.get("spender")
            or args.get("recipient")
            or emitter
        )
        value_eth = float(args.get("value_eth", 0.0) or 0.0)
        is_token_emitter = emitter.lower() == self._web3_client.token_address.lower()
        token_symbol = "AGST" if is_token_emitter else "ETH"

        raw_data: dict[str, Any] = {
            "decoded_event": decoded.get("event_name"),
            "signature": decoded.get("signature"),
            "topic0": decoded.get("topic0"),
            **args,
            **flags,
        }

        return {
            "id": f"evt_{uuid.uuid4().hex[:12]}",
            "tx_hash": str(decoded.get("tx_hash") or "0x" + "0" * 64),
            "block_number": int(decoded.get("block_number") or 0),
            "chain_id": self._web3_client.chain_id,
            "event_type": str(decoded.get("event_type_hint") or "NORMAL_TRANSFER"),
            "from_address": from_addr,
            "to_address": to_addr,
            "value_eth": value_eth,
            "token_symbol": token_symbol,
            "source": "rpc",
            "created_at": _utc_now_iso(),
            "raw_data": raw_data,
        }
