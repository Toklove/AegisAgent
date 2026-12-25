"use client";

import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Segmented,
  Select,
  Space,
  Tag,
} from "antd";
import {
  AlertTriangle,
  Blocks,
  CheckCircle2,
  Coins,
  ExternalLink,
  FlaskConical,
  Fuel,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Server,
  Shield,
  Unlock,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import {
  formatEther,
  formatUnits,
  isAddress,
  parseEther,
  parseUnits,
} from "viem";
import {
  useAccount,
  useReadContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import {
  AEGIS_GUARDIAN_VAULT_ABI,
  DEFAULT_TOKEN_ADDRESS,
  DEFAULT_VAULT_ADDRESS,
  MAX_UINT256,
  MOCK_RISK_TOKEN_ABI,
} from "@/lib/abis";
import { useI18n } from "@/lib/i18n";
import type {
  ExecutionResult,
  SimulationResult,
  TestnetAction,
  TestnetActionPayload,
  TestnetStatus,
} from "@/lib/types";
import {
  cn,
  formatEth,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  truncateAddress,
} from "@/lib/utils";
import { WalletConnectButton } from "./WalletConnectButton";

interface TestnetLabProps {
  status: TestnetStatus | null;
  loading?: boolean;
  onRefreshStatus: () => Promise<void>;
  onSimulate: (payload: TestnetActionPayload) => Promise<SimulationResult>;
  onExecute: (payload: TestnetActionPayload) => Promise<ExecutionResult>;
}

const ACTION_SPECS: Array<{
  id: TestnetAction;
  needsAmount?: boolean;
  needsTarget?: boolean;
  needsReason?: boolean;
}> = [
  { id: "PAUSE_VAULT", needsReason: true },
  { id: "UNPAUSE_VAULT", needsReason: true },
  { id: "DEPOSIT", needsAmount: true },
  { id: "WITHDRAW", needsAmount: true },
  { id: "REVOKE_APPROVAL", needsTarget: true, needsReason: true },
  { id: "EMERGENCY_RESCUE", needsTarget: true, needsReason: true },
];

export function TestnetLab({
  status,
  loading = false,
  onRefreshStatus,
  onSimulate,
  onExecute,
}: TestnetLabProps) {
  const { t, format } = useI18n();
  const [mode, setMode] = useState<"relayer" | "wallet">("relayer");

  // --- Relayer Mode state ---
  const [selectedAction, setSelectedAction] =
    useState<TestnetAction>("PAUSE_VAULT");
  const [amountEth, setAmountEth] = useState<number>(0.05);
  const [reason, setReason] = useState(
    "Anomalous outflow detected by AegisAgent"
  );
  const [targetAddress, setTargetAddress] = useState(
    status?.guardian_address || "0x742d35Cc6634C0532925a3b844Bc454e4438f44e"
  );
  const [simulating, setSimulating] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [execResult, setExecResult] = useState<ExecutionResult | null>(null);
  const [relayerError, setRelayerError] = useState<string | null>(null);

  // --- Direct Wallet Mode state ---
  const { address: walletAddress, isConnected, chain } = useAccount();
  const vaultAddress = (
    status?.vault_address && isAddress(status.vault_address)
      ? status.vault_address
      : DEFAULT_VAULT_ADDRESS
  ) as `0x${string}`;
  const tokenAddress = (
    status?.token_address && isAddress(status.token_address)
      ? status.token_address
      : DEFAULT_TOKEN_ADDRESS
  ) as `0x${string}`;

  const [walletDepositEth, setWalletDepositEth] = useState<number>(0.01);
  const [walletWithdrawEth, setWalletWithdrawEth] = useState<number>(0.005);
  const [walletPauseReason, setWalletPauseReason] = useState(
    "Manual guardian pause from AegisAgent Testnet Lab"
  );
  const [walletFlagActor, setWalletFlagActor] = useState(
    "0x000000000000000000000000000000000000dEaD"
  );
  const [walletFlagScore, setWalletFlagScore] = useState<number>(92);
  const [walletFaucetTokens, setWalletFaucetTokens] = useState<number>(1000);
  const [walletSpender, setWalletSpender] = useState<string>(vaultAddress);
  const [walletActionError, setWalletActionError] = useState<string | null>(
    null
  );

  const {
    data: walletTxHash,
    writeContract,
    isPending: walletTxPending,
    error: writeError,
  } = useWriteContract();

  const {
    isLoading: walletReceiptLoading,
    isSuccess: walletReceiptSuccess,
  } = useWaitForTransactionReceipt({
    hash: walletTxHash,
  });

  const { data: onchainPaused } = useReadContract({
    address: vaultAddress,
    abi: AEGIS_GUARDIAN_VAULT_ABI,
    functionName: "paused",
    query: { enabled: isConnected },
  });

  const { data: onchainVaultBalance } = useReadContract({
    address: vaultAddress,
    abi: AEGIS_GUARDIAN_VAULT_ABI,
    functionName: "getVaultBalance",
    query: { enabled: isConnected },
  });

  const { data: onchainTokenBalance } = useReadContract({
    address: tokenAddress,
    abi: MOCK_RISK_TOKEN_ABI,
    functionName: "balanceOf",
    args: walletAddress ? [walletAddress] : undefined,
    query: { enabled: Boolean(isConnected && walletAddress) },
  });

  const { data: onchainAllowance } = useReadContract({
    address: tokenAddress,
    abi: MOCK_RISK_TOKEN_ABI,
    functionName: "allowance",
    args:
      walletAddress && isAddress(walletSpender)
        ? [walletAddress, walletSpender as `0x${string}`]
        : undefined,
    query: {
      enabled: Boolean(isConnected && walletAddress && isAddress(walletSpender)),
    },
  });

  const currentActionMeta =
    ACTION_SPECS.find((a) => a.id === selectedAction) ?? ACTION_SPECS[0];

  const buildPayload = (): TestnetActionPayload => ({
    action: selectedAction,
    amount_eth: currentActionMeta.needsAmount ? Number(amountEth) || 0 : undefined,
    reason: currentActionMeta.needsReason ? reason.trim() || undefined : undefined,
    target_address: currentActionMeta.needsTarget
      ? targetAddress.trim() || undefined
      : undefined,
  });

  const handleSimulate = async () => {
    setRelayerError(null);
    setSimulating(true);
    try {
      const result = await onSimulate(buildPayload());
      setSimResult(result);
    } catch (err) {
      setRelayerError(err instanceof Error ? err.message : "Simulation failed.");
    } finally {
      setSimulating(false);
    }
  };

  const handleExecute = async () => {
    setRelayerError(null);
    setExecuting(true);
    try {
      const result = await onExecute(buildPayload());
      setExecResult(result);
    } catch (err) {
      setRelayerError(err instanceof Error ? err.message : "Execution failed.");
    } finally {
      setExecuting(false);
    }
  };

  const runWalletCall = (fn: () => void) => {
    setWalletActionError(null);
    try {
      fn();
    } catch (err) {
      setWalletActionError(
        err instanceof Error ? err.message : "Transaction preparation failed."
      );
    }
  };

  const explorerBase =
    status?.block_explorer_url || "https://sepolia.etherscan.io";

  const actionSelectOptions = ACTION_SPECS.map((spec) => ({
    value: spec.id,
    label: `${t.testnet.actions[spec.id].label} — ${t.testnet.actions[spec.id].desc}`,
  }));

  return (
    <div className="space-y-6">
      {/* Live Testnet Telemetry Strip */}
      <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <FlaskConical className="h-4 w-4 text-cyan-400" />
              {format(t.testnet.telemetryTitle, {
                chain: status?.chain_name || "Ethereum Sepolia",
              })}
            </h2>
            <p className="text-xs text-slate-400">
              {t.testnet.telemetrySubtitle}
            </p>
          </div>

          <Space size={8}>
            <Tag
              color={status?.execution_mode === "ONCHAIN" ? "success" : "cyan"}
              className="!m-0 !font-mono !text-[11px] !font-semibold"
            >
              {t.testnet.modeLabel}:{" "}
              {status?.execution_mode === "ONCHAIN"
                ? t.common.onchain
                : t.common.simulated}
            </Tag>
            <Button
              size="small"
              loading={loading}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => onRefreshStatus()}
            >
              {t.common.sync}
            </Button>
          </Space>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Blocks className="h-3.5 w-3.5 text-cyan-400" />
              {t.testnet.latestBlock}
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-white">
              #{status?.latest_block?.toLocaleString() ?? "—"}
            </div>
            <div className="text-[10px] text-slate-500">
              {t.testnet.rpcLabel}:{" "}
              {status?.rpc_connected ? t.common.connected : t.common.simulator}
            </div>
          </div>

          <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Fuel className="h-3.5 w-3.5 text-amber-400" />
              {t.testnet.gasPrice}
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-white">
              {status ? `${status.gas_price_gwei.toFixed(2)}` : "—"}{" "}
              <span className="text-xs font-normal text-slate-400">Gwei</span>
            </div>
            <div className="text-[10px] text-slate-500">
              {format(t.testnet.chainId, { id: status?.chain_id ?? 11155111 })}
            </div>
          </div>

          <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Coins className="h-3.5 w-3.5 text-emerald-400" />
              {t.testnet.vaultBalance}
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-emerald-300">
              {formatEth(status?.vault_balance_eth)} ETH
            </div>
            <a
              href={getExplorerAddressUrl(explorerBase, vaultAddress)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400 hover:text-cyan-300"
            >
              {truncateAddress(vaultAddress)}
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>

          <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Shield className="h-3.5 w-3.5 text-cyan-400" />
              {t.testnet.vaultStatus}
            </div>
            <div className="mt-1.5">
              {status?.vault_paused ? (
                <Tag
                  color="error"
                  icon={<Lock className="inline h-3 w-3 mr-1" />}
                  className="!m-0 !font-mono !font-semibold"
                >
                  {t.common.paused}
                </Tag>
              ) : (
                <Tag
                  color="success"
                  icon={<Unlock className="inline h-3 w-3 mr-1" />}
                  className="!m-0 !font-mono !font-semibold"
                >
                  {t.common.active}
                </Tag>
              )}
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              {t.testnet.circuitBreakerState}
            </div>
          </div>

          <div className="col-span-2 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 lg:col-span-1">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Server className="h-3.5 w-3.5 text-sky-400" />
              {t.testnet.guardianRelayer}
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-white">
              {formatEth(status?.guardian_balance_eth)} ETH
            </div>
            <div className="font-mono text-[10px] text-slate-500">
              {truncateAddress(status?.guardian_address)}
            </div>
          </div>
        </div>
      </Card>

      {/* Ant Design Mode Switcher */}
      <Segmented<"relayer" | "wallet">
        size="large"
        value={mode}
        onChange={(val) => setMode(val)}
        options={[
          {
            value: "relayer",
            label: (
              <span className="inline-flex items-center gap-2 px-2 text-xs font-semibold">
                <Server className="h-4 w-4" />
                {t.testnet.modeRelayer}
              </span>
            ),
          },
          {
            value: "wallet",
            label: (
              <span className="inline-flex items-center gap-2 px-2 text-xs font-semibold">
                <Wallet className="h-4 w-4" />
                {t.testnet.modeWallet}
              </span>
            ),
          },
        ]}
      />

      {/* MODE 1: Guardian Relayer */}
      {mode === "relayer" && (
        <section className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Action Builder */}
          <Card
            className="aegis-card xl:col-span-6"
            styles={{ body: { padding: 20 } }}
          >
            <h3 className="mb-1 text-sm font-semibold text-white">
              {t.testnet.builderTitle}
            </h3>
            <p className="mb-4 text-xs text-slate-400">{t.testnet.builderDesc}</p>

            {/* Quick Select Dropdown (AntD Select) + Action Grid */}
            <div className="mb-4">
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                {t.testnet.selectActionLabel}
              </label>
              <Select<TestnetAction>
                value={selectedAction}
                onChange={(val) => {
                  setSelectedAction(val);
                  setSimResult(null);
                }}
                options={actionSelectOptions}
                className="w-full"
                size="large"
              />
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ACTION_SPECS.map((act) => {
                const copy = t.testnet.actions[act.id];
                const active = selectedAction === act.id;
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      setSelectedAction(act.id);
                      setSimResult(null);
                    }}
                    className={cn(
                      "rounded-xl border p-2.5 text-left transition",
                      active
                        ? "border-cyan-400/55 bg-cyan-500/15 text-white"
                        : "border-[#1b2538] bg-[#070b15] text-slate-400 hover:border-slate-600 hover:text-slate-200"
                    )}
                  >
                    <div className="font-mono text-[11px] font-semibold">
                      {copy.label}
                    </div>
                    <div className="mt-0.5 text-[10px] opacity-80">
                      {copy.desc}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Dynamic Parameters — 100% Ant Design InputNumber & Input */}
            <div className="space-y-3">
              {currentActionMeta.needsAmount && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    {t.testnet.amountLabel}
                  </label>
                  <InputNumber
                    step={0.01}
                    min={0}
                    value={amountEth}
                    onChange={(v) => setAmountEth(Number(v) || 0)}
                    className="!w-full !font-mono"
                    size="large"
                  />
                </div>
              )}

              {currentActionMeta.needsTarget && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    {t.testnet.targetAddressLabel}
                  </label>
                  <Input
                    value={targetAddress}
                    onChange={(e) => setTargetAddress(e.target.value)}
                    placeholder="0x..."
                    className="!font-mono"
                    allowClear
                  />
                </div>
              )}

              {currentActionMeta.needsReason && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    {t.testnet.reasonLabel}
                  </label>
                  <Input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t.testnet.reasonPlaceholder}
                    allowClear
                  />
                </div>
              )}
            </div>

            {relayerError && (
              <Alert
                type="error"
                showIcon
                title={relayerError}
                className="!mt-3"
              />
            )}

            <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Button
                size="large"
                type="primary"
                ghost
                loading={simulating}
                disabled={executing}
                icon={<FlaskConical className="h-4 w-4" />}
                onClick={handleSimulate}
              >
                {t.testnet.dryRunBtn}
              </Button>

              <Button
                size="large"
                type="primary"
                loading={executing}
                disabled={simulating}
                icon={<Play className="h-4 w-4" />}
                onClick={handleExecute}
              >
                {t.testnet.executeBtn}
              </Button>
            </div>
          </Card>

          {/* Simulation & Receipt Output Panel */}
          <div className="space-y-4 xl:col-span-6">
            <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
              <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-white">
                <span>{t.testnet.simPreviewTitle}</span>
                {simResult && (
                  <Tag
                    color={simResult.ok ? "success" : "error"}
                    className="!m-0 !font-mono !text-[10px]"
                  >
                    {simResult.ok ? t.testnet.simOk : t.testnet.simWarn}
                  </Tag>
                )}
              </h3>

              {simResult ? (
                <div className="space-y-3 text-xs">
                  <p className="text-slate-300">{simResult.summary}</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <div className="text-[11px] text-slate-500">
                        {t.testnet.estimatedGas}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-white">
                        {format(t.testnet.gasUnits, {
                          n: simResult.estimated_gas.toLocaleString(),
                        })}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <div className="text-[11px] text-slate-500">
                        {t.testnet.estGasCost}
                      </div>
                      <div className="mt-1 font-mono text-sm font-semibold text-cyan-300">
                        {simResult.gas_cost_eth.toFixed(6)} ETH
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 text-[11px] text-slate-500">
                      {t.testnet.encodedCalldata}
                    </div>
                    <div className="break-all rounded-xl border border-[#1b2538] bg-[#050811] p-2.5 font-mono text-[11px] text-slate-300">
                      {simResult.calldata}
                    </div>
                  </div>

                  {simResult.warnings.length > 0 && (
                    <Alert
                      type="warning"
                      showIcon
                      title={t.testnet.simWarnings}
                      description={
                        <ul className="list-disc space-y-1 pl-4 text-xs">
                          {simResult.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      }
                    />
                  )}
                </div>
              ) : (
                <Empty description={t.testnet.simEmpty} />
              )}
            </Card>

            <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
              <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-white">
                <span>{t.testnet.receiptTitle}</span>
                {execResult && (
                  <Tag color="success" className="!m-0 !font-mono !text-[10px]">
                    {execResult.mode}
                  </Tag>
                )}
              </h3>

              {execResult ? (
                <div className="space-y-3 text-xs">
                  <div className="flex items-start gap-2 text-emerald-300">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{execResult.summary}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 font-mono text-[11px]">
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-2.5">
                      <span className="text-slate-500">{t.common.block}:</span>{" "}
                      <span className="text-slate-100">
                        #{execResult.block_number}
                      </span>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-2.5">
                      <span className="text-slate-500">
                        {t.testnet.gasUsed}:
                      </span>{" "}
                      <span className="text-slate-100">
                        {execResult.gas_used.toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-2.5">
                      <span className="text-slate-500">
                        {t.testnet.vaultPaused}:
                      </span>{" "}
                      <span
                        className={
                          execResult.vault_paused
                            ? "text-rose-300"
                            : "text-emerald-300"
                        }
                      >
                        {String(execResult.vault_paused)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-2.5">
                      <span className="text-slate-500">
                        {t.testnet.vaultBalShort}:
                      </span>{" "}
                      <span className="text-slate-100">
                        {formatEth(execResult.vault_balance_eth)} ETH
                      </span>
                    </div>
                  </div>

                  <Button
                    block
                    type="primary"
                    ghost
                    href={
                      execResult.explorer_url ||
                      getExplorerTxUrl(explorerBase, execResult.tx_hash)
                    }
                    target="_blank"
                    rel="noreferrer"
                    icon={<ExternalLink className="h-3.5 w-3.5" />}
                    iconPlacement="end"
                    className="!font-mono"
                  >
                    {format(t.testnet.viewOnExplorer, {
                      hash: truncateAddress(execResult.tx_hash, 12, 8),
                    })}
                  </Button>
                </div>
              ) : (
                <Empty description={t.testnet.receiptEmpty} />
              )}
            </Card>
          </div>
        </section>
      )}

      {/* MODE 2: Direct Browser Wallet (wagmi + viem) */}
      {mode === "wallet" && (
        <section className="space-y-4">
          {!isConnected ? (
            <Card className="aegis-card" styles={{ body: { padding: 40 } }}>
              <div className="flex flex-col items-center justify-center gap-4 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/35 bg-cyan-500/10">
                  <Wallet className="h-6 w-6 text-cyan-300" />
                </div>
                <div className="max-w-md space-y-1">
                  <h3 className="text-base font-semibold text-white">
                    {t.testnet.connectWalletTitle}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {t.testnet.connectWalletDesc}
                  </p>
                </div>
                <WalletConnectButton />
              </div>
            </Card>
          ) : (
            <>
              <Card className="aegis-card" styles={{ body: { padding: 16 } }}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.testnet.connectedNetwork}
                    </div>
                    <div className="mt-1 font-mono text-xs font-semibold text-cyan-300">
                      {chain?.name || t.common.unknown}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.testnet.vaultPausedLive}
                    </div>
                    <div className="mt-1 font-mono text-xs font-semibold text-white">
                      {onchainPaused === undefined
                        ? "—"
                        : onchainPaused
                        ? t.common.paused
                        : t.common.active}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.testnet.vaultBalanceLive}
                    </div>
                    <div className="mt-1 font-mono text-xs font-semibold text-emerald-300">
                      {onchainVaultBalance !== undefined
                        ? `${Number(formatEther(onchainVaultBalance)).toFixed(4)} ETH`
                        : "—"}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                    <div className="text-[11px] text-slate-500">
                      {t.testnet.tokenBalanceLive}
                    </div>
                    <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
                      {onchainTokenBalance !== undefined
                        ? `${Number(formatUnits(onchainTokenBalance, 18)).toLocaleString()} AGST`
                        : "—"}
                    </div>
                  </div>
                </div>
              </Card>

              {(walletTxHash || walletActionError || writeError) && (
                <Alert
                  type={walletActionError || writeError ? "error" : "success"}
                  showIcon
                  icon={
                    walletActionError || writeError ? (
                      <AlertTriangle className="h-4 w-4" />
                    ) : walletReceiptLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )
                  }
                  title={
                    walletActionError || writeError ? (
                      <span>
                        {walletActionError ||
                          (writeError as Error)?.message?.slice(0, 260)}
                      </span>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {walletReceiptSuccess
                            ? t.testnet.txConfirmed
                            : t.testnet.txSubmitted}
                        </span>
                        {walletTxHash && (
                          <a
                            href={getExplorerTxUrl(explorerBase, walletTxHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono underline"
                          >
                            {truncateAddress(walletTxHash, 10, 8)}
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    )
                  }
                />
              )}

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                {/* AegisGuardianVault Direct Calls */}
                <Card
                  className="aegis-card"
                  styles={{ body: { padding: 20 } }}
                >
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {t.testnet.vaultDirectTitle}
                      </h3>
                      <p className="font-mono text-[11px] text-slate-400">
                        {t.testnet.contractLabel}: {vaultAddress}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                        <label className="text-[11px] text-slate-400">
                          {t.testnet.depositLabel}
                        </label>
                        <div className="mt-1.5 flex gap-2">
                          <InputNumber
                            step={0.005}
                            min={0}
                            value={walletDepositEth}
                            onChange={(v) => setWalletDepositEth(Number(v) || 0)}
                            className="!flex-1 !font-mono"
                          />
                          <Button
                            type="primary"
                            loading={walletTxPending}
                            onClick={() =>
                              runWalletCall(() =>
                                writeContract({
                                  address: vaultAddress,
                                  abi: AEGIS_GUARDIAN_VAULT_ABI,
                                  functionName: "deposit",
                                  value: parseEther(
                                    String(walletDepositEth || 0.01)
                                  ),
                                })
                              )
                            }
                          >
                            {t.testnet.depositBtn}
                          </Button>
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                        <label className="text-[11px] text-slate-400">
                          {t.testnet.withdrawLabel}
                        </label>
                        <div className="mt-1.5 flex gap-2">
                          <InputNumber
                            step={0.005}
                            min={0}
                            value={walletWithdrawEth}
                            onChange={(v) =>
                              setWalletWithdrawEth(Number(v) || 0)
                            }
                            className="!flex-1 !font-mono"
                          />
                          <Button
                            type="primary"
                            ghost
                            loading={walletTxPending}
                            onClick={() =>
                              runWalletCall(() =>
                                writeContract({
                                  address: vaultAddress,
                                  abi: AEGIS_GUARDIAN_VAULT_ABI,
                                  functionName: "withdraw",
                                  args: [
                                    parseEther(
                                      String(walletWithdrawEth || 0.005)
                                    ),
                                  ],
                                })
                              )
                            }
                          >
                            {t.testnet.withdrawBtn}
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <label className="text-[11px] text-slate-400">
                        {t.testnet.pauseReasonLabel}
                      </label>
                      <Input
                        value={walletPauseReason}
                        onChange={(e) => setWalletPauseReason(e.target.value)}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <Button
                          danger
                          loading={walletTxPending}
                          onClick={() =>
                            runWalletCall(() =>
                              writeContract({
                                address: vaultAddress,
                                abi: AEGIS_GUARDIAN_VAULT_ABI,
                                functionName: "pauseByGuardian",
                                args: [
                                  walletPauseReason ||
                                    "Guardian emergency pause",
                                ],
                              })
                            )
                          }
                        >
                          {t.testnet.pauseBtn}
                        </Button>
                        <Button
                          type="primary"
                          ghost
                          loading={walletTxPending}
                          onClick={() =>
                            runWalletCall(() =>
                              writeContract({
                                address: vaultAddress,
                                abi: AEGIS_GUARDIAN_VAULT_ABI,
                                functionName: "unpause",
                              })
                            )
                          }
                        >
                          {t.testnet.unpauseBtn}
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <label className="text-[11px] text-slate-400">
                        {t.testnet.flagTitle}
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <Input
                          value={walletFlagActor}
                          onChange={(e) => setWalletFlagActor(e.target.value)}
                          placeholder={t.testnet.flagActorPlaceholder}
                          className="col-span-2 !font-mono"
                        />
                        <InputNumber
                          min={0}
                          max={100}
                          value={walletFlagScore}
                          onChange={(v) => setWalletFlagScore(Number(v) || 0)}
                          placeholder={t.testnet.flagScorePlaceholder}
                          className="!w-full !font-mono"
                        />
                      </div>
                      <Button
                        block
                        loading={walletTxPending}
                        onClick={() =>
                          runWalletCall(() => {
                            if (!isAddress(walletFlagActor)) {
                              throw new Error(
                                "Actor must be a valid 0x address."
                              );
                            }
                            writeContract({
                              address: vaultAddress,
                              abi: AEGIS_GUARDIAN_VAULT_ABI,
                              functionName: "flagSuspiciousActivity",
                              args: [
                                walletFlagActor as `0x${string}`,
                                "WHALE_DRAIN_RISK",
                                BigInt(
                                  Math.max(
                                    0,
                                    Math.min(100, Number(walletFlagScore) || 85)
                                  )
                                ),
                              ],
                            });
                          })
                        }
                      >
                        {t.testnet.flagBtn}
                      </Button>
                    </div>
                  </div>
                </Card>

                {/* MockRiskToken Direct Calls */}
                <Card
                  className="aegis-card"
                  styles={{ body: { padding: 20 } }}
                >
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {t.testnet.tokenDirectTitle}
                      </h3>
                      <p className="font-mono text-[11px] text-slate-400">
                        {t.testnet.contractLabel}: {tokenAddress}
                      </p>
                    </div>

                    <div className="space-y-2 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
                      <label className="text-[11px] text-slate-400">
                        {t.testnet.faucetLabel}
                      </label>
                      <div className="flex gap-2">
                        <InputNumber
                          min={1}
                          step={100}
                          value={walletFaucetTokens}
                          onChange={(v) =>
                            setWalletFaucetTokens(Number(v) || 1000)
                          }
                          className="!flex-1 !font-mono"
                        />
                        <Button
                          type="primary"
                          ghost
                          loading={walletTxPending}
                          onClick={() =>
                            runWalletCall(() =>
                              writeContract({
                                address: tokenAddress,
                                abi: MOCK_RISK_TOKEN_ABI,
                                functionName: "faucet",
                                args: [
                                  parseUnits(
                                    String(walletFaucetTokens || 1000),
                                    18
                                  ),
                                ],
                              })
                            )
                          }
                        >
                          {t.testnet.faucetBtn}
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-3 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">
                          {t.testnet.spenderLabel}
                        </label>
                        <Input
                          value={walletSpender}
                          onChange={(e) => setWalletSpender(e.target.value)}
                          className="!font-mono"
                        />
                      </div>

                      <div className="flex items-center justify-between rounded-lg border border-[#1b2538] bg-[#050811] px-3 py-2 font-mono text-[11px]">
                        <span className="text-slate-400">
                          {t.testnet.allowanceLabel}:
                        </span>
                        <span
                          className={
                            onchainAllowance && onchainAllowance > 10n ** 30n
                              ? "font-bold text-rose-400"
                              : "text-emerald-300"
                          }
                        >
                          {onchainAllowance === undefined
                            ? "—"
                            : onchainAllowance > 10n ** 30n
                            ? t.testnet.unlimited
                            : `${formatUnits(onchainAllowance, 18)} AGST`}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Button
                          danger
                          loading={walletTxPending}
                          onClick={() =>
                            runWalletCall(() => {
                              if (!isAddress(walletSpender)) {
                                throw new Error(
                                  "Spender must be a valid 0x address."
                                );
                              }
                              writeContract({
                                address: tokenAddress,
                                abi: MOCK_RISK_TOKEN_ABI,
                                functionName: "approve",
                                args: [
                                  walletSpender as `0x${string}`,
                                  MAX_UINT256,
                                ],
                              });
                            })
                          }
                        >
                          {t.testnet.approveUnlimitedBtn}
                        </Button>

                        <Button
                          type="primary"
                          ghost
                          loading={walletTxPending}
                          onClick={() =>
                            runWalletCall(() => {
                              if (!isAddress(walletSpender)) {
                                throw new Error(
                                  "Spender must be a valid 0x address."
                                );
                              }
                              writeContract({
                                address: tokenAddress,
                                abi: MOCK_RISK_TOKEN_ABI,
                                functionName: "revokeApproval",
                                args: [walletSpender as `0x${string}`],
                              });
                            })
                          }
                        >
                          {t.testnet.revokeAllowanceBtn}
                        </Button>
                      </div>
                    </div>
                  </div>
                </Card>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
