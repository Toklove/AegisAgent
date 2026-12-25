"use client";

import { Button, Card, Empty, Progress, Skeleton, Statistic, Tag } from "antd";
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
import { useI18n } from "@/lib/i18n";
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
  getRiskColor,
  getRiskStrokeColor,
  getSeverityAntdColor,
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

const DEMO_SCENARIOS: Array<{
  scenario: Exclude<AttackScenario, "NORMAL_TRANSFER">;
  accentClass: string;
}> = [
  {
    scenario: "WHALE_DRAIN",
    accentClass: "!border-rose-500/40 !bg-rose-500/10 !text-rose-200 hover:!bg-rose-500/20",
  },
  {
    scenario: "UNLIMITED_APPROVAL",
    accentClass: "!border-amber-500/40 !bg-amber-500/10 !text-amber-200 hover:!bg-amber-500/20",
  },
  {
    scenario: "FLASH_LOAN_ANOMALY",
    accentClass: "!border-cyan-500/40 !bg-cyan-500/10 !text-cyan-200 hover:!bg-cyan-500/20",
  },
  {
    scenario: "PROXY_UPGRADE",
    accentClass: "!border-purple-500/40 !bg-purple-500/10 !text-purple-200 hover:!bg-purple-500/20",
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
  const { t, locale, format } = useI18n();

  const kpis = overview?.kpis;
  const events = overview?.recent_events ?? [];
  const runs = overview?.recent_runs ?? [];
  const latestRun: AgentRun | undefined = runs[0];
  const explorerUrl = overview?.testnet?.block_explorer_url;

  const severityBuckets = {
    CRITICAL: events.filter((e) => e.severity === "CRITICAL").length,
    HIGH: events.filter((e) => e.severity === "HIGH").length,
    MEDIUM: events.filter((e) => e.severity === "MEDIUM").length,
    LOW: events.filter((e) => e.severity === "LOW" || e.severity === "INFO").length,
  };
  const totalForBars = Math.max(1, events.length);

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
      key: "targets",
      label: t.overview.kpi.monitoredTargets,
      value: kpis?.monitored_targets ?? 0,
      sub: t.overview.kpi.monitoredTargetsSub,
      icon: Target,
      accent: "text-cyan-300 border-cyan-500/30 bg-cyan-500/10",
    },
    {
      key: "events",
      label: t.overview.kpi.totalEvents,
      value: kpis?.total_events ?? 0,
      sub: t.overview.kpi.totalEventsSub,
      icon: Activity,
      accent: "text-sky-300 border-sky-500/30 bg-sky-500/10",
    },
    {
      key: "critical",
      label: t.overview.kpi.criticalAlerts,
      value: kpis?.critical_alerts ?? 0,
      sub: t.overview.kpi.criticalAlertsSub,
      icon: AlertOctagon,
      accent: "text-rose-300 border-rose-500/35 bg-rose-500/10",
    },
    {
      key: "pending",
      label: t.overview.kpi.pendingHitl,
      value: kpis?.pending_approvals ?? 0,
      sub: t.overview.kpi.pendingHitlSub,
      icon: Clock,
      accent: "text-amber-300 border-amber-500/35 bg-amber-500/10",
    },
    {
      key: "mitigated",
      label: t.overview.kpi.mitigatedThreats,
      value: kpis?.mitigated_threats ?? 0,
      sub: t.overview.kpi.mitigatedThreatsSub,
      icon: ShieldCheck,
      accent: "text-emerald-300 border-emerald-500/35 bg-emerald-500/10",
    },
    {
      key: "avgRisk",
      label: t.overview.kpi.avgRiskScore,
      value: kpis ? Math.round(kpis.avg_risk_score) : 0,
      sub: t.overview.kpi.avgRiskScoreSub,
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
            <Card
              key={card.key}
              size="small"
              className="aegis-card aegis-card-interactive"
              styles={{ body: { padding: 16 } }}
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
              <div className="mt-2">
                {loading && !overview ? (
                  <Skeleton.Input active size="small" />
                ) : (
                  <Statistic
                    value={card.value}
                    suffix={
                      card.suffix ? (
                        <span className="font-mono text-xs text-slate-500">
                          {card.suffix}
                        </span>
                      ) : undefined
                    }
                    styles={{
                      content: {
                        fontFamily: "var(--font-jetbrains-mono)",
                        fontSize: 24,
                        fontWeight: 700,
                        color: "#ffffff",
                      },
                    }}
                  />
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">{card.sub}</p>
            </Card>
          );
        })}
      </section>

      {/* Attack Demo Bar + Telemetry Analytics */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Risk Score Sparkline & Severity Distribution */}
        <Card
          className="aegis-card xl:col-span-7"
          styles={{ body: { padding: 20 } }}
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Radar className="h-4 w-4 text-cyan-400" />
                {t.overview.radarTitle}
              </h2>
              <p className="text-xs text-slate-400">{t.overview.radarSubtitle}</p>
            </div>
            <Tag className="!m-0 !font-mono !text-[11px]">
              {format(t.overview.sampledEvents, { n: events.length })}
            </Tag>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            {/* Pure SVG Risk Score Sparkline */}
            <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3 md:col-span-7">
              <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                <span>{t.overview.riskTrendTitle}</span>
                <span className="font-mono text-cyan-300">
                  {format(t.overview.latestScore, {
                    score: riskSeries[riskSeries.length - 1] ?? 0,
                  })}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${sparklineWidth} ${sparklineHeight}`}
                className="h-28 w-full overflow-visible"
                role="img"
                aria-label={t.overview.riskTrendTitle}
              >
                <defs>
                  <linearGradient id="aegisSparkFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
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
                  return (
                    <circle
                      key={`${idx}-${val}`}
                      cx={x}
                      cy={y}
                      r="3"
                      fill={getRiskStrokeColor(val)}
                      stroke="#070b15"
                      strokeWidth="1.2"
                    />
                  );
                })}
              </svg>
              <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
                <span>{t.overview.hitlGateLine}</span>
                <span>{t.overview.autoPauseLine}</span>
              </div>
            </div>

            {/* Severity Distribution with AntD Progress */}
            <div className="flex flex-col justify-between rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 md:col-span-5">
              <div className="mb-2 text-[11px] font-medium text-slate-400">
                {t.overview.severityDistribution}
              </div>
              <div className="space-y-2">
                {(
                  [
                    ["CRITICAL", severityBuckets.CRITICAL, "#f43f5e", "text-rose-300"],
                    ["HIGH", severityBuckets.HIGH, "#f59e0b", "text-amber-300"],
                    ["MEDIUM", severityBuckets.MEDIUM, "#facc15", "text-yellow-300"],
                    ["LOW / INFO", severityBuckets.LOW, "#22d3ee", "text-cyan-300"],
                  ] as const
                ).map(([label, count, color, textClass]) => {
                  const pct = Math.round((count / totalForBars) * 100);
                  return (
                    <div key={label}>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={cn("font-mono font-medium", textClass)}>
                          {label}
                        </span>
                        <span className="font-mono text-slate-400">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <Progress
                        percent={count > 0 ? Math.max(6, pct) : 0}
                        showInfo={false}
                        strokeColor={color}
                        railColor="#1e293b"
                        size="small"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        {/* Quick Attack Scenario Injection Panel */}
        <Card
          className="aegis-card xl:col-span-5"
          styles={{ body: { padding: 20, height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between" } }}
        >
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Flame className="h-4 w-4 text-amber-400" />
                {t.overview.injectorTitle}
              </h2>
              <Tag color="warning" className="!m-0 !font-mono !text-[10px]">
                {t.overview.injectorBadge}
              </Tag>
            </div>
            <p className="mb-4 text-xs text-slate-400">{t.overview.injectorDesc}</p>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {DEMO_SCENARIOS.map(({ scenario, accentClass }) => {
                const isInjecting = injectingScenario === scenario;
                const copy = t.overview.demoAttacks[scenario];
                return (
                  <Button
                    key={scenario}
                    disabled={injectingScenario !== null}
                    loading={isInjecting}
                    onClick={() => onInjectAttack(scenario)}
                    className={cn(
                      "!h-auto !whitespace-normal !rounded-xl !p-3 !text-left",
                      accentClass
                    )}
                  >
                    <div className="flex w-full flex-col items-start">
                      <div className="flex w-full items-center justify-between">
                        <span className="text-xs font-semibold">{copy.label}</span>
                        {!isInjecting && <Zap className="h-3.5 w-3.5" />}
                      </div>
                      <span className="mt-1 text-[11px] font-normal opacity-80">
                        {isInjecting ? t.overview.injectingGraph : copy.desc}
                      </span>
                    </div>
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between rounded-xl border border-[#1b2538] bg-[#070b15] px-3.5 py-2.5 text-xs">
            <span className="text-slate-400">
              {t.overview.vaultBalance}:{" "}
              <strong className="font-mono text-slate-100">
                {formatEth(overview?.testnet?.vault_balance_eth)} ETH
              </strong>
            </span>
            <Button
              type="link"
              size="small"
              className="!p-0"
              icon={<ArrowUpRight className="h-3.5 w-3.5" />}
              iconPlacement="end"
              onClick={() => onNavigate("testnet")}
            >
              {t.overview.openTestnetLab}
            </Button>
          </div>
        </Card>
      </section>

      {/* Latest LangGraph Agent Run */}
      <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Bot className="h-4 w-4 text-emerald-400" />
              {t.overview.latestAgentRun}
            </h2>
            <p className="text-xs text-slate-400">
              {latestRun
                ? `${latestRun.threat_category} · ${t.common.risk} ${latestRun.risk_score}/100 · ${formatRelativeTime(latestRun.created_at, locale)}`
                : t.overview.noRunsYet}
            </p>
          </div>

          <Button
            size="small"
            icon={<ArrowUpRight className="h-3.5 w-3.5" />}
            iconPlacement="end"
            onClick={() => onNavigate("agent")}
          >
            {t.overview.openAgentConsole}
          </Button>
        </div>

        {latestRun ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-200">
                  {latestRun.prompt}
                </span>
                <span
                  className={cn(
                    "font-mono font-semibold",
                    getRiskColor(latestRun.risk_score)
                  )}
                >
                  {t.common.risk} {latestRun.risk_score}/100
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
          <Empty description={t.overview.waitingFirstTrigger} />
        )}
      </Card>

      {/* Latest On-Chain Events Stream */}
      <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldAlert className="h-4 w-4 text-cyan-400" />
              {t.overview.liveEventStream}
            </h2>
            <p className="text-xs text-slate-400">{t.overview.liveEventStreamSub}</p>
          </div>
          <Button
            size="small"
            icon={<ArrowUpRight className="h-3.5 w-3.5" />}
            iconPlacement="end"
            onClick={() => onNavigate("monitor")}
          >
            {t.overview.viewAllEvents}
          </Button>
        </div>

        <div className="space-y-2">
          {events.slice(0, 6).map((evt) => (
            <div
              key={evt.id}
              className="flex flex-col gap-3 rounded-xl border border-[#1b2538] bg-[#070b15]/90 p-3.5 transition hover:border-cyan-500/30 md:flex-row md:items-center md:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Tag
                    color={getSeverityAntdColor(evt.severity)}
                    className="!m-0 !font-mono !text-[10px] !font-semibold"
                  >
                    {evt.severity}
                  </Tag>
                  <span className="font-mono text-xs font-semibold text-slate-100">
                    {evt.event_type}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    #{evt.block_number}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {formatRelativeTime(evt.created_at, locale)}
                  </span>
                </div>
                <p className="truncate text-xs text-slate-300">{evt.summary}</p>
                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
                  <span>
                    {t.common.from}: {truncateAddress(evt.from_address)}
                  </span>
                  <span>
                    {t.common.to}: {truncateAddress(evt.to_address)}
                  </span>
                  <span className="text-slate-300">
                    {formatEth(evt.value_eth)} {evt.token_symbol}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-28">
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="text-slate-500">{t.common.risk}</span>
                    <span className={getRiskColor(evt.risk_score)}>
                      {evt.risk_score}
                    </span>
                  </div>
                  <Progress
                    percent={Math.min(100, evt.risk_score)}
                    showInfo={false}
                    strokeColor={getRiskStrokeColor(evt.risk_score)}
                    railColor="#1e293b"
                    size="small"
                  />
                </div>

                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  onClick={() => onAnalyzeEvent(evt)}
                >
                  {t.overview.analyze}
                </Button>
              </div>
            </div>
          ))}

          {events.length === 0 && <Empty description={t.overview.noEventsYet} />}
        </div>
      </Card>
    </div>
  );
}
