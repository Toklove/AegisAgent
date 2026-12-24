"use client";

import {
  Activity,
  AlertOctagon,
  ArrowUpRight,
  Bot,
  Clock,
  Flame,
  Radar,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Zap,
} from "lucide-react";
import type {
  AgentRun,
  AttackScenario,
  NavTab,
  OnChainEvent,
  OverviewResponse,
} from "@/lib/types";
import {
  cn,
  formatEth,
  formatRelativeTime,
  getRiskBarColor,
  getRiskColor,
  getSeverityStyles,
  truncateAddress,
} from "@/lib/utils";
import { LangGraphTrace } from "./LangGraphTrace";

interface OverviewDashboardProps {
  overview: OverviewResponse | null;
  loading: boolean;
  injectingScenario: AttackScenario | null;
  onInjectAttack: (scenario: AttackScenario) => Promise<void>;
  onApproveRun: (runId: string, note?: string) => Promise<void>;
  onRejectRun: (runId: string, note?: string) => Promise<void>;
  onAnalyzeEvent: (event: OnChainEvent) => Promise<void>;
  onNavigate: (tab: NavTab) => void;
}

const DEMO_ATTACKS: Array<{
  scenario: AttackScenario;
  label: string;
  desc: string;
  tone: string;
}> = [
  {
    scenario: "WHALE_DRAIN",
    label: "Whale Drain",
    desc: "Massive vault withdrawal burst",
    tone: "border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200",
  },
  {
    scenario: "UNLIMITED_APPROVAL",
    label: "Unlimited Approval",
    desc: "MAX_UINT256 spender risk",
    tone: "border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200",
  },
  {
    scenario: "FLASH_LOAN_ANOMALY",
    label: "Flash Loan",
    desc: "Single-block liquidity spike",
    tone: "border-cyan-500/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-200",
  },
  {
    scenario: "PROXY_UPGRADE",
    label: "Proxy Upgrade",
    desc: "Unexpected implementation swap",
    tone: "border-purple-500/35 bg-purple-500/10 hover:bg-purple-500/20 text-purple-200",
  },
];

export function OverviewDashboard({
  overview,
  loading,
  injectingScenario,
  onInjectAttack,
  onApproveRun,
  onRejectRun,
  onAnalyzeEvent,
  onNavigate,
}: OverviewDashboardProps) {
  const kpis = overview?.kpis;
  const events = overview?.recent_events ?? [];
  const runs = overview?.recent_runs ?? [];
  const latestRun: AgentRun | undefined = runs[0];
  const explorerUrl = overview?.testnet?.block_explorer_url;

  // Severity breakdown from recent events
  const severityBuckets = {
    CRITICAL: events.filter((e) => e.severity === "CRITICAL").length,
    HIGH: events.filter((e) => e.severity === "HIGH").length,
    MEDIUM: events.filter((e) => e.severity === "MEDIUM").length,
    LOW: events.filter((e) => e.severity === "LOW" || e.severity === "INFO").length,
  };
  const totalForBars = Math.max(1, events.length);

  // Risk score sparkline points (oldest -> newest)
  const riskSeries = [...events]
    .slice(0, 14)
    .reverse()
    .map((e) => Math.max(0, Math.min(100, e.risk_score)));

  const sparklineWidth = 320;
  const sparklineHeight = 96;
  const sparklinePoints =
    riskSeries.length > 1
      ? riskSeries
          .map((val, idx) => {
            const x = (idx / (riskSeries.length - 1)) * (sparklineWidth - 16) + 8;
            const y = sparklineHeight - 12 - (val / 100) * (sparklineHeight - 24);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ")
      : riskSeries.length === 1
      ? `8,${(sparklineHeight - 12 - (riskSeries[0] / 100) * (sparklineHeight - 24)).toFixed(1)} ${sparklineWidth - 8},${(sparklineHeight - 12 - (riskSeries[0] / 100) * (sparklineHeight - 24)).toFixed(1)}`
      : `8,${sparklineHeight - 16} ${sparklineWidth - 8},${sparklineHeight - 16}`;

  const areaPoints = `8,${sparklineHeight - 8} ${sparklinePoints} ${sparklineWidth - 8},${sparklineHeight - 8}`;

  const kpiCards = [
    {
      label: "Monitored Targets",
      value: kpis?.monitored_targets ?? 0,
      sub: "Active contracts & wallets",
      icon: Target,
      accent: "text-cyan-300 border-cyan-500/30 bg-cyan-500/10",
    },
    {
      label: "Total Events",
      value: kpis?.total_events ?? 0,
      sub: "Decoded on-chain signals",
      icon: Activity,
      accent: "text-sky-300 border-sky-500/30 bg-sky-500/10",
    },
    {
      label: "Critical Alerts",
      value: kpis?.critical_alerts ?? 0,
      sub: "High-priority threats",
      icon: AlertOctagon,
      accent: "text-rose-300 border-rose-500/35 bg-rose-500/10",
    },
    {
      label: "Pending HITL",
      value: kpis?.pending_approvals ?? 0,
      sub: "Awaiting human sign-off",
      icon: Clock,
      accent: "text-amber-300 border-amber-500/35 bg-amber-500/10",
    },
    {
      label: "Mitigated Threats",
      value: kpis?.mitigated_threats ?? 0,
      sub: "Guardian actions executed",
      icon: ShieldCheck,
      accent: "text-emerald-300 border-emerald-500/35 bg-emerald-500/10",
    },
    {
      label: "Avg Risk Score",
      value: kpis ? Math.round(kpis.avg_risk_score) : 0,
      sub: "0–100 composite index",
      icon: Radar,
      accent: "text-cyan-200 border-cyan-500/30 bg-cyan-500/10",
      suffix: "/100",
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Metric Strip */}
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="aegis-card aegis-card-interactive rounded-2xl p-4"
            >
              <div className="flex items-start justify-between">
                <span className="text-xs font-medium text-slate-400">
                  {card.label}
                </span>
                <div
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-lg border",
                    card.accent
                  )}
                >
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline gap-1">
                {loading && !overview ? (
                  <div className="h-8 w-16 animate-pulse rounded bg-slate-800" />
                ) : (
                  <>
                    <span className="font-mono text-2xl font-bold tracking-tight text-white">
                      {card.value}
                    </span>
                    {card.suffix && (
                      <span className="font-mono text-xs text-slate-500">
                        {card.suffix}
                      </span>
                    )}
                  </>
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">{card.sub}</p>
            </div>
          );
        })}
      </section>

      {/* Attack Demo Bar + Telemetry Analytics */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Risk Score Sparkline & Severity Distribution */}
        <div className="aegis-card rounded-2xl p-5 xl:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Radar className="h-4 w-4 text-cyan-400" />
                Real-Time Threat Radar & Risk Telemetry
              </h2>
              <p className="text-xs text-slate-400">
                Composite risk trajectory across latest decoded transactions
              </p>
            </div>
            <span className="rounded-full border border-[#1b2538] bg-[#0b111e] px-2.5 py-1 font-mono text-[11px] text-slate-300">
              {events.length} sampled events
            </span>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            {/* Pure SVG Risk Score Sparkline */}
            <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3 md:col-span-7">
              <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                <span>Risk Score Trend (0–100)</span>
                <span className="font-mono text-cyan-300">
                  Latest: {riskSeries[riskSeries.length - 1] ?? 0}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${sparklineWidth} ${sparklineHeight}`}
                className="h-28 w-full overflow-visible"
                role="img"
                aria-label="Risk score sparkline"
              >
                <defs>
                  <linearGradient id="aegisSparkFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                {/* Threshold lines (65 HITL & 90 Auto-Pause) */}
                <line
                  x1="8"
                  x2={sparklineWidth - 8}
                  y1={sparklineHeight - 12 - 0.9 * (sparklineHeight - 24)}
                  y2={sparklineHeight - 12 - 0.9 * (sparklineHeight - 24)}
                  stroke="rgba(244,63,94,0.35)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <line
                  x1="8"
                  x2={sparklineWidth - 8}
                  y1={sparklineHeight - 12 - 0.65 * (sparklineHeight - 24)}
                  y2={sparklineHeight - 12 - 0.65 * (sparklineHeight - 24)}
                  stroke="rgba(245,158,11,0.35)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <polygon points={areaPoints} fill="url(#aegisSparkFill)" />
                <polyline
                  points={sparklinePoints}
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {riskSeries.map((val, idx) => {
                  const x =
                    riskSeries.length > 1
                      ? (idx / (riskSeries.length - 1)) * (sparklineWidth - 16) + 8
                      : sparklineWidth / 2;
                  const y =
                    sparklineHeight - 12 - (val / 100) * (sparklineHeight - 24);
                  const dotColor =
                    val >= 80
                      ? "#fb7185"
                      : val >= 60
                      ? "#fbbf24"
                      : val >= 35
                      ? "#22d3ee"
                      : "#34d399";
                  return (
                    <circle
                      key={`${idx}-${val}`}
                      cx={x}
                      cy={y}
                      r="3"
                      fill={dotColor}
                      stroke="#070b15"
                      strokeWidth="1.2"
                    />
                  );
                })}
              </svg>
              <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
                <span>--- 65 HITL Gate</span>
                <span>--- 90 Auto-Pause</span>
              </div>
            </div>

            {/* Severity Distribution Bars */}
            <div className="flex flex-col justify-between rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 md:col-span-5">
              <div className="mb-2 text-[11px] font-medium text-slate-400">
                Severity Distribution
              </div>
              <div className="space-y-2.5">
                {(
                  [
                    ["CRITICAL", severityBuckets.CRITICAL, "bg-rose-500", "text-rose-300"],
                    ["HIGH", severityBuckets.HIGH, "bg-amber-500", "text-amber-300"],
                    ["MEDIUM", severityBuckets.MEDIUM, "bg-yellow-400", "text-yellow-300"],
                    ["LOW / INFO", severityBuckets.LOW, "bg-cyan-400", "text-cyan-300"],
                  ] as const
                ).map(([label, count, barClass, textClass]) => {
                  const pct = Math.round((count / totalForBars) * 100);
                  return (
                    <div key={label} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={cn("font-mono font-medium", textClass)}>
                          {label}
                        </span>
                        <span className="font-mono text-slate-400">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
                        <div
                          className={cn("h-full rounded-full transition-all duration-500", barClass)}
                          style={{ width: `${Math.max(count > 0 ? 6 : 0, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Quick Attack Scenario Injection Panel */}
        <div className="aegis-card flex flex-col justify-between rounded-2xl p-5 xl:col-span-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Flame className="h-4 w-4 text-amber-400" />
                Live Attack Scenario Injector
              </h2>
              <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] uppercase text-amber-300">
                Demo Drill
              </span>
            </div>
            <p className="mb-4 text-xs text-slate-400">
              Trigger a realistic Sepolia threat event to watch AegisAgent ingest,
              score risk, run <code className="text-cyan-300">eth_call</code>{" "}
              simulation, and enforce guardrails live.
            </p>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {DEMO_ATTACKS.map((item) => {
                const isInjecting = injectingScenario === item.scenario;
                return (
                  <button
                    key={item.scenario}
                    type="button"
                    disabled={injectingScenario !== null}
                    onClick={() => onInjectAttack(item.scenario)}
                    className={cn(
                      "flex flex-col items-start rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-55",
                      item.tone
                    )}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="text-xs font-semibold">{item.label}</span>
                      <Zap
                        className={cn(
                          "h-3.5 w-3.5",
                          isInjecting && "animate-bounce"
                        )}
                      />
                    </div>
                    <span className="mt-1 text-[11px] opacity-80">
                      {isInjecting ? "Injecting & running graph…" : item.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between rounded-xl border border-[#1b2538] bg-[#070b15] px-3.5 py-2.5 text-xs">
            <span className="text-slate-400">
              Vault Balance:{" "}
              <strong className="font-mono text-slate-100">
                {formatEth(overview?.testnet?.vault_balance_eth)} ETH
              </strong>
            </span>
            <button
              type="button"
              onClick={() => onNavigate("testnet")}
              className="inline-flex items-center gap-1 font-medium text-cyan-300 hover:text-cyan-200"
            >
              Open Testnet Lab <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Latest LangGraph Agent Run */}
      <section className="aegis-card rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Bot className="h-4 w-4 text-emerald-400" />
              Latest Autonomous Agent Run
            </h2>
            <p className="text-xs text-slate-400">
              {latestRun
                ? `${latestRun.threat_category} · Risk ${latestRun.risk_score}/100 · ${formatRelativeTime(latestRun.created_at)}`
                : "No LangGraph runs recorded yet. Inject an attack or open the Agent Console."}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate("agent")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1b2538] bg-[#0b111e] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-200"
          >
            Open Agent Console
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {latestRun ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200">
                  {latestRun.prompt}
                </span>
                <span className={cn("font-mono font-semibold", getRiskColor(latestRun.risk_score))}>
                  Risk {latestRun.risk_score}/100
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                {latestRun.assistant_message}
              </p>
            </div>

            <LangGraphTrace
              run={latestRun}
              explorerUrl={explorerUrl}
              onApprove={onApproveRun}
              onReject={onRejectRun}
            />
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-[#1b2538] bg-[#070b15] p-8 text-center text-xs text-slate-500">
            Waiting for first on-chain trigger or operator prompt…
          </div>
        )}
      </section>

      {/* Latest On-Chain Events Stream */}
      <section className="aegis-card rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldAlert className="h-4 w-4 text-cyan-400" />
              Live On-Chain Event Stream
            </h2>
            <p className="text-xs text-slate-400">
              Real-time decoded transactions streamed from RPC & hybrid simulator
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("monitor")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1b2538] bg-[#0b111e] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-200"
          >
            View All Events
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="space-y-2">
          {events.slice(0, 6).map((evt) => {
            const sev = getSeverityStyles(evt.severity);
            return (
              <div
                key={evt.id}
                className="flex flex-col gap-3 rounded-xl border border-[#1b2538] bg-[#070b15]/90 p-3.5 transition hover:border-cyan-500/30 md:flex-row md:items-center md:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                        sev.badge
                      )}
                    >
                      <span className={cn("h-1.5 w-1.5 rounded-full", sev.dot)} />
                      {evt.severity}
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-100">
                      {evt.event_type}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      #{evt.block_number}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {formatRelativeTime(evt.created_at)}
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-300">{evt.summary}</p>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
                    <span>From: {truncateAddress(evt.from_address)}</span>
                    <span>To: {truncateAddress(evt.to_address)}</span>
                    <span className="text-slate-300">
                      {formatEth(evt.value_eth)} {evt.token_symbol}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="w-24">
                    <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
                      <span className="text-slate-500">RISK</span>
                      <span className={getRiskColor(evt.risk_score)}>
                        {evt.risk_score}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={cn("h-full rounded-full", getRiskBarColor(evt.risk_score))}
                        style={{ width: `${Math.min(100, evt.risk_score)}%` }}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onAnalyzeEvent(evt)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Analyze
                  </button>
                </div>
              </div>
            );
          })}

          {events.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#1b2538] bg-[#070b15] p-8 text-center text-xs text-slate-500">
              No on-chain events captured yet.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
