"use client";

import {
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  ShieldAlert,
  Sparkles,
  Zap,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import type { AgentRun } from "@/lib/types";
import {
  cn,
  formatRelativeTime,
  getRiskBarColor,
  getRiskColor,
  getRunStatusStyles,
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

const QUICK_PROMPTS = [
  "Audit primary vault risk and summarize recent anomalies",
  "Check for unlimited ERC-20 approvals and recommend revocation",
  "Simulate emergency vault pause and estimate Sepolia gas cost",
  "Inspect Sepolia gas price, guardian balance, and vault pause status",
];

export function AgentConsole({
  runs,
  explorerUrl,
  runningPrompt,
  onRunPrompt,
  onApproveRun,
  onRejectRun,
}: AgentConsoleProps) {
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
        <div className="rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-500/15 via-amber-500/8 to-transparent p-4 shadow-glow-amber">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-5 w-5 text-amber-300" />
              <div>
                <div className="text-sm font-semibold text-amber-200">
                  {pendingRuns.length} Guardian Execution
                  {pendingRuns.length > 1 ? "s" : ""} Awaiting Human Approval
                </div>
                <p className="text-xs text-amber-100/75">
                  Review the LangGraph simulation trace below and click Approve &
                  Execute or Reject.
                </p>
              </div>
            </div>
            <span className="rounded-full border border-amber-400/40 bg-amber-500/20 px-3 py-1 font-mono text-xs font-semibold text-amber-200">
              HITL INTERRUPT ACTIVE
            </span>
          </div>
        </div>
      )}

      {/* Interactive Operator Prompt Workbench */}
      <section className="aegis-card rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Bot className="h-4 w-4 text-cyan-400" />
              AegisAgent LangGraph Reasoning Console
            </h2>
            <p className="text-xs text-slate-400">
              Query on-chain state, trigger risk audits, simulate defensive transactions, or invoke guardian execution
            </p>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#1b2538] bg-[#070b15] px-3 py-1.5 text-xs">
            <input
              type="checkbox"
              checked={autoExecuteOverride}
              onChange={(e) => setAutoExecuteOverride(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-cyan-400 focus:ring-cyan-500"
            />
            <Zap className="h-3.5 w-3.5 text-amber-400" />
            <span className="text-slate-300">Auto-Execute Override</span>
          </label>
        </div>

        {/* Quick-Prompt Chips */}
        <div className="mb-3 flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={runningPrompt}
              onClick={() => handleQuickPrompt(chip)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#1b2538] bg-[#090f1d] px-3 py-1.5 text-xs text-slate-300 transition hover:border-cyan-500/45 hover:bg-cyan-500/10 hover:text-cyan-200 disabled:opacity-50"
            >
              <Sparkles className="h-3 w-3 text-cyan-400" />
              {chip}
            </button>
          ))}
        </div>

        {/* Prompt Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:flex-row">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask AegisAgent to analyze a threat, inspect vault telemetry, or prepare a defensive transaction…"
            className="flex-1 rounded-xl border border-[#1b2538] bg-[#070b15] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={runningPrompt || !prompt.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-400/50 bg-gradient-to-r from-cyan-500/25 to-emerald-500/20 px-5 py-3 text-sm font-semibold text-white transition hover:from-cyan-500/35 hover:to-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {runningPrompt ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Running Graph…
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Dispatch Agent
              </>
            )}
          </button>
        </form>
      </section>

      {/* Chronological Run History */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Agent Execution History ({runs.length})
          </h3>
        </div>

        {runs.map((run) => (
          <article
            key={run.id}
            className={cn(
              "aegis-card rounded-2xl p-5",
              run.status === "PENDING_APPROVAL" && "border-amber-500/45"
            )}
          >
            {/* Run Metadata Header */}
            <div className="mb-3 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded border border-[#1b2538] bg-[#070b15] px-2 py-0.5 font-mono text-[10px] uppercase text-cyan-300">
                    {run.trigger_type}
                  </span>
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                      getRunStatusStyles(run.status)
                    )}
                  >
                    {run.status}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {run.threat_category}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {formatRelativeTime(run.created_at)}
                  </span>
                </div>
                <h4 className="text-sm font-semibold text-white">{run.prompt}</h4>
              </div>

              {/* Risk Meter */}
              <div className="w-full md:w-44">
                <div className="mb-1 flex items-center justify-between font-mono text-xs">
                  <span className="text-slate-400">Risk Score</span>
                  <span className={cn("font-bold", getRiskColor(run.risk_score))}>
                    {run.risk_score}/100
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={cn("h-full rounded-full", getRiskBarColor(run.risk_score))}
                    style={{ width: `${Math.min(100, run.risk_score)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Assistant Reasoning Output */}
            <div className="mb-4 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5 font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  AegisAgent Assessment
                </span>
                <span className="font-mono">
                  Policy: <strong className="text-slate-200">{run.policy_decision}</strong>{" "}
                  · Sim:{" "}
                  <strong
                    className={
                      run.simulation_ok ? "text-emerald-300" : "text-rose-300"
                    }
                  >
                    {run.simulation_ok ? "PASS" : "WARN"}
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
          </article>
        ))}

        {runs.length === 0 && (
          <div className="aegis-card rounded-2xl p-10 text-center text-xs text-slate-500">
            No agent runs yet. Click a quick prompt above or type an instruction to run the LangGraph workflow.
          </div>
        )}
      </section>
    </div>
  );
}
