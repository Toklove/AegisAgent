"use client";

import { Badge, Button, Card, Menu, Tag } from "antd";
import type { MenuProps } from "antd";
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
import { useI18n } from "@/lib/i18n";
import type { NavTab } from "@/lib/types";
import type { SocketStatus } from "@/lib/ws";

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
  const { t, format } = useI18n();

  const navConfig: Array<{
    id: NavTab;
    label: string;
    subtitle: string;
    icon: typeof LayoutDashboard;
    badge?: number;
    badgeColor?: string;
  }> = [
    {
      id: "overview",
      label: t.nav.overview,
      subtitle: t.nav.overviewSub,
      icon: LayoutDashboard,
    },
    {
      id: "monitor",
      label: t.nav.monitor,
      subtitle: t.nav.monitorSub,
      icon: Radio,
      badge: criticalAlerts > 0 ? criticalAlerts : undefined,
      badgeColor: "#f43f5e",
    },
    {
      id: "agent",
      label: t.nav.agent,
      subtitle: t.nav.agentSub,
      icon: Bot,
      badge: pendingApprovals > 0 ? pendingApprovals : undefined,
      badgeColor: "#f59e0b",
    },
    {
      id: "testnet",
      label: t.nav.testnet,
      subtitle: t.nav.testnetSub,
      icon: FlaskConical,
    },
    {
      id: "policies",
      label: t.nav.policies,
      subtitle: t.nav.policiesSub,
      icon: SlidersHorizontal,
    },
  ];

  const menuItems: MenuProps["items"] = navConfig.map((item) => {
    const Icon = item.icon;
    return {
      key: item.id,
      icon: <Icon className="h-4 w-4 shrink-0" />,
      label: (
        <div className="flex items-center justify-between gap-2 py-0.5">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium leading-tight">
              {item.label}
            </div>
            <div className="hidden truncate text-[11px] text-slate-500 lg:block">
              {item.subtitle}
            </div>
          </div>
          {item.badge ? (
            <Badge
              count={item.badge}
              color={item.badgeColor}
              size="small"
              className="shrink-0"
            />
          ) : null}
        </div>
      ),
    };
  });

  const socketLabel =
    socketStatus === "LIVE"
      ? t.common.live
      : socketStatus === "RECONNECTING"
      ? t.common.reconnecting
      : t.common.offline;

  const socketTagColor =
    socketStatus === "LIVE"
      ? "success"
      : socketStatus === "RECONNECTING"
      ? "warning"
      : "error";

  return (
    <aside className="flex w-full flex-col border-b border-[#1b2538] bg-[#080d18]/95 backdrop-blur-md lg:sticky lg:top-0 lg:h-screen lg:w-72 lg:shrink-0 lg:border-b-0 lg:border-r">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-[#1b2538] px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/35 bg-gradient-to-br from-cyan-500/20 via-emerald-500/15 to-transparent">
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
              <Tag color="cyan" className="!m-0 !px-1.5 !py-0 !font-mono !text-[10px]">
                SOC
              </Tag>
            </div>
            <p className="text-[11px] text-slate-400">{t.common.brandSubtitle}</p>
          </div>
        </div>
      </div>

      {/* Ant Design Navigation Menu */}
      <div className="overflow-x-auto px-2 py-2 lg:flex-1 lg:overflow-x-visible lg:py-3">
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[activeTab]}
          items={menuItems}
          onClick={({ key }) => onSelectTab(key as NavTab)}
          className="aegis-sidebar-menu !bg-transparent"
        />
      </div>

      {/* Engine Status Footer */}
      <div className="hidden border-t border-[#1b2538] p-4 lg:block">
        <Card
          size="small"
          className="!border-[#1b2538] !bg-[#0b111e]"
          styles={{ body: { padding: 14 } }}
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Activity className="h-3.5 w-3.5 text-cyan-400" />
              {t.nav.telemetryTitle}
            </span>
            <Tag color={socketTagColor} className="!m-0 !font-mono !text-[10px]">
              {socketLabel}
            </Tag>
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-slate-400">
              <span>{t.nav.watchlistTargets}</span>
              <span className="font-mono text-slate-200">{monitoredTargets}</span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>{t.nav.monitorEngine}</span>
              <span className="font-mono uppercase text-cyan-300">
                {monitorMode || "simulator"}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>{t.nav.llmReasoning}</span>
              <span className="font-mono uppercase text-emerald-300">
                {llmProvider || "heuristic"}
              </span>
            </div>
          </div>

          {pendingApprovals > 0 && (
            <Button
              block
              size="small"
              className="!mt-3 !border-amber-500/40 !bg-amber-500/15 !text-amber-200 hover:!bg-amber-500/25"
              icon={<ShieldAlert className="h-3.5 w-3.5" />}
              onClick={() => onSelectTab("agent")}
            >
              {format(
                pendingApprovals > 1
                  ? t.nav.hitlWaitingPlural
                  : t.nav.hitlWaitingSingle,
                { n: pendingApprovals }
              )}
            </Button>
          )}
        </Card>
      </div>
    </aside>
  );
}
