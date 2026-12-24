"use client";

import {
  Activity,
  Bot,
  FlaskConical,
  LayoutDashboard,
  Radio,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type { NavTab } from "@/lib/types";
import type { SocketStatus } from "@/lib/ws";
import { cn } from "@/lib/utils";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  criticalAlerts: number;
  pendingApprovals: number;
  monitoredTargets: number;
  socketStatus: SocketStatus;
  monitorMode?: string;
  llmProvider?: string;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  subtitle: string;
  icon: typeof LayoutDashboard;
}> = [
  {
    id: "overview",
    label: "Command Center",
    subtitle: "Telemetry & Radar",
    icon: LayoutDashboard,
  },
  {
    id: "monitor",
    label: "On-Chain Monitor",
    subtitle: "Watchlist & Feed",
    icon: Radio,
  },
  {
    id: "agent",
    label: "LangGraph Agent",
    subtitle: "Console & HITL",
    icon: Bot,
  },
  {
    id: "testnet",
    label: "Testnet Lab",
    subtitle: "Relayer & Wallet",
    icon: FlaskConical,
  },
  {
    id: "policies",
    label: "Guardrail Policies",
    subtitle: "Thresholds & Rules",
    icon: SlidersHorizontal,
  },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  criticalAlerts,
  pendingApprovals,
  monitoredTargets,
  socketStatus,
  monitorMode,
  llmProvider,
}: SidebarProps) {
  return (
    <aside className="flex w-full flex-col border-b border-[#1b2538] bg-[#080d18]/95 backdrop-blur-md lg:h-screen lg:w-72 lg:shrink-0 lg:border-b-0 lg:border-r">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-[#1b2538] px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/35 bg-gradient-to-br from-cyan-500/20 via-emerald-500/15 to-transparent shadow-glow-cyan">
            <ShieldCheck className="h-5 w-5 text-cyan-300" />
            <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
            </span>
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-base font-semibold tracking-tight text-white">
                AegisAgent
              </span>
              <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-cyan-300">
                SOC
              </span>
            </div>
            <p className="text-[11px] text-slate-400">Web3 AI Threat Guardian</p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex gap-1.5 overflow-x-auto px-3 py-3 lg:flex-1 lg:flex-col lg:overflow-x-visible lg:py-4">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          let badgeCount = 0;
          let badgeTone = "bg-cyan-500/15 text-cyan-300 border-cyan-500/30";

          if (item.id === "monitor" && criticalAlerts > 0) {
            badgeCount = criticalAlerts;
            badgeTone = "bg-rose-500/20 text-rose-300 border-rose-500/40";
          } else if (item.id === "agent" && pendingApprovals > 0) {
            badgeCount = pendingApprovals;
            badgeTone = "bg-amber-500/20 text-amber-200 border-amber-500/40";
          }

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={cn(
                "group flex shrink-0 items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-all lg:w-full",
                isActive
                  ? "border-cyan-500/40 bg-gradient-to-r from-cyan-500/15 via-cyan-500/8 to-transparent text-white shadow-glow-cyan"
                  : "border-transparent text-slate-400 hover:border-[#1b2538] hover:bg-[#0d1320] hover:text-slate-100"
              )}
            >
              <div className="flex items-center gap-3">
                <div
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-lg border transition-colors",
                    isActive
                      ? "border-cyan-400/40 bg-cyan-500/15 text-cyan-300"
                      : "border-[#1b2538] bg-[#0b111e] text-slate-400 group-hover:text-slate-200"
                  )}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-medium leading-tight">{item.label}</div>
                  <div className="hidden text-[11px] text-slate-500 lg:block">
                    {item.subtitle}
                  </div>
                </div>
              </div>

              {badgeCount > 0 && (
                <span
                  className={cn(
                    "ml-2 inline-flex min-w-[22px] items-center justify-center rounded-full border px-1.5 py-0.5 font-mono text-[11px] font-semibold",
                    badgeTone
                  )}
                >
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Engine Status Footer */}
      <div className="hidden border-t border-[#1b2538] p-4 lg:block">
        <div className="rounded-xl border border-[#1b2538] bg-[#0b111e] p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Activity className="h-3.5 w-3.5 text-cyan-400" />
              Sentinel Telemetry
            </span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold",
                socketStatus === "LIVE"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : socketStatus === "RECONNECTING"
                  ? "bg-amber-500/15 text-amber-300"
                  : "bg-rose-500/15 text-rose-300"
              )}
            >
              {socketStatus}
            </span>
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-slate-400">
              <span>Watchlist Targets</span>
              <span className="font-mono text-slate-200">{monitoredTargets}</span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>Monitor Engine</span>
              <span className="font-mono uppercase text-cyan-300">
                {monitorMode || "simulator"}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>LLM Reasoning</span>
              <span className="font-mono uppercase text-emerald-300">
                {llmProvider || "heuristic"}
              </span>
            </div>
          </div>

          {pendingApprovals > 0 && (
            <button
              type="button"
              onClick={() => onSelectTab("agent")}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {pendingApprovals} HITL Approval{pendingApprovals > 1 ? "s" : ""} Waiting
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
