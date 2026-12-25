import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Locale } from "./i18n";
import type { EventSeverity } from "./types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function truncateAddress(
  address?: string | null,
  start = 6,
  end = 4
): string {
  if (!address) return "—";
  if (address.length <= start + end + 2) return address;
  return `${address.slice(0, start)}…${address.slice(-end)}`;
}

export function formatRelativeTime(iso?: string | null, locale: Locale = "zh"): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (locale === "zh") {
    if (diffSec < 10) return "刚刚";
    if (diffSec < 60) return `${diffSec}秒前`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}分钟前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}小时前`;
    return `${Math.floor(diffHr / 24)}天前`;
  }
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function formatEth(value?: number | null, decimals = 4): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "0.00";
  if (value === 0) return "0";
  if (Math.abs(value) < 0.0001) return value.toExponential(2);
  return Number(value.toFixed(decimals)).toString();
}

export function getSeverityAntdColor(severity?: EventSeverity | string): string {
  switch (severity) {
    case "CRITICAL":
      return "error";
    case "HIGH":
      return "warning";
    case "MEDIUM":
      return "gold";
    case "LOW":
      return "cyan";
    default:
      return "default";
  }
}

export function getSeverityStyles(severity?: EventSeverity | string) {
  switch (severity) {
    case "CRITICAL":
      return {
        badge: "bg-rose-500/15 text-rose-300 border-rose-500/40",
        dot: "bg-rose-400",
        text: "text-rose-400",
      };
    case "HIGH":
      return {
        badge: "bg-amber-500/15 text-amber-300 border-amber-500/40",
        dot: "bg-amber-400",
        text: "text-amber-400",
      };
    case "MEDIUM":
      return {
        badge: "bg-yellow-500/15 text-yellow-200 border-yellow-500/35",
        dot: "bg-yellow-300",
        text: "text-yellow-300",
      };
    case "LOW":
      return {
        badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/35",
        dot: "bg-cyan-400",
        text: "text-cyan-400",
      };
    default:
      return {
        badge: "bg-slate-500/15 text-slate-300 border-slate-500/35",
        dot: "bg-slate-400",
        text: "text-slate-400",
      };
  }
}

export function getRiskColor(score: number): string {
  if (score >= 80) return "text-rose-400";
  if (score >= 60) return "text-amber-400";
  if (score >= 35) return "text-cyan-300";
  return "text-emerald-400";
}

export function getRiskStrokeColor(score: number): string {
  if (score >= 80) return "#fb7185";
  if (score >= 60) return "#fbbf24";
  if (score >= 35) return "#22d3ee";
  return "#34d399";
}

export function getRiskBarColor(score: number): string {
  if (score >= 80) return "bg-rose-500";
  if (score >= 60) return "bg-amber-400";
  if (score >= 35) return "bg-cyan-400";
  return "bg-emerald-400";
}

export function getRunStatusAntdColor(status?: string): string {
  switch (status) {
    case "PENDING_APPROVAL":
      return "warning";
    case "APPROVED":
    case "COMPLETED":
      return "success";
    case "REJECTED":
    case "FAILED":
      return "error";
    default:
      return "default";
  }
}

export function getRunStatusStyles(status?: string): string {
  switch (status) {
    case "PENDING_APPROVAL":
      return "bg-amber-500/15 text-amber-300 border-amber-500/40";
    case "APPROVED":
    case "COMPLETED":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/40";
    case "REJECTED":
      return "bg-rose-500/15 text-rose-300 border-rose-500/40";
    case "FAILED":
      return "bg-rose-600/20 text-rose-300 border-rose-500/50";
    default:
      return "bg-slate-500/15 text-slate-300 border-slate-600/40";
  }
}

export function getExplorerTxUrl(explorerBase?: string, txHash?: string | null): string {
  const base = (explorerBase || "https://sepolia.etherscan.io").replace(/\/+$/, "");
  return `${base}/tx/${txHash ?? ""}`;
}

export function getExplorerAddressUrl(explorerBase?: string, address?: string | null): string {
  const base = (explorerBase || "https://sepolia.etherscan.io").replace(/\/+$/, "");
  return `${base}/address/${address ?? ""}`;
}
