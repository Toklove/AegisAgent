"use client";

import { Alert, Button, Input, Space, Tag } from "antd";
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
import { useI18n } from "@/lib/i18n";
import type { AgentRun, TraceNodeName, TraceStep } from "@/lib/types";
import {
  cn,
  getExplorerTxUrl,
  getRunStatusAntdColor,
  truncateAddress,
} from "@/lib/utils";

const CANONICAL_NODE_IDS: TraceNodeName[] = [
  "monitor_ingest",
  "onchain_enrich",
  "risk_analyzer",
  "policy_guard",
  "tx_simulator",
  "hitl_gate",
  "testnet_executor",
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
        tagColor: "success",
        connector: "bg-emerald-500/50",
        icon: <CheckCircle2 className="h-4 w-4 text-emerald-400" />,
      };
    case "waiting":
      return {
        border: "border-amber-500/50 bg-amber-500/12",
        tagColor: "warning",
        connector: "bg-amber-500/50",
        icon: <Clock className="h-4 w-4 animate-pulse text-amber-300" />,
      };
    case "failed":
      return {
        border: "border-rose-500/45 bg-rose-500/10",
        tagColor: "error",
        connector: "bg-rose-500/40",
        icon: <XCircle className="h-4 w-4 text-rose-400" />,
      };
    case "skipped":
      return {
        border: "border-slate-700/80 bg-slate-900/60 opacity-75",
        tagColor: "default",
        connector: "bg-slate-700/60",
        icon: <MinusCircle className="h-4 w-4 text-slate-500" />,
      };
    default:
      return {
        border: "border-[#1b2538] bg-[#0b111e] opacity-55",
        tagColor: "default",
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
  const { t, format } = useI18n();
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [localBusy, setLocalBusy] = useState(false);

  const traceByNode = new Map<string, TraceStep>();
  for (const step of run.trace || []) {
    traceByNode.set(step.node, step);
  }

  const extraSteps = (run.trace || []).filter(
    (s) => !CANONICAL_NODE_IDS.includes(s.node as TraceNodeName)
  );

  const pipelineNodes = [
    ...CANONICAL_NODE_IDS.map((id) => ({
      id,
      label: t.trace.nodes[id].label,
      short: t.trace.nodes[id].short,
      step: traceByNode.get(id),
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

  const translateStepStatus = (status?: TraceStep["status"]) => {
    switch (status) {
      case "completed":
        return t.common.completed;
      case "waiting":
        return t.common.waiting;
      case "failed":
        return t.common.failed;
      case "skipped":
        return t.common.skipped;
      default:
        return t.common.pending;
    }
  };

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
    <div className="rounded-xl border border-[#1b2538] bg-[#0a0f1c]/90 p-4">
      {/* Header Row */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-cyan-400" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            {t.trace.title}
          </span>
          <Tag className="!m-0 !font-mono !text-[11px]">
            {format(t.trace.totalLatency, { ms: totalLatency })}
          </Tag>
        </div>

        <Space size={6} wrap>
          <Tag
            color={getRunStatusAntdColor(run.status)}
            className="!m-0 !font-mono !text-[11px] !font-semibold"
          >
            {run.status}
          </Tag>
          {run.recommended_action && (
            <Tag color="cyan" className="!m-0 !font-mono !text-[11px]">
              {run.recommended_action}
            </Tag>
          )}
          {run.tx_hash && (
            <a
              href={getExplorerTxUrl(explorerUrl, run.tx_hash)}
              target="_blank"
              rel="noreferrer"
            >
              <Tag
                color="success"
                className="!m-0 inline-flex items-center gap-1 !font-mono !text-[11px]"
              >
                {run.tx_mode || "TX"}: {truncateAddress(run.tx_hash, 6, 4)}
                <ExternalLink className="inline h-3 w-3" />
              </Tag>
            </a>
          )}
        </Space>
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
                    <div className="mt-1.5 flex items-center justify-between gap-1">
                      <Tag
                        color={style.tagColor}
                        className="!m-0 !px-1.5 !py-0 !font-mono !text-[10px] !leading-4"
                      >
                        {translateStepStatus(node.step?.status)}
                      </Tag>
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
              <Tag color="cyan" className="!m-0 !font-mono !text-xs">
                {activeStep.node}
              </Tag>
              <span className="text-xs text-slate-300">{activeStep.summary}</span>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              {activeStep.duration_ms}ms · {translateStepStatus(activeStep.status)}
            </span>
          </div>
          <pre className="max-h-52 overflow-auto rounded-lg border border-[#1b2538] bg-[#04070e] p-2.5 font-mono text-[11px] leading-relaxed text-slate-300">
            {JSON.stringify(activeStep.details ?? {}, null, 2)}
          </pre>
        </div>
      )}

      {/* One-Click HITL Approval Gate */}
      {isPendingApproval && (onApprove || onReject) && (
        <Alert
          type="warning"
          showIcon
          icon={<ShieldCheck className="h-4 w-4 text-amber-300" />}
          className="!mt-3 !rounded-xl !border-amber-500/40 !bg-amber-500/10"
          title={
            <span className="text-xs font-semibold text-amber-200">
              {format(t.trace.hitlActive, { decision: run.policy_decision })}
            </span>
          }
          description={
            <div className="mt-1 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="text-xs text-slate-300">
                {t.trace.recommendedAction}:{" "}
                <Tag color="gold" className="!mx-1 !font-mono">
                  {run.recommended_action}
                </Tag>
                · {t.trace.simulation}:{" "}
                <span
                  className={
                    run.simulation_ok ? "text-emerald-300" : "text-rose-300"
                  }
                >
                  {run.simulation_summary ||
                    (run.simulation_ok ? t.common.pass : t.common.warn)}
                </span>
              </div>

              <Space wrap size={8}>
                <Input
                  size="small"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder={t.trace.reviewerNotePlaceholder}
                  className="!w-48"
                  allowClear
                />
                {onApprove && (
                  <Button
                    type="primary"
                    size="small"
                    loading={isBusy}
                    icon={<PlayCircle className="h-3.5 w-3.5" />}
                    onClick={() => handleDecision("approve")}
                  >
                    {isBusy ? t.trace.executing : t.trace.approveExecute}
                  </Button>
                )}
                {onReject && (
                  <Button
                    danger
                    size="small"
                    disabled={isBusy}
                    icon={<XCircle className="h-3.5 w-3.5" />}
                    onClick={() => handleDecision("reject")}
                  >
                    {t.trace.reject}
                  </Button>
                )}
              </Space>
            </div>
          }
        />
      )}
    </div>
  );
}
