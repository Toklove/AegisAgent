"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Flame,
  Lock,
  Radio,
  RefreshCw,
  Shield,
  Unlock,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AgentConsole } from "@/components/AgentConsole";
import { MonitorPanel } from "@/components/MonitorPanel";
import { OverviewDashboard } from "@/components/OverviewDashboard";
import { PolicyManager } from "@/components/PolicyManager";
import { Sidebar } from "@/components/Sidebar";
import { TestnetLab } from "@/components/TestnetLab";
import { WalletConnectButton } from "@/components/WalletConnectButton";
import { aegisApi } from "@/lib/api";
import type {
  AgentRun,
  AttackScenario,
  CreateWatchlistPayload,
  ExecutionResult,
  GuardrailPolicy,
  HealthResponse,
  NavTab,
  OnChainEvent,
  OverviewResponse,
  SimulationResult,
  TestnetActionPayload,
  TestnetStatus,
  WatchlistItem,
  WsEnvelope,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAegisSocket } from "@/lib/ws";

interface ToastMessage {
  id: number;
  tone: "success" | "error" | "info";
  text: string;
}

const ATTACK_MENU_ITEMS: Array<{ scenario: AttackScenario; label: string }> = [
  { scenario: "WHALE_DRAIN", label: "Whale Drain (18 ETH)" },
  { scenario: "UNLIMITED_APPROVAL", label: "Unlimited Approval (MAX_UINT256)" },
  { scenario: "FLASH_LOAN_ANOMALY", label: "Flash Loan Liquidity Spike" },
  { scenario: "PROXY_UPGRADE", label: "Unauthorized Proxy Upgrade" },
  { scenario: "NORMAL_TRANSFER", label: "Normal Baseline Transfer" },
];

export default function AegisCommandCenterPage() {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [events, setEvents] = useState<OnChainEvent[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [policies, setPolicies] = useState<GuardrailPolicy[]>([]);
  const [testnetStatus, setTestnetStatus] = useState<TestnetStatus | null>(null);

  const [injectingScenario, setInjectingScenario] =
    useState<AttackScenario | null>(null);
  const [runningPrompt, setRunningPrompt] = useState(false);
  const [attackMenuOpen, setAttackMenuOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const attackMenuRef = useRef<HTMLDivElement | null>(null);
  const wsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pushToast = useCallback(
    (tone: ToastMessage["tone"], text: string) => {
      const id = Date.now();
      setToast({ id, tone, text });
      setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr));
      }, 4200);
    },
    []
  );

  const fetchAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [ov, wl, ev, rn, pol, hlth] = await Promise.all([
        aegisApi.getOverview(),
        aegisApi.getWatchlist(),
        aegisApi.getEvents({ limit: 60 }),
        aegisApi.getAgentRuns(30),
        aegisApi.getPolicies(),
        aegisApi.getHealth().catch(() => null),
      ]);
      setOverview(ov);
      setTestnetStatus(ov.testnet);
      setWatchlist(wl);
      setEvents(ev);
      setRuns(rn);
      setPolicies(pol);
      if (hlth) setHealth(hlth);
      setBackendError(null);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Unable to reach AegisAgent backend API.";
      setBackendError(message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll(false);
  }, [fetchAll]);

  // Close attack dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        attackMenuRef.current &&
        !attackMenuRef.current.contains(e.target as Node)
      ) {
        setAttackMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Real-time WebSocket stream synchronization (optimistic merge + debounced refresh)
  const scheduleSilentRefresh = useCallback(() => {
    if (wsRefreshTimerRef.current) return;
    wsRefreshTimerRef.current = setTimeout(() => {
      wsRefreshTimerRef.current = null;
      void fetchAll(true);
    }, 300);
  }, [fetchAll]);

  useEffect(() => {
    return () => {
      if (wsRefreshTimerRef.current) {
        clearTimeout(wsRefreshTimerRef.current);
      }
    };
  }, []);

  const handleWsMessage = useCallback(
    (envelope: WsEnvelope) => {
      if (envelope.type === "event_detected" && envelope.payload?.id) {
        const incoming = envelope.payload as unknown as OnChainEvent;
        setEvents((prev) => [incoming, ...prev.filter((e) => e.id !== incoming.id)].slice(0, 60));
        scheduleSilentRefresh();
        return;
      }
      if (envelope.type === "agent_run_updated" && envelope.payload?.id) {
        const incomingRun = envelope.payload as unknown as AgentRun;
        setRuns((prev) => [incomingRun, ...prev.filter((r) => r.id !== incomingRun.id)].slice(0, 30));
        scheduleSilentRefresh();
        return;
      }
      if (envelope.type === "agent_trace" || envelope.type === "testnet_tx") {
        scheduleSilentRefresh();
      }
    },
    [scheduleSilentRefresh]
  );

  const { status: socketStatus, reconnectNow } = useAegisSocket({
    enabled: true,
    onMessage: handleWsMessage,
  });

  // --- Handlers ---
  const handleInjectAttack = async (scenario: AttackScenario) => {
    setAttackMenuOpen(false);
    setInjectingScenario(scenario);
    try {
      const result = await aegisApi.injectEvent({ scenario });
      pushToast(
        "info",
        `Injected ${result.event.event_type} (Risk ${result.event.risk_score}/100) → Agent ${result.agent_run.status}`
      );
      await fetchAll(true);
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Attack injection failed."
      );
    } finally {
      setInjectingScenario(null);
    }
  };

  const handleRunPrompt = async (
    prompt: string,
    autoExecuteOverride?: boolean
  ) => {
    setRunningPrompt(true);
    try {
      const run = await aegisApi.runAgent({
        prompt,
        auto_execute_override: autoExecuteOverride,
      });
      setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
      pushToast(
        "success",
        `LangGraph run completed: ${run.status} (${run.recommended_action})`
      );
      await fetchAll(true);
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Agent run failed."
      );
    } finally {
      setRunningPrompt(false);
    }
  };

  const handleAnalyzeEvent = async (evt: OnChainEvent) => {
    setActiveTab("agent");
    setRunningPrompt(true);
    try {
      const run = await aegisApi.runAgent({
        prompt: `Deep-analyze on-chain ${evt.event_type} (${evt.severity}, risk ${evt.risk_score}) in tx ${evt.tx_hash}: ${evt.summary}`,
        event_id: evt.id,
      });
      setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
      pushToast(
        "success",
        `Analyzed ${evt.event_type} → ${run.recommended_action} (${run.status})`
      );
      await fetchAll(true);
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Event analysis failed."
      );
    } finally {
      setRunningPrompt(false);
    }
  };

  const handleApproveRun = async (runId: string, note?: string) => {
    try {
      const updated = await aegisApi.approveAgentRun(runId, note);
      setRuns((prev) => prev.map((r) => (r.id === runId ? updated : r)));
      pushToast(
        "success",
        `Approved & executed ${updated.recommended_action}${updated.tx_hash ? ` (${updated.tx_mode})` : ""}`
      );
      await fetchAll(true);
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Approval execution failed."
      );
    }
  };

  const handleRejectRun = async (runId: string, note?: string) => {
    try {
      const updated = await aegisApi.rejectAgentRun(runId, note);
      setRuns((prev) => prev.map((r) => (r.id === runId ? updated : r)));
      pushToast("info", "Guardian action rejected by operator.");
      await fetchAll(true);
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Rejection failed."
      );
    }
  };

  const handleAddWatchlist = async (payload: CreateWatchlistPayload) => {
    const created = await aegisApi.createWatchlistItem(payload);
    setWatchlist((prev) => [created, ...prev]);
    pushToast("success", `Added "${created.label}" to watchlist.`);
    await fetchAll(true);
  };

  const handleDeleteWatchlist = async (id: string) => {
    await aegisApi.deleteWatchlistItem(id);
    setWatchlist((prev) => prev.filter((item) => item.id !== id));
    pushToast("info", "Watchlist target removed.");
    await fetchAll(true);
  };

  const handleSavePolicy = async (
    policyId: string,
    patch: Partial<GuardrailPolicy>
  ): Promise<GuardrailPolicy> => {
    const updated = await aegisApi.updatePolicy(policyId, patch);
    setPolicies((prev) => prev.map((p) => (p.id === policyId ? updated : p)));
    pushToast("success", `Guardrail policy "${updated.name}" updated.`);
    return updated;
  };

  const handleRefreshTestnet = async () => {
    try {
      const fresh = await aegisApi.getTestnetStatus();
      setTestnetStatus(fresh);
      setOverview((prev) => (prev ? { ...prev, testnet: fresh } : prev));
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Failed to refresh testnet status."
      );
    }
  };

  const handleSimulateAction = async (
    payload: TestnetActionPayload
  ): Promise<SimulationResult> => {
    const res = await aegisApi.simulateTestnetAction(payload);
    pushToast(
      res.ok ? "info" : "error",
      `Dry-run ${payload.action}: ${res.ok ? "Passed" : "Warning"} (${res.estimated_gas.toLocaleString()} gas)`
    );
    return res;
  };

  const handleExecuteAction = async (
    payload: TestnetActionPayload
  ): Promise<ExecutionResult> => {
    const res = await aegisApi.executeTestnetAction(payload);
    pushToast(
      res.ok ? "success" : "error",
      `${payload.action} ${res.mode}: ${res.summary}`
    );
    await fetchAll(true);
    return res;
  };

  const vaultPaused = testnetStatus?.vault_paused ?? false;
  const activeChainName = testnetStatus?.chain_name || "Ethereum Sepolia";
  const pendingApprovals =
    overview?.kpis?.pending_approvals ??
    runs.filter((r) => r.status === "PENDING_APPROVAL").length;
  const criticalAlerts =
    overview?.kpis?.critical_alerts ??
    events.filter((e) => e.severity === "CRITICAL").length;

  return (
    <div className="aegis-grid-bg flex min-h-screen flex-col lg:flex-row">
      {/* Left Navigation Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        criticalAlerts={criticalAlerts}
        pendingApprovals={pendingApprovals}
        monitoredTargets={overview?.kpis?.monitored_targets ?? watchlist.length}
        socketStatus={socketStatus}
        monitorMode={health?.monitor_mode}
        llmProvider={health?.llm_provider}
      />

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Command Status Bar */}
        <header className="sticky top-0 z-30 border-b border-[#1b2538] bg-[#060911]/90 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-7">
            {/* Left Status Pills */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Active Chain Pill */}
              <div className="inline-flex items-center gap-2 rounded-xl border border-[#1b2538] bg-[#0d1320] px-3 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]" />
                <span className="font-medium text-slate-200">{activeChainName}</span>
                {testnetStatus?.latest_block ? (
                  <span className="hidden font-mono text-[11px] text-slate-400 sm:inline">
                    #{testnetStatus.latest_block.toLocaleString()}
                  </span>
                ) : null}
              </div>

              {/* WebSocket Live Pill */}
              <button
                type="button"
                onClick={reconnectNow}
                title="Click to force WebSocket reconnect"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-[11px] font-semibold transition",
                  socketStatus === "LIVE"
                    ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                    : socketStatus === "RECONNECTING"
                    ? "border-amber-500/35 bg-amber-500/12 text-amber-300"
                    : "border-rose-500/35 bg-rose-500/12 text-rose-300"
                )}
              >
                {socketStatus === "LIVE" ? (
                  <Wifi className="h-3.5 w-3.5" />
                ) : socketStatus === "RECONNECTING" ? (
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" />
                )}
                WS: {socketStatus}
              </button>

              {/* Vault Status Pill */}
              <button
                type="button"
                onClick={() => setActiveTab("testnet")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-[11px] font-semibold transition",
                  vaultPaused
                    ? "border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                    : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                )}
              >
                {vaultPaused ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Unlock className="h-3.5 w-3.5" />
                )}
                VAULT: {vaultPaused ? "PAUSED" : "ACTIVE"}
              </button>
            </div>

            {/* Right Actions: Quick Inject Attack Dropdown + Wallet Connect */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative" ref={attackMenuRef}>
                <button
                  type="button"
                  disabled={injectingScenario !== null}
                  onClick={() => setAttackMenuOpen((o) => !o)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/22 disabled:opacity-50"
                >
                  <Flame className="h-3.5 w-3.5 text-amber-300" />
                  {injectingScenario ? "Injecting…" : "Inject Attack Demo"}
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>

                {attackMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 overflow-hidden rounded-xl border border-[#1b2538] bg-[#0c1322] p-1.5 shadow-2xl">
                    <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Simulate Sepolia Threat
                    </div>
                    {ATTACK_MENU_ITEMS.map((item) => (
                      <button
                        key={item.scenario}
                        type="button"
                        onClick={() => handleInjectAttack(item.scenario)}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 transition hover:bg-cyan-500/15 hover:text-cyan-200"
                      >
                        <span>{item.label}</span>
                        <Shield className="h-3.5 w-3.5 text-slate-500" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <WalletConnectButton />
            </div>
          </div>
        </header>

        {/* Main Workspace Body */}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 lg:px-7">
          {/* Backend Offline Warning Banner */}
          {backendError && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>
                  Backend API unreachable ({backendError}). Start the FastAPI
                  server on port 8000 and click Retry.
                </span>
              </div>
              <button
                type="button"
                onClick={() => fetchAll(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1 font-semibold text-rose-100 hover:bg-rose-500/30"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          )}

          {/* Active View */}
          {activeTab === "overview" && (
            <OverviewDashboard
              overview={overview}
              loading={loading}
              injectingScenario={injectingScenario}
              onInjectAttack={handleInjectAttack}
              onApproveRun={handleApproveRun}
              onRejectRun={handleRejectRun}
              onAnalyzeEvent={handleAnalyzeEvent}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === "monitor" && (
            <MonitorPanel
              watchlist={watchlist}
              events={events}
              explorerUrl={testnetStatus?.block_explorer_url}
              defaultChainId={testnetStatus?.chain_id}
              loading={loading}
              onRefresh={() => fetchAll(false)}
              onAddWatchlist={handleAddWatchlist}
              onDeleteWatchlist={handleDeleteWatchlist}
              onAnalyzeEvent={handleAnalyzeEvent}
            />
          )}

          {activeTab === "agent" && (
            <AgentConsole
              runs={runs}
              explorerUrl={testnetStatus?.block_explorer_url}
              runningPrompt={runningPrompt}
              onRunPrompt={handleRunPrompt}
              onApproveRun={handleApproveRun}
              onRejectRun={handleRejectRun}
            />
          )}

          {activeTab === "testnet" && (
            <TestnetLab
              status={testnetStatus}
              loading={loading}
              onRefreshStatus={handleRefreshTestnet}
              onSimulate={handleSimulateAction}
              onExecute={handleExecuteAction}
            />
          )}

          {activeTab === "policies" && (
            <PolicyManager
              policies={policies}
              onSavePolicy={handleSavePolicy}
            />
          )}
        </main>
      </div>

      {/* Floating Toast Notification */}
      {toast && (
        <div
          className={cn(
            "fixed bottom-5 right-5 z-50 flex max-w-md items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-md",
            toast.tone === "success"
              ? "border-emerald-500/40 bg-[#071a14]/95 text-emerald-200"
              : toast.tone === "error"
              ? "border-rose-500/40 bg-[#1f0910]/95 text-rose-200"
              : "border-cyan-500/40 bg-[#081523]/95 text-cyan-200"
          )}
        >
          {toast.tone === "error" ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          )}
          <span className="leading-snug">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-1 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
