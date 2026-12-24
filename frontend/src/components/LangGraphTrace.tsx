"use client";

import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  GitBranch,
  MinusCircle,
  PlayCircle,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import type { AgentRun, TraceNodeName, TraceStep } from "@/lib/types";
import { cn, getExplorerTxUrl, getRunStatusStyles, truncateAddress } from "@/lib/utils";

const CANONICAL_NODES: Array<{ id: TraceNodeName; label: string; short: string }> = [
  { id: "monitor_ingest", label: "Monitor Ingest", short: "Ingest" },
  { id: "onchain_enrich", label: "On-Chain Enrich", short: "Enrich" },
  { id: "risk_analyzer", label: "Risk Analyzer", short: "Analyze" },
  { id: "policy_guard", label: "Policy Guard", short: "Policy" },
  { id: "tx_simulator", label: "TX Simulator", short: "Simulate" },
  { id: "hitl_gate", label: "HITL Gate", short: "HITL" },
  { id: "testnet_executor", label: "Testnet Executor", short: "Execute" },
];

interface LangGraphTraceProps {
  run: AgentRun;
  explorerUrl?: string;
  compact?: boolean;
  onApprove?: (runId: string, note?: string) => Promise<void> | void;
  onReject?: (runId: string, note?: string) => Promise<void> | void;
  busyAction?: boolean;
}

function getStepStyle(status?: TraceStep["status"]) {
  switch (status) {
    case "completed":
      return {
        border: "border-emerald-500/40 bg-emerald-500/10",
        badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
        connector: "bg-emerald-500/50",
        icon: <CheckCircle2 className="h-4 w-4 text-emerald-400" />,
      };
    case "waiting":
      return {
        border: "border-amber-500/50 bg-amber-500/12 shadow-glow-amber",
        badge: "bg-amber-500/20 text-amber-200 border-amber-500/45",
        connector: "bg-amber-500/50",
        icon: <Clock className="h-4 w-4 animate-pulse text-amber-300" />,
      };
    case "failed":
      return {
        border: "border-rose-500/45 bg-rose-500/10",
        badge: "bg-rose-500/15 text-rose-300 border-rose-500/40",
        connector: "bg-rose-500/40",
        icon: <XCircle className="h-4 w-4 text-rose-400" />,
      };
    case "skipped":
      return {
        border: "border-slate-700/80 bg-slate-900/60 opacity-75",
        badge: "bg-slate-700/30 text-slate-400 border-slate-600/40",
        connector: "bg-slate-700/60",
        icon: <MinusCircle className="h-4 w-4 text-slate-500" />,
      };
    default:
      return {
        border: "border-[#1b2538] bg-[#0b111e] opacity-55",
        badge: "bg-slate-800 text-slate-500 border-slate-700",
        connector: "bg-[#1b2538]",
        icon: <AlertCircle className="h-4 w-4 text-slate-600" />,
      };
  }
}

export function LangGraphTrace({
  run,
  explorerUrl,
  compact = false,
  onApprove,
  onReject,
  busyAction = false,
}: LangGraphTraceProps) {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [localBusy, setLocalBusy] = useState(false);

  const traceByNode = new Map<string, TraceStep>();
  for (const step of run.trace || []) {
    traceByNode.set(step.node, step);
  }

  // Merge canonical 7 nodes with any extra custom trace nodes
  const extraSteps = (run.trace || []).filter(
    (s) => !CANONICAL_NODES.some((c) => c.id === s.node)
  );

  const pipelineNodes = [
    ...CANONICAL_NODES.map((c) => ({
      id: c.id,
      label: c.label,
      short: c.short,
      step: traceByNode.get(c.id),
    })),
    ...extraSteps.map((s) => ({
      id: s.node,
      label: s.node,
      short: s.node,
      step: s,
    })),
  ];

  const activeStep = selectedNode
    ? pipelineNodes.find((n) => n.id === selectedNode)?.step
    : null;

  const isPendingApproval = run.status === "PENDING_APPROVAL";
  const isBusy = busyAction || localBusy;

  const handleDecision = async (kind: "approve" | "reject") => {
    if (isBusy) return;
    setLocalBusy(true);
    try {
      if (kind === "approve" && onApprove) {
        await onApprove(run.id, reviewNote.trim() || undefined);
      } else if (kind === "reject" && onReject) {
        await onReject(run.id, reviewNote.trim() || undefined);
      }
      setReviewNote("");
    } finally {
      setLocalBusy(false);
    }
  };

  const totalLatency = (run.trace || []).reduce(
    (acc, s) => acc + (Number.isFinite(s.duration_ms) ? s.duration_ms : 0),
    0
  );

  return (
    <div className="rounded-2xl border border-[#1b2538] bg-[#0a0f1c]/90 p-4">
      {/* Header Row */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-cyan-400" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            LangGraph Execution Pipeline
          </span>
          <span className="rounded border border-[#1b2538] bg-[#0f172a] px-2 py-0.5 font-mono text-[11px] text-slate-400">
            {totalLatency}ms total
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
              getRunStatusStyles(run.status)
            )}
          >
            {run.status}
          </span>
          {run.recommended_action && (
            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] text-cyan-200">
              {run.recommended_action}
            </span>
          )}
          {run.tx_hash && (
            <a
              href={getExplorerTxUrl(explorerUrl, run.tx_hash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300 transition hover:bg-emerald-500/20"
            >
              {run.tx_mode || "TX"}: {truncateAddress(run.tx_hash, 6, 4)}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>

      {/* Horizontal Scrollable Pipeline Track */}
      <div className="overflow-x-auto pb-1">
        <div className="flex min-w-max items-stretch gap-1.5">
          {pipelineNodes.map((node, index) => {
            const style = getStepStyle(node.step?.status);
            const isSelected = selectedNode === node.id;

            return (
              <div key={node.id} className="flex items-center">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedNode((prev) => (prev === node.id ? null : node.id))
                  }
                  className={cn(
                    "group flex flex-col justify-between rounded-xl border p-2.5 text-left transition-all",
                    compact ? "w-32" : "w-36",
                    style.border,
                    isSelected && "ring-2 ring-cyan-400/70"
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      {style.icon}
                      <span className="font-mono text-[10px] text-slate-400">
                        0{index + 1}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">
                      {node.step ? `${node.step.duration_ms}ms` : "—"}
                    </span>
                  </div>

                  <div className="mt-2">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      {compact ? node.short : node.label}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <span
                        className={cn(
                          "inline-block rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider",
                          style.badge
                        )}
                      >
                        {node.step?.status || "pending"}
                      </span>
                      {node.step &&
                        (isSelected ? (
                          <ChevronDown className="h-3 w-3 text-cyan-300" />
                        ) : (
                          <ChevronRight className="h-3 w-3 text-slate-500 group-hover:text-slate-300" />
                        ))}
                    </div>
                  </div>
                </button>

                {index < pipelineNodes.length - 1 && (
                  <div className="flex items-center px-0.5">
                    <div className={cn("h-0.5 w-3 rounded-full", style.connector)} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Expandable Node Details JSON Inspector */}
      {activeStep && (
        <div className="mt-3 rounded-xl border border-cyan-500/25 bg-[#060a14] p-3">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-cyan-300">
                {activeStep.node}
              </span>
              <span className="text-xs text-slate-300">{activeStep.summary}</span>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              {activeStep.duration_ms}ms · {activeStep.status}
            </span>
          </div>
          <pre className="max-h-52 overflow-auto rounded-lg border border-[#1b2538] bg-[#04070e] p-2.5 font-mono text-[11px] leading-relaxed text-slate-300">
            {JSON.stringify(activeStep.details ?? {}, null, 2)}
          </pre>
        </div>
      )}

      {/* One-Click HITL Approval Gate */}
      {isPendingApproval && (onApprove || onReject) && (
        <div className="mt-3 rounded-xl border border-amber-500/40 bg-gradient-to-r from-amber-500/12 via-amber-500/8 to-transparent p-3.5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                <ShieldCheck className="h-4 w-4 text-amber-300" />
                Human-in-the-Loop Gate Active · Policy: {run.policy_decision}
              </div>
              <p className="text-xs text-slate-300">
                Recommended action:{" "}
                <span className="font-mono font-semibold text-amber-200">
                  {run.recommended_action}
                </span>{" "}
                · Simulation:{" "}
                <span
                  className={
                    run.simulation_ok ? "text-emerald-300" : "text-rose-300"
                  }
                >
                  {run.simulation_summary || (run.simulation_ok ? "Passed" : "Warning")}
                </span>
              </p>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Optional reviewer note…"
                className="w-full rounded-lg border border-amber-500/30 bg-[#070b15] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none sm:w-48"
              />
              {onApprove && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleDecision("approve")}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  {isBusy ? "Executing…" : "Approve & Execute"}
                </button>
              )}
              {onReject && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleDecision("reject")}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
