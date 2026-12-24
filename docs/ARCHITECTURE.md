# AegisAgent Architecture & Design Specification

## 1. Vision
**AegisAgent** is an autonomous AI on-chain security guardian and testnet execution platform. It continuously monitors EVM networks (Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, or local Anvil), analyzes suspicious on-chain behavior via a **LangGraph** multi-node reasoning pipeline, enforces configurable guardrail policies, simulates protective transactions before signing, and executes defensive actions (vault pause, allowance revocation, emergency rescue) with optional **Human-in-the-Loop (HITL)** approval.

## 2. System Topology

```
+-------------------------------------------------------------------+
|                     Next.js 15 Frontend (Port 3000)               |
|  - Command Center (KPIs, Live Feed, LangGraph Trace Visualizer)   |
|  - On-Chain Monitor (Watchlist, Event Stream, Anomaly Filters)    |
|  - AI Agent Console (Chat, Tool Calls, HITL Approve/Reject)       |
|  - Testnet Lab (MetaMask/wagmi, Vault Controls, Attack Simulator) |
|  - Guardrail Policies (Thresholds, Auto-Remediation, Alerts)      |
+--------------------+--------------------------+-------------------+
                     | REST (/api/*)            | WebSocket (/ws/events)
                     v                          v
+-------------------------------------------------------------------+
|                  FastAPI + LangGraph Backend (Port 8000)          |
|  +---------------------+     +---------------------------------+  |
|  | On-Chain Monitor    | --> | LangGraph Guardian Workflow     |  |
|  | - RPC Poller/Logs   |     | 1. monitor_ingest               |  |
|  | - ABI Decoder       |     | 2. onchain_enrich               |  |
|  | - Anomaly Detector  |     | 3. risk_analyzer (LLM/Rules)    |  |
|  | - Hybrid Simulator  |     | 4. policy_guard                 |  |
|  +---------------------+     | 5. tx_simulator (eth_call)      |  |
|            |                 | 6. hitl_gate (interrupt/pass)   |  |
|            v                 | 7. testnet_executor (web3.py)   |  |
|  +---------------------+     +---------------------------------+  |
|  | SQLite (SQLAlchemy) |                     |                    |
|  +---------------------+                     v                    |
|                                   +---------------------+         |
|                                   | Web3 Testnet Client |         |
|                                   +---------------------+         |
+----------------------------------------------|--------------------+
                                               | JSON-RPC / Signed TX
                                               v
+-------------------------------------------------------------------+
|             EVM Testnet (Sepolia / Base Sepolia / Anvil)          |
|  - AegisGuardianVault.sol (Deposit, Withdraw, Guardian Pause)     |
|  - MockRiskToken.sol (ERC-20 Faucet, Unlimited Approval Demo)     |
+-------------------------------------------------------------------+
```

## 3. Directory Structure

```
aegis-agent/
├── docs/
│   ├── ARCHITECTURE.md
│   └── API_CONTRACT.md
├── contracts/
│   ├── foundry.toml
│   ├── src/
│   │   ├── AegisGuardianVault.sol
│   │   └── MockRiskToken.sol
│   ├── test/
│   │   └── AegisGuardianVault.t.sol
│   ├── abi/
│   │   ├── AegisGuardianVault.json
│   │   └── MockRiskToken.json
│   ├── scripts/
│   │   ├── deploy_testnet.py
│   │   └── trigger_demo_tx.py
│   └── README.md
├── backend/
│   ├── pyproject.toml
│   ├── Dockerfile
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── database.py
│   │   ├── models.py
│   │   ├── schemas.py
│   │   ├── ws.py
│   │   ├── api/
│   │   │   └── routes.py
│   │   ├── agent/
│   │   │   ├── state.py
│   │   │   ├── graph.py
│   │   │   ├── nodes.py
│   │   │   └── llm.py
│   │   ├── monitor/
│   │   │   ├── service.py
│   │   │   ├── detector.py
│   │   │   ├── decoder.py
│   │   │   └── simulator.py
│   │   └── web3_client/
│   │       ├── client.py
│   │       └── abi_loader.py
│   └── tests/
│       └── test_aegis.py
├── frontend/
│   ├── package.json
│   ├── next.config.ts
│   ├── tsconfig.json
│   ├── tailwind.config.ts
│   ├── postcss.config.mjs
│   ├── Dockerfile
│   └── src/
│       ├── app/
│       │   ├── layout.tsx
│       │   ├── page.tsx
│       │   ├── globals.css
│       │   └── providers.tsx
│       ├── components/
│       │   ├── Sidebar.tsx
│       │   ├── OverviewDashboard.tsx
│       │   ├── MonitorPanel.tsx
│       │   ├── AgentConsole.tsx
│       │   ├── TestnetLab.tsx
│       │   ├── PolicyManager.tsx
│       │   ├── LangGraphTrace.tsx
│       │   └── WalletConnectButton.tsx
│       └── lib/
│           ├── api.ts
│           ├── types.ts
│           ├── ws.ts
│           ├── wagmi.ts
│           └── abis.ts
├── docker-compose.yml
├── Makefile
├── .env.example
└── README.md
```

## 4. Operating Modes
1. **Zero-Config Demo / Simulator Mode (`MONITOR_MODE=simulator`)**: Works out-of-the-box without RPC keys, private keys, or LLM API keys. Generates realistic Sepolia telemetry, runs the full LangGraph graph using deterministic risk intelligence, simulates `eth_call` dry-runs, and produces traceable simulated tx receipts.
2. **Hybrid Live Testnet Mode (`MONITOR_MODE=hybrid` or `rpc`)**: Connects to Sepolia / Base Sepolia RPC via `WEB3_RPC_URL`, monitors real `AegisGuardianVault` & `MockRiskToken` events, enriches state from live chain RPC, uses OpenAI / Anthropic / Gemini if configured, and signs real guardian transactions with `GUARDIAN_PRIVATE_KEY` (or lets the user sign directly in MetaMask from the Next.js Testnet Lab).
