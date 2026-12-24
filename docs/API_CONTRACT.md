# AegisAgent Shared API & Module Contract

Every module (backend API, monitor engine, web3 client, contracts, and Next.js frontend) MUST strictly conform to the types, endpoints, and event payloads defined below.

## 1. Environment Variables
- `BACKEND_PORT=8000`
- `FRONTEND_PORT=3000`
- `NEXT_PUBLIC_API_URL=http://localhost:8000`
- `NEXT_PUBLIC_WS_URL=ws://localhost:8000/ws/events`
- `DATABASE_URL=sqlite+aiosqlite:///./aegis_agent.db`
- `MONITOR_MODE=simulator` (`simulator` | `hybrid` | `rpc`)
- `POLL_INTERVAL_SECONDS=6`
- `CHAIN_ID=11155111` (Sepolia default; supports `84532` Base Sepolia, `421614` Arbitrum Sepolia, `31337` Anvil)
- `CHAIN_NAME=Ethereum Sepolia`
- `WEB3_RPC_URL=` (optional; fallback to simulator if unset)
- `GUARDIAN_PRIVATE_KEY=` (optional; dry-run execution if unset)
- `VAULT_CONTRACT_ADDRESS=0x742d35Cc6634C0532925a3b844Bc454e4438f44e`
- `TOKEN_CONTRACT_ADDRESS=0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984`
- `BLOCK_EXPLORER_URL=https://sepolia.etherscan.io`
- `LLM_PROVIDER=auto` (`auto` | `openai` | `anthropic` | `gemini` | `heuristic`)
- `OPENAI_API_KEY=` / `ANTHROPIC_API_KEY=` / `GEMINI_API_KEY=`

## 2. Core Domain Models (JSON Shapes)

### WatchlistItem
```json
{
  "id": "string",
  "label": "Aegis Primary Vault",
  "address": "0x...",
  "kind": "vault | wallet | token | protocol",
  "chain_id": 11155111,
  "active": true,
  "created_at": "ISO-8601"
}
```

### OnChainEvent
```json
{
  "id": "string",
  "tx_hash": "0x...",
  "block_number": 7210450,
  "chain_id": 11155111,
  "event_type": "WHALE_TRANSFER | UNLIMITED_APPROVAL | FLASH_LOAN_ANOMALY | PROXY_UPGRADE | VAULT_WITHDRAWAL | GUARDIAN_PAUSED | NORMAL_TRANSFER",
  "severity": "CRITICAL | HIGH | MEDIUM | LOW | INFO",
  "from_address": "0x...",
  "to_address": "0x...",
  "value_eth": 12.5,
  "token_symbol": "ETH",
  "summary": "Large withdrawal attempt exceeding guardrail threshold",
  "raw_data": {},
  "source": "rpc | simulator | user_trigger",
  "risk_score": 88,
  "status": "DETECTED | ANALYZING | MITIGATED | PENDING_APPROVAL | DISMISSED",
  "created_at": "ISO-8601"
}
```

### TraceStep (LangGraph Node Execution)
```json
{
  "node": "monitor_ingest | onchain_enrich | risk_analyzer | policy_guard | tx_simulator | hitl_gate | testnet_executor",
  "status": "completed | waiting | skipped | failed",
  "duration_ms": 42,
  "summary": "string",
  "details": {}
}
```

### AgentRun
```json
{
  "id": "string",
  "trigger_type": "event | chat | testnet_action",
  "event_id": "string | null",
  "prompt": "string",
  "risk_score": 88,
  "threat_category": "string",
  "recommended_action": "PAUSE_VAULT | REVOKE_APPROVAL | EMERGENCY_RESCUE | MONITOR_ONLY | NONE",
  "policy_decision": "AUTO_EXECUTE | REQUIRE_APPROVAL | LOG_ONLY | BLOCKED",
  "simulation_ok": true,
  "simulation_summary": "string",
  "status": "COMPLETED | PENDING_APPROVAL | APPROVED | REJECTED | FAILED",
  "assistant_message": "string",
  "tx_hash": "string | null",
  "tx_mode": "ONCHAIN | SIMULATED | null",
  "trace": [/* TraceStep[] */],
  "created_at": "ISO-8601",
  "updated_at": "ISO-8601"
}
```

### GuardrailPolicy
```json
{
  "id": "string",
  "name": "string",
  "description": "string",
  "enabled": true,
  "max_transfer_eth": 5.0,
  "block_unlimited_approval": true,
  "auto_pause_threshold": 90,
  "hitl_threshold": 65,
  "auto_execute": false,
  "allowed_actions": ["PAUSE_VAULT", "REVOKE_APPROVAL", "EMERGENCY_RESCUE"]
}
```

### TestnetStatus
```json
{
  "chain_id": 11155111,
  "chain_name": "Ethereum Sepolia",
  "rpc_connected": false,
  "execution_mode": "ONCHAIN | SIMULATED",
  "latest_block": 7210450,
  "gas_price_gwei": 1.85,
  "guardian_address": "0x...",
  "guardian_balance_eth": 1.42,
  "vault_address": "0x...",
  "vault_balance_eth": 4.85,
  "vault_paused": false,
  "token_address": "0x...",
  "block_explorer_url": "https://sepolia.etherscan.io"
}
```

## 3. REST API Endpoints

- `GET /api/health` -> `{"status": "ok", "monitor_mode": "...", "llm_provider": "..."}`
- `GET /api/overview` -> `{ "kpis": { "monitored_targets": int, "total_events": int, "critical_alerts": int, "pending_approvals": int, "mitigated_threats": int, "avg_risk_score": float }, "testnet": TestnetStatus, "recent_events": OnChainEvent[], "recent_runs": AgentRun[] }`
- `GET /api/watchlist` -> `WatchlistItem[]`
- `POST /api/watchlist` -> body `{label, address, kind, chain_id?}` -> `WatchlistItem`
- `DELETE /api/watchlist/{item_id}` -> `{"deleted": true, "id": "..."}`
- `GET /api/events?severity=&limit=50` -> `OnChainEvent[]`
- `POST /api/events/inject` -> body `{scenario: "WHALE_DRAIN" | "UNLIMITED_APPROVAL" | "FLASH_LOAN_ANOMALY" | "PROXY_UPGRADE" | "NORMAL_TRANSFER", value_eth?: number, from_address?: string}` -> `{ "event": OnChainEvent, "agent_run": AgentRun }`
- `GET /api/agent/runs?limit=30` -> `AgentRun[]`
- `POST /api/agent/run` -> body `{prompt: string, event_id?: string, auto_execute_override?: boolean}` -> `AgentRun`
- `POST /api/agent/runs/{run_id}/approve` -> body `{note?: string}` -> `AgentRun`
- `POST /api/agent/runs/{run_id}/reject` -> body `{note?: string}` -> `AgentRun`
- `GET /api/policies` -> `GuardrailPolicy[]`
- `PATCH /api/policies/{policy_id}` -> partial `GuardrailPolicy` -> `GuardrailPolicy`
- `GET /api/testnet/status` -> `TestnetStatus`
- `POST /api/testnet/simulate` -> body `{action: "PAUSE_VAULT" | "UNPAUSE_VAULT" | "DEPOSIT" | "WITHDRAW" | "REVOKE_APPROVAL" | "EMERGENCY_RESCUE", amount_eth?: number, reason?: string, target_address?: string}` -> `{ "ok": bool, "estimated_gas": int, "gas_cost_eth": float, "calldata": "0x...", "summary": "string", "warnings": string[] }`
- `POST /api/testnet/execute` -> body `{action: "PAUSE_VAULT" | "UNPAUSE_VAULT" | "DEPOSIT" | "WITHDRAW" | "REVOKE_APPROVAL" | "EMERGENCY_RESCUE", amount_eth?: number, reason?: string, target_address?: string}` -> `{ "ok": bool, "tx_hash": "0x...", "mode": "ONCHAIN | SIMULATED", "explorer_url": "string", "block_number": int, "gas_used": int, "vault_paused": bool, "vault_balance_eth": float, "summary": "string" }`

## 4. WebSocket Protocol (`/ws/events`)
Server broadcasts JSON envelopes:
```json
{
  "type": "event_detected | agent_trace | agent_run_updated | testnet_tx | heartbeat",
  "timestamp": "ISO-8601",
  "payload": {}
}
```

## 5. Internal Python Module Contracts (Between Backend Core & Monitor/Web3)

### `app/web3_client/client.py`
Exports `Web3TestnetClient` class and singleton `web3_client`:
- `async def get_status(self) -> dict` (matches `TestnetStatus`)
- `async def inspect_address(self, address: str) -> dict` (returns `{address, balance_eth, is_contract, tx_count, code_size, risk_hints}`)
- `async def simulate_action(self, action: str, amount_eth: float = 0.0, reason: str = "", target_address: str | None = None) -> dict`
- `async def execute_action(self, action: str, amount_eth: float = 0.0, reason: str = "", target_address: str | None = None) -> dict`

### `app/monitor/detector.py`
Exports `AnomalyDetector` class:
- `def evaluate(self, raw_event: dict, policy: dict | None = None) -> dict` -> returns `{event_type, severity, risk_score, indicators: list[str], summary: str}`

### `app/monitor/decoder.py`
Exports `EventDecoder` class:
- `def decode_log(self, log: dict) -> dict`
- `def decode_calldata(self, calldata: str) -> dict`

### `app/monitor/simulator.py`
Exports `OnChainSimulator` class:
- `def generate_event(self, scenario: str | None = None, value_eth: float | None = None, from_address: str | None = None, vault_address: str | None = None, chain_id: int = 11155111) -> dict`

### `app/monitor/service.py`
Exports `OnChainMonitorService` class:
- `__init__(self, on_event_callback: Callable[[dict], Awaitable[None]], web3_client: Web3TestnetClient)`
- `async def start(self) -> None`
- `async def stop(self) -> None`
- `async def trigger_scenario(self, scenario: str, value_eth: float | None = None, from_address: str | None = None) -> dict`
- `def is_running(self) -> bool`
