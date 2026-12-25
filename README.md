<div align="center">

# 🛡️ AegisAgent

**Autonomous AI On-Chain Security Guardian & EVM Testnet Execution Platform**

[![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![Ant Design](https://img.shields.io/badge/Ant%20Design-6-1677FF?logo=antdesign&logoColor=white)](https://ant.design/)
[![i18n](https://img.shields.io/badge/i18n-中文%20%2F%20EN-22d3ee)](#key-features)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![LangGraph](https://img.shields.io/badge/LangGraph-StateGraph-1C3C3C?logo=langchain&logoColor=white)](https://langchain-ai.github.io/langgraph/)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.24-363636?logo=solidity&logoColor=white)](https://soliditylang.org/)
[![wagmi](https://img.shields.io/badge/wagmi%20%2B%20viem-v2-3B82F6)](https://wagmi.sh/)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)

[English Overview](#overview) · [中文简介](#中文简介) · [Architecture](#system-architecture) · [Quickstart](#quickstart-zero-config) · [Testnet Deployment](#live-testnet-deployment-sepolia--base-sepolia) · [API Reference](#api--websocket-overview)

</div>

---

## Live Preview

<p align="center">
  <img src="./docs/assets/aegis-command-center-zh.png" alt="AegisAgent Command Center (Ant Design Dark + Bilingual i18n)" width="100%" />
</p>
<p align="center">
  <img src="./docs/assets/aegis-testnet-lab.png" alt="AegisAgent Testnet Lab & eth_call Simulator" width="100%" />
</p>

> **Zero-Config Out of the Box**: Works immediately in `MONITOR_MODE=simulator` without any RPC URL, private key, or LLM API key — while seamlessly switching to live **Ethereum Sepolia / Base Sepolia / Arbitrum Sepolia** RPC monitoring, OpenAI/Anthropic/Gemini reasoning, and real on-chain Guardian execution when keys are configured.

---

## Overview

**AegisAgent** is a full-stack Web3 AI Security Operations Center (SOC) that monitors EVM contracts and wallets in real time, investigates anomalies through a **7-node LangGraph `StateGraph`**, enforces configurable guardrail policies, dry-runs protective transactions via `eth_call` before signing, and executes defensive actions (`pauseByGuardian`, `revokeApproval`, `emergencyRescue`) with optional **Human-in-the-Loop (HITL)** operator approval.

### 中文简介

**AegisAgent** 是一个全栈 **Web3 AI 链上安全守卫与测试网自主执行平台**，整合了：
- **Next.js 15 安全指挥中心**：实时 WebSocket 事件推送、7 节点 LangGraph 推理链路可视化、人工审批（HITL）闸门、护栏策略配置，以及支持「后端 Guardian Relayer + 浏览器 MetaMask (`wagmi` + `viem`)」双模式的测试网交互实验室。
- **FastAPI + LangGraph 后端**：基于 `StateGraph` 的多节点风控编排流水线，支持接入 OpenAI / Anthropic / Gemini 大模型，同时内置零配置启发式安全推理引擎与异步 SQLite 持久化。
- **链上数据监控引擎**：支持 Ethereum Sepolia / Base Sepolia / Arbitrum Sepolia / 本地 Anvil 的实时 RPC 日志轮询、ERC-20/Vault/Proxy ABI 解码、多因子异常检测，以及高保真攻防模拟器。
- **测试网智能合约套件**：无外部依赖的 `AegisGuardianVault.sol` 与 `MockRiskToken.sol`，内置 Foundry 测试、完整 JSON ABI 与 `web3.py` 一键部署/演练脚本。

---

## Key Features

| Module | Capabilities |
| :--- | :--- |
| **Next.js 15 + Ant Design UI** | Full Ant Design 6 dark SOC component library (`Menu`, `Select`, `Table`, `Dropdown`, `Switch`, `Slider`, `InputNumber`, `Segmented`, `Popconfirm`), built-in **中文 / EN bilingual i18n** (synced with AntD locale), real-time KPIs, threat radar, and one-click Attack Injector. |
| **LangGraph 7-Node Guardian** | Deterministic `StateGraph` pipeline (`monitor_ingest` → `onchain_enrich` → `risk_analyzer` → `policy_guard` → `tx_simulator` → `hitl_gate` → `testnet_executor`) with per-node latency, JSON trace inspector, and resumable HITL approval gates. |
| **On-Chain Monitor Engine** | Async EVM log polling & ABI/calldata decoding for ERC-20 `Transfer` / `Approval` (`MAX_UINT256` detection), EIP-1967 proxy upgrades, `AegisGuardianVault` events, and rolling-window burst/velocity anomaly scoring. |
| **Dual-Mode Testnet Lab** | **Relayer Mode**: Backend `web3.py` `eth_call` dry-run simulation (gas estimate + ABI calldata + warnings) & execution with block explorer links.<br>**Wallet Mode**: Direct browser wallet (`wagmi` + `viem`) reads & writes on Sepolia / Base Sepolia / Arbitrum Sepolia. |
| **Guardrail Policy Engine** | Live-editable thresholds (`max_transfer_eth`, `hitl_threshold`, `auto_pause_threshold`), unlimited-approval shield, `auto_execute` toggle, and action allowlists synced hot to both monitor & agent. |
| **Testnet Smart Contracts** | Standalone Solidity `0.8.24` contracts (`AegisGuardianVault.sol`, `MockRiskToken.sol`) with custom reentrancy guard, 24h withdrawal limits, guardian circuit breaker, emergency rescue, and Foundry test suite. |

---

## System Architecture

```mermaid
flowchart LR
    subgraph FE["Next.js 15 Frontend (:3000)"]
        UI1["Command Center & KPIs"]
        UI2["On-Chain Monitor & Watchlist"]
        UI3["LangGraph Console & HITL"]
        UI4["Testnet Lab (Relayer + wagmi)"]
        UI5["Guardrail Policies"]
    end

    subgraph BE["FastAPI + LangGraph Backend (:8000)"]
        API["REST /api/* & WS /ws/events"]
        MON["On-Chain Monitor<br/>(RPC / Hybrid / Simulator)"]
        DB[("SQLite / SQLAlchemy")]
        subgraph LG["LangGraph 7-Node StateGraph"]
            N1["1. monitor_ingest"] --> N2["2. onchain_enrich"]
            N2 --> N3["3. risk_analyzer<br/>(LLM / Heuristic)"]
            N3 --> N4["4. policy_guard"]
            N4 -->|"Actionable"| N5["5. tx_simulator<br/>(eth_call)"]
            N5 --> N6["6. hitl_gate"]
            N6 -->|"Approved / Auto"| N7["7. testnet_executor"]
        end
        W3["Web3 Testnet Client"]
    end

    subgraph CHAIN["EVM Testnet (Sepolia / Base Sepolia / Anvil)"]
        VAULT["AegisGuardianVault.sol"]
        TOKEN["MockRiskToken.sol (AGST)"]
    end

    FE <-->|"REST + WebSocket"| API
    MON -->|"Detected Anomalies"| N1
    API <--> DB
    N2 <--> W3
    N5 <--> W3
    N7 --> W3
    W3 <-->|"JSON-RPC / Signed TX"| CHAIN
    UI4 -.->|"Direct Wallet TX (MetaMask)"| CHAIN
```

More technical details:
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — System design & operating modes
- [docs/API_CONTRACT.md](./docs/API_CONTRACT.md) — Shared REST, WebSocket, and internal Python contracts

---

## Quickstart (Zero-Config)

Default configuration runs with `MONITOR_MODE=simulator` and `LLM_PROVIDER=auto` (automatic heuristic fallback when no LLM key is set).

### Option 1: Docker Compose (Fastest)

```bash
cp .env.example .env
docker compose up --build
```

Open:
- **Command Center UI**: http://localhost:3000
- **Backend Swagger Docs**: http://localhost:8000/docs

### Option 2: Local Development (`uv` + `pnpm`/`npm`)

**Prerequisites**: Python 3.11+ (`uv`), Node.js 20+ (`pnpm` or `npm`).

1. **Create `.env`**:
   ```bash
   cp .env.example .env
   ```

2. **Start FastAPI + LangGraph Backend (`:8000`)**:
   ```bash
   cd backend
   uv sync --python 3.12
   uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

3. **Start Next.js Frontend (`:3000`)**:
   ```bash
   cd frontend
   pnpm install   # or: npm install
   pnpm dev       # or: npm run dev
   ```

4. **Run Backend Test Suite**:
   ```bash
   cd backend
   uv run pytest -v
   ```

---

## Live Testnet Deployment (Sepolia / Base Sepolia)

To switch from Simulator Mode to **Live EVM Testnet Mode**:

1. **Configure `.env`**:
   ```env
   MONITOR_MODE=hybrid
   CHAIN_ID=11155111
   CHAIN_NAME=Ethereum Sepolia
   WEB3_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/<YOUR_KEY>
   GUARDIAN_PRIVATE_KEY=0x<YOUR_TESTNET_GUARDIAN_KEY>

   # Optional: enable LLM reasoning (OpenAI / Anthropic / Gemini)
   LLM_PROVIDER=auto
   OPENAI_API_KEY=sk-...
   ```

2. **Deploy `AegisGuardianVault` & `MockRiskToken` to Testnet**:
   ```bash
   make deploy-testnet
   ```
   The script compiles both Solidity contracts, deploys them to your configured RPC, saves metadata to `contracts/deployments.json`, and prints the exact `.env` lines (`VAULT_CONTRACT_ADDRESS`, `TOKEN_CONTRACT_ADDRESS`, `NEXT_PUBLIC_VAULT_ADDRESS`, `NEXT_PUBLIC_TOKEN_ADDRESS`).

3. **Trigger Real Testnet Demo Transactions** (or use **Testnet Lab → Direct Browser Wallet Mode** in the UI):
   ```bash
   cd contracts
   uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action deposit --amount 0.05
   uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action unlimited-approve
   uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py --action flag
   ```

4. **Run Foundry Smart Contract Tests** (optional, requires [Foundry](https://book.getfoundry.sh/)):
   ```bash
   cd contracts && forge test -vvv
   ```

---

## API & WebSocket Overview

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health, monitor mode & active LLM provider |
| `GET` | `/api/overview` | Command Center KPIs, testnet telemetry, recent events & runs |
| `GET / POST / DELETE` | `/api/watchlist` | Manage monitored vaults, wallets, ERC-20 tokens & protocols |
| `GET` | `/api/events` | Filterable stream of detected on-chain events |
| `POST` | `/api/events/inject` | Inject realistic attack scenario (`WHALE_DRAIN`, `UNLIMITED_APPROVAL`, etc.) |
| `GET / POST` | `/api/agent/runs` · `/api/agent/run` | List runs or execute natural-language LangGraph security analysis |
| `POST` | `/api/agent/runs/{id}/approve` · `/reject` | Human-in-the-Loop (HITL) approval / rejection & resumed execution |
| `GET / PATCH` | `/api/policies` | Read and live-update guardrail thresholds & allowed actions |
| `GET / POST` | `/api/testnet/status` · `simulate` · `execute` | Query testnet telemetry, run `eth_call` dry-run, or execute guardian tx |
| `WS` | `/ws/events` | Real-time broadcast (`event_detected`, `agent_trace`, `agent_run_updated`, `testnet_tx`) |

---

## Project Structure

```text
aegis-agent/
├── docs/
│   ├── ARCHITECTURE.md            # System architecture & operating modes
│   ├── API_CONTRACT.md            # Shared REST / WebSocket / Python contract
│   └── assets/                    # UI screenshots for documentation
├── contracts/
│   ├── foundry.toml               # Foundry config (Solidity 0.8.24)
│   ├── src/
│   │   ├── AegisGuardianVault.sol # Protected ETH vault with guardian pause & rescue
│   │   └── MockRiskToken.sol      # Testnet ERC-20 (AGST) for approval/revoke demos
│   ├── test/
│   │   └── AegisGuardianVault.t.sol
│   ├── abi/                       # Verified JSON ABIs consumed by backend & frontend
│   └── scripts/
│       ├── deploy_testnet.py      # One-click Python web3.py testnet deployer
│       └── trigger_demo_tx.py     # Live testnet demo tx generator
├── backend/
│   ├── pyproject.toml             # uv / Python 3.12 project & dependencies
│   ├── Dockerfile
│   ├── app/
│   │   ├── main.py                # FastAPI entrypoint, orchestrator & /ws/events
│   │   ├── api/routes.py          # REST API endpoints
│   │   ├── agent/                 # 7-node LangGraph StateGraph + LLM/Heuristic reasoner
│   │   ├── monitor/               # RPC poller, ABI decoder, anomaly detector & simulator
│   │   └── web3_client/           # AsyncWeb3 testnet client & stateful simulator
│   └── tests/test_aegis.py        # End-to-end pytest suite (REST + LangGraph + WS)
├── frontend/
│   ├── package.json               # Next.js 15, React 19, Tailwind CSS, wagmi, viem
│   ├── Dockerfile
│   └── src/
│       ├── app/                   # App Router layout, providers & main SOC shell
│       ├── components/            # Dashboard, Monitor, AgentConsole, LangGraphTrace, TestnetLab, Policies
│       └── lib/                   # Typed API client, WS hook, wagmi config & contract ABIs
├── docker-compose.yml             # Full-stack containerized deployment
├── Makefile                       # Dev, test & deployment shortcuts
├── .env.example                   # Configuration template
└── LICENSE                        # MIT License
```

---

## Security Notice

- **Testnet Only by Default**: Never put mainnet private keys with real funds into `.env`. Always test with dedicated Sepolia / Base Sepolia testnet keys.
- **HITL Guardrails**: By default `auto_execute` is `false`, requiring explicit operator confirmation before any protective transaction is broadcast.

---

## License

Released under the [MIT License](./LICENSE).
