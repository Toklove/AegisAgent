"use client";

import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import type { TableColumnsType } from "antd";
import {
  ExternalLink,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { useI18n } from "@/lib/i18n";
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
  getSeverityAntdColor,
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

type SeverityFilter = "ALL" | "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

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
  const { t, locale, format } = useI18n();
  const [label, setLabel] = useState("");
  const [address, setAddress] = useState("");
  const [kind, setKind] = useState<WatchlistKind>("vault");
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedAddr = address.trim();
    const trimmedLabel = label.trim();

    if (!trimmedLabel) {
      setFormError(t.monitor.errLabelRequired);
      return;
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(trimmedAddr)) {
      setFormError(t.monitor.errAddressInvalid);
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
      setFormError(err instanceof Error ? err.message : t.monitor.errAddFailed);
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

  const columns: TableColumnsType<OnChainEvent> = [
    {
      title: t.monitor.colSeverity,
      dataIndex: "severity",
      key: "severity",
      width: 96,
      render: (severity: OnChainEvent["severity"]) => (
        <Tag
          color={getSeverityAntdColor(severity)}
          className="!m-0 !font-mono !text-[11px] !font-semibold"
        >
          {severity}
        </Tag>
      ),
    },
    {
      title: t.monitor.colEventSummary,
      key: "summary",
      width: 240,
      ellipsis: true,
      render: (_, evt) => (
        <div className="min-w-0">
          <div className="font-mono text-xs font-semibold text-slate-100">
            {evt.event_type}
          </div>
          <div className="truncate text-[11px] text-slate-400">{evt.summary}</div>
        </div>
      ),
    },
    {
      title: t.monitor.colAddresses,
      key: "addresses",
      width: 155,
      render: (_, evt) => (
        <div className="font-mono text-[11px] text-slate-400">
          <div>
            {t.common.from}: {truncateAddress(evt.from_address)}
          </div>
          <div>
            {t.common.to}: {truncateAddress(evt.to_address)}
          </div>
        </div>
      ),
    },
    {
      title: t.monitor.colValue,
      key: "value",
      width: 105,
      render: (_, evt) => (
        <span className="font-mono text-xs text-slate-200">
          {formatEth(evt.value_eth)} {evt.token_symbol}
        </span>
      ),
    },
    {
      title: t.monitor.colRisk,
      dataIndex: "risk_score",
      key: "risk_score",
      width: 72,
      sorter: (a, b) => a.risk_score - b.risk_score,
      render: (score: number) => (
        <span className={cn("font-mono text-sm font-bold", getRiskColor(score))}>
          {score}
        </span>
      ),
    },
    {
      title: t.monitor.colStatus,
      key: "status",
      width: 132,
      render: (_, evt) => (
        <div>
          <Tag className="!m-0 !font-mono !text-[10px]">{evt.status}</Tag>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {formatRelativeTime(evt.created_at, locale)}
          </div>
        </div>
      ),
    },
    {
      title: t.monitor.colAction,
      key: "action",
      align: "right",
      width: 108,
      render: (_, evt) => (
        <Button
          size="small"
          type="primary"
          ghost
          loading={analyzingId === evt.id}
          icon={<Sparkles className="h-3 w-3" />}
          onClick={(e) => {
            e.stopPropagation();
            void handleAnalyze(evt);
          }}
        >
          {analyzingId === evt.id
            ? t.monitor.running
            : t.monitor.analyzeWithAgent}
        </Button>
      ),
    },
  ];

  const kindOptions: Array<{ value: WatchlistKind; label: string }> = [
    { value: "vault", label: t.monitor.kinds.vault },
    { value: "wallet", label: t.monitor.kinds.wallet },
    { value: "token", label: t.monitor.kinds.token },
    { value: "protocol", label: t.monitor.kinds.protocol },
  ];

  const severityOptions: Array<{ value: SeverityFilter; label: string }> = [
    { value: "ALL", label: t.common.all },
    { value: "CRITICAL", label: "CRITICAL" },
    { value: "HIGH", label: "HIGH" },
    { value: "MEDIUM", label: "MEDIUM" },
    { value: "LOW", label: "LOW" },
  ];

  return (
    <div className="space-y-6">
      {/* Watchlist Management */}
      <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Radio className="h-4 w-4 text-cyan-400" />
              {t.monitor.watchlistTitle}
            </h2>
            <p className="text-xs text-slate-400">{t.monitor.watchlistSubtitle}</p>
          </div>
          <Tag color="cyan" className="!m-0 !font-mono">
            {format(t.monitor.activeCount, { n: watchlist.length })}
          </Tag>
        </div>

        {/* Add Target Form — 100% Ant Design Controls */}
        <form
          onSubmit={handleAdd}
          className="mb-4 grid grid-cols-1 gap-2.5 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 lg:grid-cols-12"
        >
          <div className="lg:col-span-3">
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t.monitor.labelPlaceholder}
              allowClear
            />
          </div>
          <div className="lg:col-span-5">
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={t.monitor.addressPlaceholder}
              className="!font-mono"
              allowClear
            />
          </div>
          <div className="lg:col-span-2">
            <Select<WatchlistKind>
              value={kind}
              onChange={(val) => setKind(val)}
              options={kindOptions}
              placeholder={t.monitor.kindPlaceholder}
              popupMatchSelectWidth={false}
              className="w-full"
            />
          </div>
          <div className="lg:col-span-2">
            <Button
              type="primary"
              htmlType="submit"
              block
              loading={adding}
              icon={<Plus className="h-3.5 w-3.5" />}
            >
              {adding ? t.monitor.adding : t.monitor.addTarget}
            </Button>
          </div>
          {formError && (
            <div className="lg:col-span-12">
              <Alert type="error" showIcon title={formError} />
            </div>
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
                  <Tag color="cyan" className="!m-0 !font-mono !text-[10px] uppercase">
                    {item.kind}
                  </Tag>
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
                  {format(t.monitor.chainAdded, {
                    chainId: item.chain_id,
                    time: formatRelativeTime(item.created_at, locale),
                  })}
                </div>
              </div>

              <Popconfirm
                title={t.monitor.removeConfirmTitle}
                onConfirm={() => handleDelete(item.id)}
                okText={t.common.confirm}
                cancelText={t.common.cancel}
              >
                <Button
                  type="text"
                  danger
                  size="small"
                  loading={deletingId === item.id}
                  icon={<Trash2 className="h-4 w-4" />}
                />
              </Popconfirm>
            </div>
          ))}

          {watchlist.length === 0 && (
            <div className="col-span-full">
              <Empty description={t.monitor.noWatchlist} />
            </div>
          )}
        </div>
      </Card>

      {/* Filterable On-Chain Event Stream AntD Table */}
      <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {t.monitor.streamTitle}
            </h2>
            <p className="text-xs text-slate-400">{t.monitor.streamSubtitle}</p>
          </div>

          <Space wrap size={8}>
            <Segmented<SeverityFilter>
              size="small"
              value={severityFilter}
              onChange={(val) => setSeverityFilter(val)}
              options={severityOptions}
            />

            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.monitor.searchPlaceholder}
              prefix={<Search className="h-3.5 w-3.5 text-slate-500" />}
              allowClear
              className="!w-52"
            />

            <Button
              loading={loading}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => onRefresh()}
            >
              {t.common.refresh}
            </Button>
          </Space>
        </div>

        <Table<OnChainEvent>
          rowKey="id"
          columns={columns}
          dataSource={filteredEvents}
          size="small"
          scroll={{ x: 860 }}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          locale={{
            emptyText: <Empty description={t.monitor.noMatchingEvents} />,
          }}
          expandable={{
            expandRowByClick: true,
            expandedRowRender: (evt) => (
              <div className="space-y-2 p-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <Space wrap size={12} className="font-mono text-[11px] text-slate-400">
                    <span>
                      {t.monitor.eventId}: {evt.id}
                    </span>
                    <span>
                      {t.common.block}: #{evt.block_number}
                    </span>
                    <span>
                      {t.common.source}: {evt.source}
                    </span>
                  </Space>
                  <a
                    href={getExplorerTxUrl(explorerUrl, evt.tx_hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-cyan-300 hover:underline"
                  >
                    {t.monitor.txLabel}: {truncateAddress(evt.tx_hash, 10, 8)}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <pre className="max-h-60 overflow-auto rounded-xl border border-[#1b2538] bg-[#04070e] p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                  {JSON.stringify(evt.raw_data ?? {}, null, 2)}
                </pre>
              </div>
            ),
          }}
        />
      </Card>
    </div>
  );
}
