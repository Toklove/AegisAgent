"use client";

import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Fragment, useState, type FormEvent } from "react";
import type {
  CreateWatchlistPayload,
  OnChainEvent,
  WatchlistItem,
  WatchlistKind,
} from "@/lib/types";
import {
  cn,
  formatEth,
  formatRelativeTime,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  getRiskColor,
  getSeverityStyles,
  truncateAddress,
} from "@/lib/utils";

interface MonitorPanelProps {
  watchlist: WatchlistItem[];
  events: OnChainEvent[];
  explorerUrl?: string;
  defaultChainId?: number;
  loading?: boolean;
  onRefresh: () => Promise<void>;
  onAddWatchlist: (payload: CreateWatchlistPayload) => Promise<void>;
  onDeleteWatchlist: (id: string) => Promise<void>;
  onAnalyzeEvent: (event: OnChainEvent) => Promise<void>;
}

const SEVERITY_FILTERS = ["ALL", "CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
const WATCHLIST_KINDS: WatchlistKind[] = ["vault", "wallet", "token", "protocol"];

export function MonitorPanel({
  watchlist,
  events,
  explorerUrl,
  defaultChainId = 11155111,
  loading = false,
  onRefresh,
  onAddWatchlist,
  onDeleteWatchlist,
  onAnalyzeEvent,
}: MonitorPanelProps) {
  const [label, setLabel] = useState("");
  const [address, setAddress] = useState("");
  const [kind, setKind] = useState<WatchlistKind>("vault");
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [severityFilter, setSeverityFilter] =
    useState<(typeof SEVERITY_FILTERS)[number]>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedAddr = address.trim();
    const trimmedLabel = label.trim();

    if (!trimmedLabel) {
      setFormError("Please enter a target label.");
      return;
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(trimmedAddr)) {
      setFormError("Address must be a valid 42-character EVM hex address (0x…).");
      return;
    }

    setAdding(true);
    try {
      await onAddWatchlist({
        label: trimmedLabel,
        address: trimmedAddr,
        kind,
        chain_id: defaultChainId,
      });
      setLabel("");
      setAddress("");
      setKind("vault");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to add watchlist target.");
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteWatchlist(id);
    } finally {
      setDeletingId(null);
    }
  };

  const handleAnalyze = async (evt: OnChainEvent) => {
    setAnalyzingId(evt.id);
    try {
      await onAnalyzeEvent(evt);
    } finally {
      setAnalyzingId(null);
    }
  };

  const filteredEvents = events.filter((evt) => {
    if (severityFilter !== "ALL" && evt.severity !== severityFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        evt.summary.toLowerCase().includes(q) ||
        evt.event_type.toLowerCase().includes(q) ||
        evt.tx_hash.toLowerCase().includes(q) ||
        evt.from_address.toLowerCase().includes(q) ||
        evt.to_address.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Watchlist Management */}
      <section className="aegis-card rounded-2xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Radio className="h-4 w-4 text-cyan-400" />
              Monitored On-Chain Watchlist
            </h2>
            <p className="text-xs text-slate-400">
              Vaults, wallets, ERC-20 tokens, and DeFi protocols under continuous sentinel surveillance
            </p>
          </div>
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-xs text-cyan-300">
            {watchlist.length} active
          </span>
        </div>

        {/* Add Target Form */}
        <form
          onSubmit={handleAdd}
          className="mb-4 grid grid-cols-1 gap-2.5 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 lg:grid-cols-12"
        >
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Target label (e.g., Treasury Vault v2)"
            className="rounded-lg border border-[#1b2538] bg-[#0b111e] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none lg:col-span-3"
          />
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="0x… EVM contract or wallet address"
            className="rounded-lg border border-[#1b2538] bg-[#0b111e] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none lg:col-span-5"
          />
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as WatchlistKind)}
            className="rounded-lg border border-[#1b2538] bg-[#0b111e] px-3 py-2 text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none lg:col-span-2"
          >
            {WATCHLIST_KINDS.map((k) => (
              <option key={k} value={k}>
                {k.toUpperCase()}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={adding}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50 lg:col-span-2"
          >
            <Plus className="h-3.5 w-3.5" />
            {adding ? "Adding…" : "Add Target"}
          </button>
          {formError && (
            <p className="text-xs text-rose-400 lg:col-span-12">{formError}</p>
          )}
        </form>

        {/* Watchlist Cards */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {watchlist.map((item) => (
            <div
              key={item.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-[#1b2538] bg-[#090f1d] p-3.5 transition hover:border-cyan-500/35"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-white">
                    {item.label}
                  </span>
                  <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-cyan-300">
                    {item.kind}
                  </span>
                </div>
                <a
                  href={getExplorerAddressUrl(explorerUrl, item.address)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-slate-400 hover:text-cyan-300"
                >
                  {truncateAddress(item.address, 8, 6)}
                  <ExternalLink className="h-3 w-3" />
                </a>
                <div className="text-[11px] text-slate-500">
                  Chain {item.chain_id} · Added {formatRelativeTime(item.created_at)}
                </div>
              </div>

              <button
                type="button"
                disabled={deletingId === item.id}
                onClick={() => handleDelete(item.id)}
                title="Remove target from watchlist"
                className="rounded-lg border border-transparent p-1.5 text-slate-500 transition hover:border-rose-500/35 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}

          {watchlist.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-[#1b2538] bg-[#070b15] p-6 text-center text-xs text-slate-500">
              No addresses in watchlist yet. Add a vault or wallet address above.
            </div>
          )}
        </div>
      </section>

      {/* Filterable On-Chain Event Stream Table */}
      <section className="aegis-card rounded-2xl p-5">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">
              On-Chain Event Stream
            </h2>
            <p className="text-xs text-slate-400">
              Click any row to inspect decoded ABI & raw payload JSON or dispatch to LangGraph
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Severity Filter Pills */}
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#1b2538] bg-[#070b15] p-1">
              {SEVERITY_FILTERS.map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition",
                    severityFilter === sev
                      ? "bg-cyan-500/20 text-cyan-200"
                      : "text-slate-400 hover:text-slate-200"
                  )}
                >
                  {sev}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter hash / addr / type…"
                className="w-48 rounded-xl border border-[#1b2538] bg-[#070b15] py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/50 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => onRefresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1b2538] bg-[#0b111e] px-3 py-1.5 text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              Refresh
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#1b2538]">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1b2538] bg-[#070b15] font-mono text-[11px] uppercase tracking-wider text-slate-400">
                <th className="w-8 px-3 py-3" />
                <th className="px-3 py-3">Severity</th>
                <th className="px-3 py-3">Event & Summary</th>
                <th className="px-3 py-3">Addresses</th>
                <th className="px-3 py-3">Value</th>
                <th className="px-3 py-3">Risk</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b2538] bg-[#0a101d]">
              {filteredEvents.map((evt) => {
                const sev = getSeverityStyles(evt.severity);
                const isExpanded = expandedEventId === evt.id;

                return (
                  <Fragment key={evt.id}>
                    <tr
                      onClick={() =>
                        setExpandedEventId((prev) =>
                          prev === evt.id ? null : evt.id
                        )
                      }
                      className="cursor-pointer transition hover:bg-[#10182b]"
                    >
                      <td className="px-3 py-3 text-slate-500">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 text-cyan-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                            sev.badge
                          )}
                        >
                          <span className={cn("h-1.5 w-1.5 rounded-full", sev.dot)} />
                          {evt.severity}
                        </span>
                      </td>
                      <td className="max-w-xs px-3 py-3">
                        <div className="font-mono font-semibold text-slate-100">
                          {evt.event_type}
                        </div>
                        <div className="truncate text-[11px] text-slate-400">
                          {evt.summary}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-slate-400">
                        <div>From: {truncateAddress(evt.from_address)}</div>
                        <div>To: {truncateAddress(evt.to_address)}</div>
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-200">
                        {formatEth(evt.value_eth)} {evt.token_symbol}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "font-mono text-sm font-bold",
                            getRiskColor(evt.risk_score)
                          )}
                        >
                          {evt.risk_score}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="rounded border border-[#1b2538] bg-[#070b15] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                          {evt.status}
                        </span>
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          {formatRelativeTime(evt.created_at)}
                        </div>
                      </td>
                      <td
                        className="px-3 py-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={analyzingId === evt.id}
                          onClick={() => handleAnalyze(evt)}
                          className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/12 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
                        >
                          <Sparkles className="h-3 w-3" />
                          {analyzingId === evt.id
                            ? "Running…"
                            : "Analyze with AegisAgent"}
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-[#060a14]">
                        <td colSpan={8} className="p-4">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400">
                              <span>Event ID: {evt.id}</span>
                              <span>Block: #{evt.block_number}</span>
                              <span>Source: {evt.source}</span>
                            </div>
                            <a
                              href={getExplorerTxUrl(explorerUrl, evt.tx_hash)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-cyan-300 hover:underline"
                            >
                              Tx: {truncateAddress(evt.tx_hash, 10, 8)}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                          <pre className="max-h-60 overflow-auto rounded-xl border border-[#1b2538] bg-[#04070e] p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                            {JSON.stringify(evt.raw_data ?? {}, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}

              {filteredEvents.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-10 text-center text-xs text-slate-500"
                  >
                    No events match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
