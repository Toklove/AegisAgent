"""WebSocket ConnectionManager for /ws/events real-time broadcasts."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger(__name__)


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class ConnectionManager:
    """Tracks connected WebSocket clients and broadcasts structured envelopes."""

    def __init__(self) -> None:
        self.active_connections: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.add(websocket)
        logger.info("WebSocket connected (active=%d)", len(self.active_connections))

    def disconnect(self, websocket: WebSocket) -> None:
        self.active_connections.discard(websocket)
        logger.info("WebSocket disconnected (active=%d)", len(self.active_connections))

    async def send_personal(
        self, websocket: WebSocket, event_type: str, payload: dict[str, Any]
    ) -> None:
        envelope = {
            "type": event_type,
            "timestamp": _utc_iso(),
            "payload": payload,
        }
        try:
            await websocket.send_json(envelope)
        except Exception:
            self.disconnect(websocket)

    async def broadcast(self, event_type: str, payload: dict[str, Any]) -> None:
        if not self.active_connections:
            return
        envelope = {
            "type": event_type,
            "timestamp": _utc_iso(),
            "payload": payload,
        }
        dead_sockets: list[WebSocket] = []
        for connection in list(self.active_connections):
            try:
                await connection.send_json(envelope)
            except Exception:
                dead_sockets.append(connection)
        for dead in dead_sockets:
            self.disconnect(dead)


ws_manager = ConnectionManager()
