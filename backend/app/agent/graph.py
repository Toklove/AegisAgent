"""Compiled LangGraph StateGraph workflow and HITL resume orchestration."""

from __future__ import annotations

import logging
import time
from typing import Any

from app.agent.llm import RiskAnalyzerLLM
from app.agent.nodes import (
    AgentDependencies,
    TraceCallback,
    TxCallback,
    hitl_gate_node,
    monitor_ingest_node,
    onchain_enrich_node,
    policy_guard_node,
    risk_analyzer_node,
    testnet_executor_node,
    tx_simulator_node,
)
from app.agent.state import AegisState

logger = logging.getLogger(__name__)

try:
    from langgraph.graph import END, START, StateGraph

    LANGGRAPH_AVAILABLE = True
except ImportError:  # pragma: no cover - fallback for bare environments
    END = "__end__"
    START = "__start__"
    StateGraph = None  # type: ignore[assignment]
    LANGGRAPH_AVAILABLE = False


def _route_after_policy_guard(state: AegisState) -> str:
    decision = state.get("policy_decision", "LOG_ONLY")
    action = state.get("recommended_action", "NONE")
    if decision in ("AUTO_EXECUTE", "REQUIRE_APPROVAL") and action not in ("NONE", "MONITOR_ONLY"):
        return "tx_simulator"
    return END


def _route_after_hitl_gate(state: AegisState) -> str:
    if state.get("approval_status") == "APPROVED" and state.get("simulation_ok", False):
        return "testnet_executor"
    return END


class AegisAgentWorkflow:
    """Multi-node LangGraph security guardian workflow with HITL resume support."""

    def __init__(
        self,
        *,
        web3_client: Any,
        llm: RiskAnalyzerLLM | None = None,
        emit_trace: TraceCallback | None = None,
        emit_tx: TxCallback | None = None,
    ) -> None:
        self.deps = AgentDependencies(
            web3_client=web3_client,
            llm=llm or RiskAnalyzerLLM(),
            emit_trace=emit_trace,
            emit_tx=emit_tx,
        )
        self._compiled_graph = self._build_graph()

    def _build_graph(self) -> Any:
        if not LANGGRAPH_AVAILABLE or StateGraph is None:
            logger.warning("langgraph is not installed; using sequential async fallback runner")
            return None

        async def _monitor_ingest(state: AegisState) -> AegisState:
            return await monitor_ingest_node(state, self.deps)

        async def _onchain_enrich(state: AegisState) -> AegisState:
            return await onchain_enrich_node(state, self.deps)

        async def _risk_analyzer(state: AegisState) -> AegisState:
            return await risk_analyzer_node(state, self.deps)

        async def _policy_guard(state: AegisState) -> AegisState:
            return await policy_guard_node(state, self.deps)

        async def _tx_simulator(state: AegisState) -> AegisState:
            return await tx_simulator_node(state, self.deps)

        async def _hitl_gate(state: AegisState) -> AegisState:
            return await hitl_gate_node(state, self.deps)

        async def _testnet_executor(state: AegisState) -> AegisState:
            return await testnet_executor_node(state, self.deps)

        graph = StateGraph(AegisState)
        graph.add_node("monitor_ingest", _monitor_ingest)
        graph.add_node("onchain_enrich", _onchain_enrich)
        graph.add_node("risk_analyzer", _risk_analyzer)
        graph.add_node("policy_guard", _policy_guard)
        graph.add_node("tx_simulator", _tx_simulator)
        graph.add_node("hitl_gate", _hitl_gate)
        graph.add_node("testnet_executor", _testnet_executor)

        graph.add_edge(START, "monitor_ingest")
        graph.add_edge("monitor_ingest", "onchain_enrich")
        graph.add_edge("onchain_enrich", "risk_analyzer")
        graph.add_edge("risk_analyzer", "policy_guard")
        graph.add_conditional_edges(
            "policy_guard",
            _route_after_policy_guard,
            {"tx_simulator": "tx_simulator", END: END},
        )
        graph.add_edge("tx_simulator", "hitl_gate")
        graph.add_conditional_edges(
            "hitl_gate",
            _route_after_hitl_gate,
            {"testnet_executor": "testnet_executor", END: END},
        )
        graph.add_edge("testnet_executor", END)

        return graph.compile()

    async def run(self, initial_state: AegisState) -> AegisState:
        """Execute the compiled LangGraph workflow (or fallback runner)."""
        seed_state: AegisState = {
            "trace": [],
            "simulation_ok": True,
            "simulation_summary": "",
            "resumed_from_hitl": False,
            **initial_state,
        }

        if self._compiled_graph is not None:
            result = await self._compiled_graph.ainvoke(seed_state)
            return dict(result)  # type: ignore[return-value]

        # Lightweight sequential fallback when langgraph is unavailable
        state: AegisState = dict(seed_state)  # type: ignore[assignment]
        for fn in (
            monitor_ingest_node,
            onchain_enrich_node,
            risk_analyzer_node,
            policy_guard_node,
        ):
            state.update(await fn(state, self.deps))

        if _route_after_policy_guard(state) == "tx_simulator":
            state.update(await tx_simulator_node(state, self.deps))
            state.update(await hitl_gate_node(state, self.deps))
            if _route_after_hitl_gate(state) == "testnet_executor":
                state.update(await testnet_executor_node(state, self.deps))

        return state

    async def resume_approved_run(
        self,
        run_record: dict[str, Any],
        note: str = "",
    ) -> AegisState:
        """Resume a PENDING_APPROVAL run by recording approval and running testnet_executor."""
        t0 = time.perf_counter()
        existing_trace = list(run_record.get("trace") or [])
        action = str(run_record.get("recommended_action", "PAUSE_VAULT"))

        approval_step = {
            "node": "hitl_gate",
            "status": "completed",
            "duration_ms": max(1, int((time.perf_counter() - t0) * 1000)),
            "summary": (
                f"Operator approved {action}" + (f" (note: {note})" if note else "")
            ),
            "details": {"approval_status": "APPROVED", "operator_note": note},
        }
        existing_trace.append(approval_step)
        if self.deps.emit_trace is not None:
            try:
                await self.deps.emit_trace(
                    {"run_id": run_record.get("id", ""), "step": approval_step}
                )
            except Exception:
                pass

        resumed_state: AegisState = {
            "run_id": str(run_record.get("id", "")),
            "trigger_type": str(run_record.get("trigger_type", "event")),
            "prompt": str(run_record.get("prompt", "")),
            "threat_category": str(run_record.get("threat_category", "HITL Approved Action")),
            "recommended_action": action,
            "policy_decision": str(run_record.get("policy_decision", "REQUIRE_APPROVAL")),
            "simulation_ok": bool(run_record.get("simulation_ok", True)),
            "approval_status": "APPROVED",
            "trace": existing_trace,
            "resumed_from_hitl": True,
            "action_amount_eth": float(run_record.get("action_amount_eth", 0.0)),
            "target_address": run_record.get("target_address"),
        }

        exec_update = await testnet_executor_node(resumed_state, self.deps)
        resumed_state.update(exec_update)

        base_msg = str(run_record.get("assistant_message", "")).strip()
        tx_hash = resumed_state.get("tx_hash")
        tx_mode = resumed_state.get("tx_mode")
        if tx_hash:
            suffix = f" Human operator approved execution; {action} dispatched ({tx_mode}) in tx {tx_hash}."
        else:
            suffix = f" Human operator approved execution, but {action} encountered an execution error."
        if note:
            suffix += f" Operator note: {note}"
        resumed_state["assistant_message"] = (base_msg + suffix).strip()
        return resumed_state
