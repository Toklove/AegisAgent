"""Comprehensive pytest suite for AegisAgent FastAPI + LangGraph backend."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.database import create_engine_and_session
from app.main import create_app
from app.ws import ConnectionManager


class FakeWeb3Client:
    """Deterministic in-memory Web3TestnetClient double strictly matching API_CONTRACT.md."""

    def __init__(self) -> None:
        self.vault_paused = False
        self.vault_balance_eth = 4.85
        self.latest_block = 7210500

    async def get_status(self) -> dict[str, Any]:
        return {
            "chain_id": settings.CHAIN_ID,
            "chain_name": settings.CHAIN_NAME,
            "rpc_connected": False,
            "execution_mode": "SIMULATED",
            "latest_block": self.latest_block,
            "gas_price_gwei": 1.85,
            "guardian_address": "0xGuardian00000000000000000000000000000001",
            "guardian_balance_eth": 1.42,
            "vault_address": settings.VAULT_CONTRACT_ADDRESS,
            "vault_balance_eth": self.vault_balance_eth,
            "vault_paused": self.vault_paused,
            "token_address": settings.TOKEN_CONTRACT_ADDRESS,
            "block_explorer_url": settings.BLOCK_EXPLORER_URL,
        }

    async def inspect_address(self, address: str) -> dict[str, Any]:
        is_attacker = address.lower().startswith("0xd3ad") or address.lower().startswith("0xbad")
        return {
            "address": address,
            "balance_eth": 0.12 if is_attacker else 4.85,
            "is_contract": not is_attacker,
            "tx_count": 2 if is_attacker else 148,
            "code_size": 0 if is_attacker else 4120,
            "risk_hints": ["fresh_address", "high_priority_fee"] if is_attacker else [],
        }

    async def simulate_action(
        self,
        action: str,
        amount_eth: float = 0.0,
        reason: str = "",
        target_address: str | None = None,
    ) -> dict[str, Any]:
        return {
            "ok": True,
            "estimated_gas": 46200,
            "gas_cost_eth": 0.000085,
            "calldata": "0x8456cb59",
            "summary": f"Simulated {action} dry-run succeeded ({reason or 'ok'})",
            "warnings": [],
        }

    async def execute_action(
        self,
        action: str,
        amount_eth: float = 0.0,
        reason: str = "",
        target_address: str | None = None,
    ) -> dict[str, Any]:
        self.latest_block += 1
        if action == "PAUSE_VAULT":
            self.vault_paused = True
        elif action == "UNPAUSE_VAULT":
            self.vault_paused = False
        elif action == "DEPOSIT":
            self.vault_balance_eth = round(self.vault_balance_eth + amount_eth, 4)
        elif action == "WITHDRAW":
            self.vault_balance_eth = round(max(0.0, self.vault_balance_eth - amount_eth), 4)
        tx_hash = f"0x{uuid.uuid4().hex}{uuid.uuid4().hex}"
        return {
            "ok": True,
            "tx_hash": tx_hash,
            "mode": "SIMULATED",
            "explorer_url": f"{settings.BLOCK_EXPLORER_URL}/tx/{tx_hash}",
            "block_number": self.latest_block,
            "gas_used": 44800,
            "vault_paused": self.vault_paused,
            "vault_balance_eth": self.vault_balance_eth,
            "summary": f"Executed {action} in SIMULATED mode",
        }


class FakeMonitorService:
    """Deterministic OnChainMonitorService double matching API_CONTRACT.md."""

    def __init__(self) -> None:
        self._running = False

    async def start(self) -> None:
        self._running = True

    async def stop(self) -> None:
        self._running = False

    def is_running(self) -> bool:
        return self._running

    async def trigger_scenario(
        self,
        scenario: str,
        value_eth: float | None = None,
        from_address: str | None = None,
    ) -> dict[str, Any]:
        mapping = {
            "WHALE_DRAIN": ("WHALE_TRANSFER", "CRITICAL", 92, value_eth or 18.5, "ETH"),
            "UNLIMITED_APPROVAL": ("UNLIMITED_APPROVAL", "HIGH", 85, value_eth or 0.0, "MRSK"),
            "FLASH_LOAN_ANOMALY": ("FLASH_LOAN_ANOMALY", "CRITICAL", 95, value_eth or 120.0, "ETH"),
            "PROXY_UPGRADE": ("PROXY_UPGRADE", "CRITICAL", 91, value_eth or 0.0, "ETH"),
            "NORMAL_TRANSFER": ("NORMAL_TRANSFER", "INFO", 14, value_eth or 0.25, "ETH"),
        }
        event_type, severity, risk_score, val, symbol = mapping[scenario]
        return {
            "id": f"evt-test-{uuid.uuid4().hex[:10]}",
            "tx_hash": f"0x{uuid.uuid4().hex}{uuid.uuid4().hex}",
            "block_number": 7210505,
            "chain_id": settings.CHAIN_ID,
            "event_type": event_type,
            "severity": severity,
            "from_address": from_address or "0xD3aD00000000000000000000000000000000bEEF",
            "to_address": settings.VAULT_CONTRACT_ADDRESS,
            "value_eth": val,
            "token_symbol": symbol,
            "summary": f"Injected scenario {scenario} ({val} {symbol})",
            "raw_data": {"scenario": scenario, "anomaly_indicators": [scenario.lower()]},
            "source": "user_trigger",
            "risk_score": risk_score,
            "status": "DETECTED",
        }


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    db_file = tmp_path / "test_aegis.db"
    eng, sf = create_engine_and_session(f"sqlite+aiosqlite:///{db_file}")
    test_app = create_app(
        session_factory=sf,
        target_engine=eng,
        web3_client_instance=FakeWeb3Client(),
        monitor_service_instance=FakeMonitorService(),
        ws_manager_instance=ConnectionManager(),
        start_monitor=False,
    )
    with TestClient(test_app) as test_client:
        yield test_client


def test_health_endpoint(client: TestClient) -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert "monitor_mode" in data
    assert "llm_provider" in data


def test_overview_seeded_data(client: TestClient) -> None:
    resp = client.get("/api/overview")
    assert resp.status_code == 200
    data = resp.json()
    kpis = data["kpis"]
    assert kpis["monitored_targets"] == 3
    assert kpis["total_events"] == 3
    assert kpis["pending_approvals"] == 1
    assert kpis["mitigated_threats"] == 1
    assert kpis["avg_risk_score"] > 0
    assert data["testnet"]["chain_id"] == settings.CHAIN_ID
    assert len(data["recent_events"]) == 3
    assert len(data["recent_runs"]) == 2


def test_watchlist_crud(client: TestClient) -> None:
    initial = client.get("/api/watchlist").json()
    assert len(initial) == 3

    create_resp = client.post(
        "/api/watchlist",
        json={
            "label": "Arbitrum Bridge Guard",
            "address": "0xAbCd000000000000000000000000000000009999",
            "kind": "protocol",
        },
    )
    assert create_resp.status_code == 200
    created = create_resp.json()
    assert created["label"] == "Arbitrum Bridge Guard"
    assert created["kind"] == "protocol"
    assert created["active"] is True

    after_create = client.get("/api/watchlist").json()
    assert len(after_create) == 4

    del_resp = client.delete(f"/api/watchlist/{created['id']}")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"deleted": True, "id": created["id"]}

    missing = client.delete(f"/api/watchlist/{created['id']}")
    assert missing.status_code == 404


def test_inject_scenario_triggers_langgraph_and_hitl_approve(client: TestClient) -> None:
    inject_resp = client.post(
        "/api/events/inject",
        json={"scenario": "WHALE_DRAIN", "value_eth": 22.5},
    )
    assert inject_resp.status_code == 200
    body = inject_resp.json()
    event = body["event"]
    run = body["agent_run"]

    assert event["event_type"] == "WHALE_TRANSFER"
    assert event["severity"] == "CRITICAL"
    assert run["event_id"] == event["id"]
    assert run["risk_score"] >= 80
    assert run["recommended_action"] == "PAUSE_VAULT"
    assert run["policy_decision"] == "REQUIRE_APPROVAL"
    assert run["simulation_ok"] is True
    assert run["status"] == "PENDING_APPROVAL"
    assert run["tx_hash"] is None

    trace_nodes = [step["node"] for step in run["trace"]]
    assert trace_nodes == [
        "monitor_ingest",
        "onchain_enrich",
        "risk_analyzer",
        "policy_guard",
        "tx_simulator",
        "hitl_gate",
    ]

    # Approve via HITL endpoint -> executes testnet_executor_node
    approve_resp = client.post(
        f"/api/agent/runs/{run['id']}/approve",
        json={"note": "Confirmed exploit pattern, execute vault pause."},
    )
    assert approve_resp.status_code == 200
    approved = approve_resp.json()
    assert approved["status"] == "APPROVED"
    assert approved["tx_hash"] is not None
    assert approved["tx_mode"] == "SIMULATED"
    assert approved["trace"][-1]["node"] == "testnet_executor"
    assert approved["trace"][-1]["status"] == "completed"

    # Vault should now be paused in testnet status
    status = client.get("/api/testnet/status").json()
    assert status["vault_paused"] is True

    # Double-approving should return 409 Conflict
    second = client.post(f"/api/agent/runs/{run['id']}/approve", json={})
    assert second.status_code == 409


def test_hitl_reject_flow(client: TestClient) -> None:
    inject_resp = client.post(
        "/api/events/inject",
        json={"scenario": "UNLIMITED_APPROVAL"},
    )
    assert inject_resp.status_code == 200
    run = inject_resp.json()["agent_run"]
    assert run["status"] == "PENDING_APPROVAL"
    assert run["recommended_action"] == "REVOKE_APPROVAL"

    reject_resp = client.post(
        f"/api/agent/runs/{run['id']}/reject",
        json={"note": "Whitelisted internal router migration."},
    )
    assert reject_resp.status_code == 200
    rejected = reject_resp.json()
    assert rejected["status"] == "REJECTED"
    assert rejected["tx_hash"] is None
    assert "Whitelisted internal router migration." in rejected["assistant_message"]


def test_direct_agent_run_auto_execute_override_and_normal_chat(client: TestClient) -> None:
    # Auto-execute override runs all 7 nodes end-to-end
    auto_resp = client.post(
        "/api/agent/run",
        json={
            "prompt": "Emergency flash loan attack detected — pause the vault immediately!",
            "auto_execute_override": True,
        },
    )
    assert auto_resp.status_code == 200
    auto_run = auto_resp.json()
    assert auto_run["policy_decision"] == "AUTO_EXECUTE"
    assert auto_run["status"] == "COMPLETED"
    assert auto_run["tx_hash"] is not None
    assert auto_run["tx_mode"] == "SIMULATED"
    assert [step["node"] for step in auto_run["trace"]] == [
        "monitor_ingest",
        "onchain_enrich",
        "risk_analyzer",
        "policy_guard",
        "tx_simulator",
        "hitl_gate",
        "testnet_executor",
    ]

    # Informational prompt completes at policy_guard with LOG_ONLY
    info_resp = client.post(
        "/api/agent/run",
        json={"prompt": "Check current security posture and vault status."},
    )
    assert info_resp.status_code == 200
    info_run = info_resp.json()
    assert info_run["policy_decision"] == "LOG_ONLY"
    assert info_run["status"] == "COMPLETED"
    assert info_run["tx_hash"] is None
    assert [step["node"] for step in info_run["trace"]] == [
        "monitor_ingest",
        "onchain_enrich",
        "risk_analyzer",
        "policy_guard",
    ]


def test_policy_list_and_patch(client: TestClient) -> None:
    policies = client.get("/api/policies").json()
    assert len(policies) == 2
    primary = policies[0]

    patch_resp = client.patch(
        f"/api/policies/{primary['id']}",
        json={
            "auto_execute": True,
            "auto_pause_threshold": 85,
            "max_transfer_eth": 3.5,
        },
    )
    assert patch_resp.status_code == 200
    updated = patch_resp.json()
    assert updated["auto_execute"] is True
    assert updated["auto_pause_threshold"] == 85
    assert updated["max_transfer_eth"] == 3.5

    not_found = client.patch("/api/policies/nonexistent", json={"enabled": False})
    assert not_found.status_code == 404


def test_testnet_simulate_execute_and_websocket(client: TestClient) -> None:
    sim_resp = client.post(
        "/api/testnet/simulate",
        json={"action": "DEPOSIT", "amount_eth": 1.25, "reason": "Test liquidity top-up"},
    )
    assert sim_resp.status_code == 200
    sim = sim_resp.json()
    assert sim["ok"] is True
    assert sim["estimated_gas"] > 0
    assert sim["calldata"].startswith("0x")

    with client.websocket_connect("/ws/events") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "heartbeat"
        assert "timestamp" in hello

        exec_resp = client.post(
            "/api/testnet/execute",
            json={"action": "DEPOSIT", "amount_eth": 1.25, "reason": "Test deposit"},
        )
        assert exec_resp.status_code == 200
        tx = exec_resp.json()
        assert tx["ok"] is True
        assert tx["mode"] == "SIMULATED"
        assert tx["tx_hash"].startswith("0x")
        assert tx["vault_balance_eth"] == pytest.approx(6.10, rel=1e-3)

        ws_msg = ws.receive_json()
        assert ws_msg["type"] == "testnet_tx"
        assert ws_msg["payload"]["tx_hash"] == tx["tx_hash"]
