"use client";

import { Alert, Button, Card, Empty, Input, Progress, Space, Switch, Tag } from "antd";
import {
  Bot,
  CheckCircle2,
  Send,
  ShieldAlert,
  Sparkles,
  Zap,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { useI18n } from "@/lib/i18n";
import type { AgentRun } from "@/lib/types";
import {
  cn,
  formatRelativeTime,
  getRiskColor,
  getRiskStrokeColor,
  getRunStatusAntdColor,
} from "@/lib/utils";
import { LangGraphTrace } from "./LangGraphTrace";

interface AgentConsoleProps {
  runs: AgentRun[];
  explorerUrl?: string;
  runningPrompt: boolean;
  onRunPrompt: (prompt: string, autoExecuteOverride?: boolean) => Promise<void>;
  onApproveRun: (runId: string, note?: string) => Promise<void>;
  onRejectRun: (runId: string, note?: string) => Promise<void>;
}

export function AgentConsole({
  runs,
  explorerUrl,
  runningPrompt,
  onRunPrompt,
  onApproveRun,
  onRejectRun,
}: AgentConsoleProps) {
  const { t, locale, format } = useI18n();
  const [prompt, setPrompt] = useState("");
  const [autoExecuteOverride, setAutoExecuteOverride] = useState(false);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);

  const pendingRuns = runs.filter((r) => r.status === "PENDING_APPROVAL");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || runningPrompt) return;
    setPrompt("");
    await onRunPrompt(text, autoExecuteOverride);
  };

  const handleQuickPrompt = async (q: string) => {
    if (runningPrompt) return;
    await onRunPrompt(q, autoExecuteOverride);
  };

  const handleApprove = async (runId: string, note?: string) => {
    setBusyRunId(runId);
    try {
      await onApproveRun(runId, note);
    } finally {
      setBusyRunId(null);
    }
  };

  const handleReject = async (runId: string, note?: string) => {
    setBusyRunId(runId);
    try {
      await onRejectRun(runId, note);
    } finally {
      setBusyRunId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* HITL Pending Approvals Banner */}
      {pendingRuns.length > 0 && (
        <Alert
          type="warning"
          showIcon
          icon={<ShieldAlert className="h-5 w-5 text-amber-300" />}
          className="!rounded-2xl !border-amber-500/40 !bg-amber-500/10"
          title={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-amber-200">
                {format(
                  pendingRuns.length > 1
                    ? t.agent.pendingBannerPlural
                    : t.agent.pendingBannerSingle,
                  { n: pendingRuns.length }
                )}
              </span>
              <Tag color="warning" className="!m-0 !font-mono !text-xs">
                {t.agent.hitlBadge}
              </Tag>
            </div>
          }
          description={
            <span className="text-xs text-amber-100/80">
              {t.agent.pendingBannerDesc}
            </span>
          }
        />
      )}

      {/* Interactive Operator Prompt Workbench */}
      <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Bot className="h-4 w-4 text-cyan-400" />
              {t.agent.consoleTitle}
            </h2>
            <p className="text-xs text-slate-400">{t.agent.consoleSubtitle}</p>
          </div>

          <div className="inline-flex items-center gap-2.5 rounded-xl border border-[#1b2538] bg-[#070b15] px-3 py-1.5 text-xs">
            <Zap className="h-3.5 w-3.5 text-amber-400" />
            <span className="text-slate-300">{t.agent.autoExecuteOverride}</span>
            <Switch
              size="small"
              checked={autoExecuteOverride}
              onChange={(checked) => setAutoExecuteOverride(checked)}
            />
          </div>
        </div>

        {/* Quick-Prompt Chips */}
        <div className="mb-3 flex flex-wrap gap-2">
          {t.agent.quickPrompts.map((chip) => (
            <Button
              key={chip}
              size="small"
              shape="round"
              disabled={runningPrompt}
              icon={<Sparkles className="h-3 w-3 text-cyan-400" />}
              onClick={() => handleQuickPrompt(chip)}
              className="!border-[#1b2538] !bg-[#090f1d] !text-xs !text-slate-300 hover:!border-cyan-500/45 hover:!text-cyan-200"
            >
              {chip}
            </Button>
          ))}
        </div>

        {/* Prompt Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:flex-row">
          <Input
            size="large"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t.agent.promptPlaceholder}
            allowClear
            className="flex-1"
          />
          <Button
            type="primary"
            htmlType="submit"
            size="large"
            loading={runningPrompt}
            disabled={!prompt.trim()}
            icon={<Send className="h-4 w-4" />}
          >
            {runningPrompt ? t.agent.runningGraph : t.agent.dispatchAgent}
          </Button>
        </form>
      </Card>

      {/* Chronological Run History */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {format(t.agent.historyTitle, { n: runs.length })}
          </h3>
        </div>

        {runs.map((run) => (
          <Card
            key={run.id}
            className={cn(
              "aegis-card",
              run.status === "PENDING_APPROVAL" && "!border-amber-500/45"
            )}
            styles={{ body: { padding: 20 } }}
          >
            {/* Run Metadata Header */}
            <div className="mb-3 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div className="space-y-1.5">
                <Space wrap size={6}>
                  <Tag color="cyan" className="!m-0 !font-mono !text-[10px] uppercase">
                    {run.trigger_type}
                  </Tag>
                  <Tag
                    color={getRunStatusAntdColor(run.status)}
                    className="!m-0 !font-mono !text-[10px] !font-semibold"
                  >
                    {run.status}
                  </Tag>
                  <span className="font-mono text-[11px] text-slate-400">
                    {run.threat_category}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {formatRelativeTime(run.created_at, locale)}
                  </span>
                </Space>
                <h4 className="text-sm font-semibold text-white">{run.prompt}</h4>
              </div>

              {/* Risk Meter */}
              <div className="w-full md:w-44">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="text-slate-400">{t.agent.riskScore}</span>
                  <span className={cn("font-bold", getRiskColor(run.risk_score))}>
                    {run.risk_score}/100
                  </span>
                </div>
                <Progress
                  percent={Math.min(100, run.risk_score)}
                  showInfo={false}
                  strokeColor={getRiskStrokeColor(run.risk_score)}
                  railColor="#1e293b"
                  size="small"
                />
              </div>
            </div>

            {/* Assistant Reasoning Output */}
            <div className="mb-4 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5 font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {t.agent.assessmentTitle}
                </span>
                <span className="font-mono">
                  {t.agent.policyLabel}:{" "}
                  <strong className="text-slate-200">{run.policy_decision}</strong> ·{" "}
                  {t.agent.simLabel}:{" "}
                  <strong
                    className={
                      run.simulation_ok ? "text-emerald-300" : "text-rose-300"
                    }
                  >
                    {run.simulation_ok ? t.common.pass : t.common.warn}
                  </strong>
                </span>
              </div>
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                {run.assistant_message}
              </p>
            </div>

            {/* Interactive 7-Node LangGraph Trace + Inline HITL Controls */}
            <LangGraphTrace
              run={run}
              explorerUrl={explorerUrl}
              onApprove={handleApprove}
              onReject={handleReject}
              busyAction={busyRunId === run.id}
            />
          </Card>
        ))}

        {runs.length === 0 && (
          <Card className="aegis-card">
            <Empty description={t.agent.noRunsEmpty} />
          </Card>
        )}
      </section>
    </div>
  );
}
