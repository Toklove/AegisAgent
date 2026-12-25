"use client";

import {
  Alert,
  App as AntdApp,
  Button,
  Dropdown,
  Segmented,
  Space,
  Tag,
  Tooltip,
} from "antd";
import type { MenuProps } from "antd";
import {
  ChevronDown,
  Flame,
  Languages,
  Lock,
  Radio,
  RefreshCw,
  Shield,
  Unlock,
  Wifi,
  WifiOff,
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
import { useI18n, type Locale } from "@/lib/i18n";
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
import { useAegisSocket } from "@/lib/ws";

const ATTACK_SCENARIO_KEYS: AttackScenario[] = [
  "WHALE_DRAIN",
  "UNLIMITED_APPROVAL",
  "FLASH_LOAN_ANOMALY",
  "PROXY_UPGRADE",
  "NORMAL_TRANSFER",
];

export default function AegisCommandCenterPage() {
  const { locale, setLocale, t, format } = useI18n();
  const { message } = AntdApp.useApp();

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

  const wsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to reach AegisAgent backend API.";
      setBackendError(msg);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll(false);
  }, [fetchAll]);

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
        setEvents((prev) =>
          [incoming, ...prev.filter((e) => e.id !== incoming.id)].slice(0, 60)
        );
        scheduleSilentRefresh();
        return;
      }
      if (envelope.type === "agent_run_updated" && envelope.payload?.id) {
        const incomingRun = envelope.payload as unknown as AgentRun;
        setRuns((prev) =>
          [incomingRun, ...prev.filter((r) => r.id !== incomingRun.id)].slice(0, 30)
        );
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
    setInjectingScenario(scenario);
    try {
      const result = await aegisApi.injectEvent({ scenario });
      message.info(
        format(t.toasts.injected, {
          eventType: result.event.event_type,
          score: result.event.risk_score,
          status: result.agent_run.status,
        })
      );
      await fetchAll(true);
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t.toasts.injectFailed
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
      message.success(
        format(t.toasts.agentCompleted, {
          status: run.status,
          action: run.recommended_action,
        })
      );
      await fetchAll(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t.toasts.agentFailed);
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
      message.success(
        format(t.toasts.analyzedEvent, {
          eventType: evt.event_type,
          action: run.recommended_action,
          status: run.status,
        })
      );
      await fetchAll(true);
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t.toasts.analyzeFailed
      );
    } finally {
      setRunningPrompt(false);
    }
  };

  const handleApproveRun = async (runId: string, note?: string) => {
    try {
      const updated = await aegisApi.approveAgentRun(runId, note);
      setRuns((prev) => prev.map((r) => (r.id === runId ? updated : r)));
      message.success(
        format(t.toasts.approvedExecuted, {
          action: updated.recommended_action,
        })
      );
      await fetchAll(true);
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t.toasts.approvalFailed
      );
    }
  };

  const handleRejectRun = async (runId: string, note?: string) => {
    try {
      const updated = await aegisApi.rejectAgentRun(runId, note);
      setRuns((prev) => prev.map((r) => (r.id === runId ? updated : r)));
      message.info(t.toasts.rejectedByOperator);
      await fetchAll(true);
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t.toasts.rejectionFailed
      );
    }
  };

  const handleAddWatchlist = async (payload: CreateWatchlistPayload) => {
    const created = await aegisApi.createWatchlistItem(payload);
    setWatchlist((prev) => [created, ...prev]);
    message.success(format(t.toasts.watchlistAdded, { label: created.label }));
    await fetchAll(true);
  };

  const handleDeleteWatchlist = async (id: string) => {
    await aegisApi.deleteWatchlistItem(id);
    setWatchlist((prev) => prev.filter((item) => item.id !== id));
    message.info(t.toasts.watchlistRemoved);
    await fetchAll(true);
  };

  const handleSavePolicy = async (
    policyId: string,
    patch: Partial<GuardrailPolicy>
  ): Promise<GuardrailPolicy> => {
    const updated = await aegisApi.updatePolicy(policyId, patch);
    setPolicies((prev) => prev.map((p) => (p.id === policyId ? updated : p)));
    message.success(format(t.toasts.policyUpdated, { name: updated.name }));
    return updated;
  };

  const handleRefreshTestnet = async () => {
    try {
      const fresh = await aegisApi.getTestnetStatus();
      setTestnetStatus(fresh);
      setOverview((prev) => (prev ? { ...prev, testnet: fresh } : prev));
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t.toasts.refreshTestnetFailed
      );
    }
  };

  const handleSimulateAction = async (
    payload: TestnetActionPayload
  ): Promise<SimulationResult> => {
    const res = await aegisApi.simulateTestnetAction(payload);
    const toastMsg = format(t.toasts.dryRunToast, {
      action: payload.action,
      result: res.ok ? t.toasts.dryRunPassed : t.toasts.dryRunWarning,
      gas: res.estimated_gas.toLocaleString(),
    });
    if (res.ok) {
      message.success(toastMsg);
    } else {
      message.warning(toastMsg);
    }
    return res;
  };

  const handleExecuteAction = async (
    payload: TestnetActionPayload
  ): Promise<ExecutionResult> => {
    const res = await aegisApi.executeTestnetAction(payload);
    const toastMsg = format(t.toasts.executeToast, {
      action: payload.action,
      mode: res.mode,
      summary: res.summary,
    });
    if (res.ok) {
      message.success(toastMsg);
    } else {
      message.error(toastMsg);
    }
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

  const attackDropdownItems: MenuProps["items"] = [
    {
      type: "group",
      label: t.topbar.simulateSepoliaThreat,
      children: ATTACK_SCENARIO_KEYS.map((scenario) => ({
        key: scenario,
        icon: <Shield className="h-3.5 w-3.5 text-amber-400" />,
        label: t.topbar.attacks[scenario],
      })),
    },
  ];

  const wsLabel =
    socketStatus === "LIVE"
      ? t.common.live
      : socketStatus === "RECONNECTING"
      ? t.common.reconnecting
      : t.common.offline;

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
            <Space wrap size={8}>
              <Tag className="!m-0 !inline-flex items-center gap-2 !rounded-lg !border-[#1b2538] !bg-[#0d1320] !px-3 !py-1 text-xs">
                <span className="h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]" />
                <span className="font-medium text-slate-200">{activeChainName}</span>
                {testnetStatus?.latest_block ? (
                  <span className="ml-1 hidden font-mono text-[11px] text-slate-400 sm:inline">
                    #{testnetStatus.latest_block.toLocaleString()}
                  </span>
                ) : null}
              </Tag>

              <Tooltip title={t.topbar.wsTooltip}>
                <Button
                  size="small"
                  onClick={reconnectNow}
                  icon={
                    socketStatus === "LIVE" ? (
                      <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                    ) : socketStatus === "RECONNECTING" ? (
                      <Radio className="h-3.5 w-3.5 animate-pulse text-amber-400" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                    )
                  }
                  className="!font-mono !text-[11px]"
                >
                  WS: {wsLabel}
                </Button>
              </Tooltip>

              <Button
                size="small"
                danger={vaultPaused}
                onClick={() => setActiveTab("testnet")}
                icon={
                  vaultPaused ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5 text-emerald-400" />
                  )
                }
                className="!font-mono !text-[11px]"
              >
                {t.topbar.vaultLabel}:{" "}
                {vaultPaused ? t.common.paused : t.common.active}
              </Button>
            </Space>

            {/* Right Actions: Language Switcher + AntD Attack Dropdown + Wallet */}
            <Space wrap size={10}>
              <Segmented<Locale>
                size="small"
                value={locale}
                onChange={(val) => setLocale(val)}
                options={[
                  {
                    value: "zh",
                    label: (
                      <span className="inline-flex items-center gap-1 px-0.5 text-xs">
                        <Languages className="h-3 w-3" />
                        中文
                      </span>
                    ),
                  },
                  {
                    value: "en",
                    label: <span className="px-0.5 text-xs">EN</span>,
                  },
                ]}
              />

              <Dropdown
                trigger={["click"]}
                disabled={injectingScenario !== null}
                menu={{
                  items: attackDropdownItems,
                  onClick: ({ key }) =>
                    void handleInjectAttack(key as AttackScenario),
                }}
              >
                <Button
                  loading={injectingScenario !== null}
                  icon={<Flame className="h-3.5 w-3.5 text-amber-400" />}
                  className="!border-amber-500/40 !bg-amber-500/12 !text-amber-200 hover:!bg-amber-500/22"
                >
                  <span className="inline-flex items-center gap-1">
                    {injectingScenario
                      ? t.topbar.injecting
                      : t.topbar.injectAttackDemo}
                    <ChevronDown className="h-3.5 w-3.5" />
                  </span>
                </Button>
              </Dropdown>

              <WalletConnectButton />
            </Space>
          </div>
        </header>

        {/* Main Workspace Body */}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 lg:px-7">
          {backendError && (
            <Alert
              type="error"
              showIcon
              className="!mb-5 !rounded-xl"
              title={format(t.topbar.backendOffline, { error: backendError })}
              action={
                <Button
                  size="small"
                  danger
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => fetchAll(false)}
                >
                  {t.common.retry}
                </Button>
              }
            />
          )}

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
    </div>
  );
}
