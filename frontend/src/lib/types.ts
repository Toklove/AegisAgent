export type WatchlistKind = "vault" | "wallet" | "token" | "protocol";

export interface WatchlistItem {
  id: string;
  label: string;
  address: string;
  kind: WatchlistKind;
  chain_id: number;
  active: boolean;
  created_at: string;
}

export interface CreateWatchlistPayload {
  label: string;
  address: string;
  kind: WatchlistKind;
  chain_id?: number;
}

export type OnChainEventType =
  | "WHALE_TRANSFER"
  | "UNLIMITED_APPROVAL"
  | "FLASH_LOAN_ANOMALY"
  | "PROXY_UPGRADE"
  | "VAULT_WITHDRAWAL"
  | "GUARDIAN_PAUSED"
  | "NORMAL_TRANSFER";

export type EventSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";

export type EventSource = "rpc" | "simulator" | "user_trigger";

export type EventStatus =
  | "DETECTED"
  | "ANALYZING"
  | "MITIGATED"
  | "PENDING_APPROVAL"
  | "DISMISSED";

export interface OnChainEvent {
  id: string;
  tx_hash: string;
  block_number: number;
  chain_id: number;
  event_type: OnChainEventType | string;
  severity: EventSeverity;
  from_address: string;
  to_address: string;
  value_eth: number;
  token_symbol: string;
  summary: string;
  raw_data: Record<string, unknown>;
  source: EventSource | string;
  risk_score: number;
  status: EventStatus | string;
  created_at: string;
}

export type AttackScenario =
  | "WHALE_DRAIN"
  | "UNLIMITED_APPROVAL"
  | "FLASH_LOAN_ANOMALY"
  | "PROXY_UPGRADE"
  | "NORMAL_TRANSFER";

export interface InjectEventPayload {
  scenario: AttackScenario;
  value_eth?: number;
  from_address?: string;
}

export interface InjectEventResponse {
  event: OnChainEvent;
  agent_run: AgentRun;
}

export type TraceNodeName =
  | "monitor_ingest"
  | "onchain_enrich"
  | "risk_analyzer"
  | "policy_guard"
  | "tx_simulator"
  | "hitl_gate"
  | "testnet_executor";

export type TraceStepStatus = "completed" | "waiting" | "skipped" | "failed";

export interface TraceStep {
  node: TraceNodeName | string;
  status: TraceStepStatus;
  duration_ms: number;
  summary: string;
  details: Record<string, unknown>;
}

export type RecommendedAction =
  | "PAUSE_VAULT"
  | "REVOKE_APPROVAL"
  | "EMERGENCY_RESCUE"
  | "MONITOR_ONLY"
  | "NONE";

export type PolicyDecision =
  | "AUTO_EXECUTE"
  | "REQUIRE_APPROVAL"
  | "LOG_ONLY"
  | "BLOCKED";

export type AgentRunStatus =
  | "COMPLETED"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "FAILED";

export type ExecutionMode = "ONCHAIN" | "SIMULATED";

export interface AgentRun {
  id: string;
  trigger_type: "event" | "chat" | "testnet_action" | string;
  event_id: string | null;
  prompt: string;
  risk_score: number;
  threat_category: string;
  recommended_action: RecommendedAction | string;
  policy_decision: PolicyDecision | string;
  simulation_ok: boolean;
  simulation_summary: string;
  status: AgentRunStatus | string;
  assistant_message: string;
  tx_hash: string | null;
  tx_mode: ExecutionMode | null;
  trace: TraceStep[];
  created_at: string;
  updated_at: string;
}

export interface AgentRunRequest {
  prompt: string;
  event_id?: string;
  auto_execute_override?: boolean;
}

export interface GuardrailPolicy {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  max_transfer_eth: number;
  block_unlimited_approval: boolean;
  auto_pause_threshold: number;
  hitl_threshold: number;
  auto_execute: boolean;
  allowed_actions: string[];
}

export interface TestnetStatus {
  chain_id: number;
  chain_name: string;
  rpc_connected: boolean;
  execution_mode: ExecutionMode;
  latest_block: number;
  gas_price_gwei: number;
  guardian_address: string;
  guardian_balance_eth: number;
  vault_address: string;
  vault_balance_eth: number;
  vault_paused: boolean;
  token_address: string;
  block_explorer_url: string;
}

export interface OverviewKpis {
  monitored_targets: number;
  total_events: number;
  critical_alerts: number;
  pending_approvals: number;
  mitigated_threats: number;
  avg_risk_score: number;
}

export interface OverviewResponse {
  kpis: OverviewKpis;
  testnet: TestnetStatus;
  recent_events: OnChainEvent[];
  recent_runs: AgentRun[];
}

export interface HealthResponse {
  status: string;
  monitor_mode: string;
  llm_provider: string;
}

export type TestnetAction =
  | "PAUSE_VAULT"
  | "UNPAUSE_VAULT"
  | "DEPOSIT"
  | "WITHDRAW"
  | "REVOKE_APPROVAL"
  | "EMERGENCY_RESCUE";

export interface TestnetActionPayload {
  action: TestnetAction;
  amount_eth?: number;
  reason?: string;
  target_address?: string;
}

export interface SimulationResult {
  ok: boolean;
  estimated_gas: number;
  gas_cost_eth: number;
  calldata: string;
  summary: string;
  warnings: string[];
}

export interface ExecutionResult {
  ok: boolean;
  tx_hash: string;
  mode: ExecutionMode;
  explorer_url: string;
  block_number: number;
  gas_used: number;
  vault_paused: boolean;
  vault_balance_eth: number;
  summary: string;
}

export type WsMessageType =
  | "event_detected"
  | "agent_trace"
  | "agent_run_updated"
  | "testnet_tx"
  | "heartbeat";

export interface WsEnvelope {
  type: WsMessageType;
  timestamp: string;
  payload: Record<string, unknown>;
}

export type NavTab = "overview" | "monitor" | "agent" | "testnet" | "policies";
