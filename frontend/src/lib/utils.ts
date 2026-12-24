import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { EventSeverity } from "./types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function truncateAddress(address?: string | null, start = 6, end = 4): string {
  if (!address) return "—";
  if (address.length <= start + end + 2) return address;
  return `${address.slice(0, start)}…${address.slice(-end)}`;
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "just now";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 5) return "just now";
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
  if (Math.abs(value) < 0.0001) return "<0.0001";
  return Number(value).toFixed(decimals).replace(/\.?0+$/, "");
}

export function getSeverityStyles(severity: EventSeverity | string): {
  badge: string;
  dot: string;
  bar: string;
  text: string;
} {
  switch (severity) {
    case "CRITICAL":
      return {
        badge: "bg-rose-500/15 text-rose-300 border-rose-500/35",
        dot: "bg-rose-400",
        bar: "bg-rose-500",
        text: "text-rose-400",
      };
    case "HIGH":
      return {
        badge: "bg-amber-500/15 text-amber-300 border-amber-500/35",
        dot: "bg-amber-400",
        bar: "bg-amber-500",
        text: "text-amber-400",
      };
    case "MEDIUM":
      return {
        badge: "bg-yellow-500/15 text-yellow-200 border-yellow-500/30",
        dot: "bg-yellow-400",
        bar: "bg-yellow-400",
        text: "text-yellow-300",
      };
    case "LOW":
      return {
        badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/35",
        dot: "bg-cyan-400",
        bar: "bg-cyan-400",
        text: "text-cyan-300",
      };
    default:
      return {
        badge: "bg-slate-500/15 text-slate-300 border-slate-500/30",
        dot: "bg-slate-400",
        bar: "bg-slate-400",
        text: "text-slate-300",
      };
  }
}

export function getRiskColor(score: number): string {
  if (score >= 80) return "text-rose-400";
  if (score >= 60) return "text-amber-400";
  if (score >= 35) return "text-cyan-300";
  return "text-emerald-400";
}

export function getRiskBarColor(score: number): string {
  if (score >= 80) return "bg-gradient-to-r from-rose-600 to-rose-400";
  if (score >= 60) return "bg-gradient-to-r from-amber-600 to-amber-400";
  if (score >= 35) return "bg-gradient-to-r from-cyan-600 to-cyan-400";
  return "bg-gradient-to-r from-emerald-600 to-emerald-400";
}

export function getRunStatusStyles(status: string): string {
  switch (status) {
    case "COMPLETED":
    case "APPROVED":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
    case "PENDING_APPROVAL":
      return "bg-amber-500/15 text-amber-300 border-amber-500/40";
    case "REJECTED":
      return "bg-slate-500/15 text-slate-300 border-slate-500/35";
    case "FAILED":
      return "bg-rose-500/15 text-rose-300 border-rose-500/35";
    default:
      return "bg-cyan-500/15 text-cyan-300 border-cyan-500/35";
  }
}

export function getExplorerTxUrl(baseUrl: string | undefined, txHash: string): string {
  const cleanBase = (baseUrl || "https://sepolia.etherscan.io").replace(/\/+$/, "");
  return `${cleanBase}/tx/${txHash}`;
}

export function getExplorerAddressUrl(baseUrl: string | undefined, address: string): string {
  const cleanBase = (baseUrl || "https://sepolia.etherscan.io").replace(/\/+$/, "");
  return `${cleanBase}/address/${address}`;
}
