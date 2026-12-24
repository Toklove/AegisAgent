"use client";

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
import { formatEther, formatUnits, isAddress, parseEther, parseUnits } from "viem";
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

const RELAYER_ACTIONS: Array<{
  id: TestnetAction;
  label: string;
  desc: string;
  needsAmount?: boolean;
  needsTarget?: boolean;
  needsReason?: boolean;
}> = [
  {
    id: "PAUSE_VAULT",
    label: "Pause Vault",
    desc: "Trigger guardian circuit breaker",
    needsReason: true,
  },
  {
    id: "UNPAUSE_VAULT",
    label: "Unpause Vault",
    desc: "Resume normal vault withdrawals",
    needsReason: true,
  },
  {
    id: "DEPOSIT",
    label: "Deposit ETH",
    desc: "Fund AegisGuardianVault on testnet",
    needsAmount: true,
  },
  {
    id: "WITHDRAW",
    label: "Withdraw ETH",
    desc: "Withdraw ETH from vault",
    needsAmount: true,
  },
  {
    id: "REVOKE_APPROVAL",
    label: "Revoke Approval",
    desc: "Zero-out risky ERC-20 allowance",
    needsTarget: true,
    needsReason: true,
  },
  {
    id: "EMERGENCY_RESCUE",
    label: "Emergency Rescue",
    desc: "Sweep funds to safe recovery address",
    needsTarget: true,
    needsReason: true,
  },
];

export function TestnetLab({
  status,
  loading = false,
  onRefreshStatus,
  onSimulate,
  onExecute,
}: TestnetLabProps) {
  const [mode, setMode] = useState<"relayer" | "wallet">("relayer");

  // --- Relayer Mode state ---
  const [selectedAction, setSelectedAction] = useState<TestnetAction>("PAUSE_VAULT");
  const [amountEth, setAmountEth] = useState("0.05");
  const [reason, setReason] = useState("Anomalous outflow detected by AegisAgent");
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

  const [walletDepositEth, setWalletDepositEth] = useState("0.01");
  const [walletWithdrawEth, setWalletWithdrawEth] = useState("0.005");
  const [walletPauseReason, setWalletPauseReason] = useState(
    "Manual guardian pause from AegisAgent Testnet Lab"
  );
  const [walletFlagActor, setWalletFlagActor] = useState(
    "0x000000000000000000000000000000000000dEaD"
  );
  const [walletFlagScore, setWalletFlagScore] = useState("92");
  const [walletFaucetTokens, setWalletFaucetTokens] = useState("1000");
  const [walletSpender, setWalletSpender] = useState<string>(vaultAddress);
  const [walletActionError, setWalletActionError] = useState<string | null>(null);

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

  // On-chain live reads when wallet is connected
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
    query: { enabled: Boolean(isConnected && walletAddress && isAddress(walletSpender)) },
  });

  const currentActionMeta =
    RELAYER_ACTIONS.find((a) => a.id === selectedAction) ?? RELAYER_ACTIONS[0];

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

  const explorerBase = status?.block_explorer_url || "https://sepolia.etherscan.io";

  return (
    <div className="space-y-6">
      {/* Live Testnet Telemetry Strip */}
      <section className="aegis-card rounded-2xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <FlaskConical className="h-4 w-4 text-cyan-400" />
              EVM Testnet Telemetry ({status?.chain_name || "Ethereum Sepolia"})
            </h2>
            <p className="text-xs text-slate-400">
              Live chain metrics, guardian vault state, and contract addresses
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={cn(
                "rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold",
                status?.execution_mode === "ONCHAIN"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
              )}
            >
              MODE: {status?.execution_mode || "SIMULATED"}
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={() => onRefreshStatus()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1b2538] bg-[#0b111e] px-3 py-1.5 text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              Sync
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Blocks className="h-3.5 w-3.5 text-cyan-400" />
              Latest Block
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-white">
              #{status?.latest_block?.toLocaleString() ?? "—"}
            </div>
            <div className="text-[10px] text-slate-500">
              RPC: {status?.rpc_connected ? "Connected" : "Simulator"}
            </div>
          </div>

          <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Fuel className="h-3.5 w-3.5 text-amber-400" />
              Gas Price
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-white">
              {status ? `${status.gas_price_gwei.toFixed(2)}` : "—"}{" "}
              <span className="text-xs font-normal text-slate-400">Gwei</span>
            </div>
            <div className="text-[10px] text-slate-500">Chain ID {status?.chain_id ?? 11155111}</div>
          </div>

          <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Coins className="h-3.5 w-3.5 text-emerald-400" />
              Vault Balance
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
              Vault Status
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              {status?.vault_paused ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-rose-300">
                  <Lock className="h-3 w-3" />
                  PAUSED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-300">
                  <Unlock className="h-3 w-3" />
                  ACTIVE
                </span>
              )}
            </div>
            <div className="mt-1 text-[10px] text-slate-500">Circuit breaker state</div>
          </div>

          <div className="col-span-2 rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 lg:col-span-1">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Server className="h-3.5 w-3.5 text-sky-400" />
              Guardian Relayer
            </div>
            <div className="mt-1.5 font-mono text-lg font-bold text-white">
              {formatEth(status?.guardian_balance_eth)} ETH
            </div>
            <div className="font-mono text-[10px] text-slate-500">
              {truncateAddress(status?.guardian_address)}
            </div>
          </div>
        </div>
      </section>

      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setMode("relayer")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition",
            mode === "relayer"
              ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-200 shadow-glow-cyan"
              : "border-[#1b2538] bg-[#0b111e] text-slate-400 hover:text-slate-200"
          )}
        >
          <Server className="h-4 w-4" />
          Guardian Relayer Mode (Backend web3.py / Simulator)
        </button>

        <button
          type="button"
          onClick={() => setMode("wallet")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition",
            mode === "wallet"
              ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200 shadow-glow-emerald"
              : "border-[#1b2538] bg-[#0b111e] text-slate-400 hover:text-slate-200"
          )}
        >
          <Wallet className="h-4 w-4" />
          Direct Browser Wallet Mode (wagmi + viem)
        </button>
      </div>

      {/* MODE 1: Guardian Relayer */}
      {mode === "relayer" && (
        <section className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Action Builder */}
          <div className="aegis-card rounded-2xl p-5 xl:col-span-6">
            <h3 className="mb-1 text-sm font-semibold text-white">
              Defensive Transaction Builder
            </h3>
            <p className="mb-4 text-xs text-slate-400">
              Run an <code className="text-cyan-300">eth_call</code> dry-run
              simulation before broadcasting via the Guardian Relayer.
            </p>

            {/* Action Grid */}
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {RELAYER_ACTIONS.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => {
                    setSelectedAction(act.id);
                    setSimResult(null);
                  }}
                  className={cn(
                    "rounded-xl border p-2.5 text-left transition",
                    selectedAction === act.id
                      ? "border-cyan-400/55 bg-cyan-500/15 text-white"
                      : "border-[#1b2538] bg-[#070b15] text-slate-400 hover:border-slate-600 hover:text-slate-200"
                  )}
                >
                  <div className="font-mono text-[11px] font-semibold">
                    {act.label}
                  </div>
                  <div className="mt-0.5 text-[10px] opacity-80">{act.desc}</div>
                </button>
              ))}
            </div>

            {/* Dynamic Parameters */}
            <div className="space-y-3">
              {currentActionMeta.needsAmount && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Amount (ETH)
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    value={amountEth}
                    onChange={(e) => setAmountEth(e.target.value)}
                    className="w-full rounded-xl border border-[#1b2538] bg-[#070b15] px-3 py-2 font-mono text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                  />
                </div>
              )}

              {currentActionMeta.needsTarget && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Target / Recipient Address
                  </label>
                  <input
                    type="text"
                    value={targetAddress}
                    onChange={(e) => setTargetAddress(e.target.value)}
                    placeholder="0x..."
                    className="w-full rounded-xl border border-[#1b2538] bg-[#070b15] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                  />
                </div>
              )}

              {currentActionMeta.needsReason && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Guardian Audit Reason
                  </label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason logged in contract event…"
                    className="w-full rounded-xl border border-[#1b2538] bg-[#070b15] px-3 py-2 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {relayerError && (
              <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
                {relayerError}
              </div>
            )}

            <div className="mt-5 flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={simulating || executing}
                onClick={handleSimulate}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-4 py-2.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
              >
                {simulating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FlaskConical className="h-4 w-4" />
                )}
                Dry-Run Simulate (eth_call)
              </button>

              <button
                type="button"
                disabled={simulating || executing}
                onClick={handleExecute}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-4 py-2.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
              >
                {executing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                Execute Action
              </button>
            </div>
          </div>

          {/* Simulation & Receipt Output Panel */}
          <div className="space-y-4 xl:col-span-6">
            {/* Dry-Run Preview */}
            <div className="aegis-card rounded-2xl p-5">
              <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-white">
                <span>Simulation Preview (eth_call)</span>
                {simResult && (
                  <span
                    className={cn(
                      "rounded-full border px-2 py-0.5 font-mono text-[10px]",
                      simResult.ok
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                    )}
                  >
                    {simResult.ok ? "SIMULATION OK" : "REVERT / WARN"}
                  </span>
                )}
              </h3>

              {simResult ? (
                <div className="space-y-3 text-xs">
                  <p className="text-slate-300">{simResult.summary}</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <div className="text-[11px] text-slate-500">Estimated Gas</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-white">
                        {simResult.estimated_gas.toLocaleString()} units
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <div className="text-[11px] text-slate-500">Est. Gas Cost</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-cyan-300">
                        {simResult.gas_cost_eth.toFixed(6)} ETH
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 text-[11px] text-slate-500">Encoded Calldata</div>
                    <div className="break-all rounded-xl border border-[#1b2538] bg-[#050811] p-2.5 font-mono text-[11px] text-slate-300">
                      {simResult.calldata}
                    </div>
                  </div>

                  {simResult.warnings.length > 0 && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
                      <div className="mb-1 flex items-center gap-1.5 font-semibold text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Simulation Warnings
                      </div>
                      <ul className="list-disc space-y-1 pl-4 text-amber-100/85">
                        {simResult.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#1b2538] bg-[#070b15] p-6 text-center text-xs text-slate-500">
                  Run a dry-run simulation to preview gas cost, encoded calldata, and safety warnings.
                </div>
              )}
            </div>

            {/* Execution Receipt */}
            <div className="aegis-card rounded-2xl p-5">
              <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-white">
                <span>Latest Execution Receipt</span>
                {execResult && (
                  <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                    {execResult.mode}
                  </span>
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
                      <span className="text-slate-500">Block:</span>{" "}
                      <span className="text-slate-100">#{execResult.block_number}</span>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-2.5">
                      <span className="text-slate-500">Gas Used:</span>{" "}
                      <span className="text-slate-100">
                        {execResult.gas_used.toLocaleString()}
                      </span>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-2.5">
                      <span className="text-slate-500">Vault Paused:</span>{" "}
                      <span className={execResult.vault_paused ? "text-rose-300" : "text-emerald-300"}>
                        {String(execResult.vault_paused)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-2.5">
                      <span className="text-slate-500">Vault Bal:</span>{" "}
                      <span className="text-slate-100">
                        {formatEth(execResult.vault_balance_eth)} ETH
                      </span>
                    </div>
                  </div>

                  <a
                    href={execResult.explorer_url || getExplorerTxUrl(explorerBase, execResult.tx_hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-2 font-mono text-xs text-cyan-200 transition hover:bg-cyan-500/20"
                  >
                    View on Explorer: {truncateAddress(execResult.tx_hash, 12, 8)}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#1b2538] bg-[#070b15] p-6 text-center text-xs text-slate-500">
                  Executed transaction receipts and Sepolia Etherscan links appear here.
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* MODE 2: Direct Browser Wallet (wagmi + viem) */}
      {mode === "wallet" && (
        <section className="space-y-4">
          {!isConnected ? (
            <div className="aegis-card flex flex-col items-center justify-center gap-4 rounded-2xl p-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/35 bg-cyan-500/10">
                <Wallet className="h-6 w-6 text-cyan-300" />
              </div>
              <div className="max-w-md space-y-1">
                <h3 className="text-base font-semibold text-white">
                  Connect Browser Wallet for Direct Sepolia Calls
                </h3>
                <p className="text-xs text-slate-400">
                  Sign real transactions against{" "}
                  <code className="text-cyan-300">AegisGuardianVault</code> and{" "}
                  <code className="text-emerald-300">MockRiskToken</code> directly
                  from MetaMask, Rabby, or Coinbase Wallet.
                </p>
              </div>
              <WalletConnectButton />
            </div>
          ) : (
            <>
              {/* Live Contract Read Summary */}
              <div className="aegis-card grid grid-cols-1 gap-3 rounded-2xl p-4 sm:grid-cols-4">
                <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                  <div className="text-[11px] text-slate-500">Connected Network</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-cyan-300">
                    {chain?.name || "Unknown"}
                  </div>
                </div>
                <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                  <div className="text-[11px] text-slate-500">Vault Paused (Live Read)</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-white">
                    {onchainPaused === undefined ? "—" : onchainPaused ? "PAUSED" : "ACTIVE"}
                  </div>
                </div>
                <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                  <div className="text-[11px] text-slate-500">Vault Balance (Live Read)</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-emerald-300">
                    {onchainVaultBalance !== undefined
                      ? `${Number(formatEther(onchainVaultBalance)).toFixed(4)} ETH`
                      : "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                  <div className="text-[11px] text-slate-500">MockRiskToken Balance</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-100">
                    {onchainTokenBalance !== undefined
                      ? `${Number(formatUnits(onchainTokenBalance, 18)).toLocaleString()} AGST`
                      : "—"}
                  </div>
                </div>
              </div>

              {/* Wallet Tx Banner */}
              {(walletTxHash || walletActionError || writeError) && (
                <div
                  className={cn(
                    "rounded-2xl border p-4 text-xs",
                    walletActionError || writeError
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  )}
                >
                  {walletActionError || writeError ? (
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        {walletActionError ||
                          (writeError as Error)?.message?.slice(0, 260)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-medium">
                        {walletReceiptLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        {walletReceiptSuccess
                          ? "Transaction confirmed on-chain!"
                          : "Transaction submitted — waiting for confirmation…"}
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
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                {/* AegisGuardianVault Direct Calls */}
                <div className="aegis-card space-y-4 rounded-2xl p-5">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      AegisGuardianVault Direct Interactions
                    </h3>
                    <p className="font-mono text-[11px] text-slate-400">
                      Contract: {vaultAddress}
                    </p>
                  </div>

                  {/* Deposit / Withdraw */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <label className="text-[11px] text-slate-400">Deposit (ETH)</label>
                      <div className="mt-1.5 flex gap-2">
                        <input
                          type="number"
                          step="0.001"
                          value={walletDepositEth}
                          onChange={(e) => setWalletDepositEth(e.target.value)}
                          className="w-full rounded-lg border border-[#1b2538] bg-[#0b111e] px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={walletTxPending}
                          onClick={() =>
                            runWalletCall(() =>
                              writeContract({
                                address: vaultAddress,
                                abi: AEGIS_GUARDIAN_VAULT_ABI,
                                functionName: "deposit",
                                value: parseEther(walletDepositEth || "0.01"),
                              })
                            )
                          }
                          className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          Deposit
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3">
                      <label className="text-[11px] text-slate-400">Withdraw (ETH)</label>
                      <div className="mt-1.5 flex gap-2">
                        <input
                          type="number"
                          step="0.001"
                          value={walletWithdrawEth}
                          onChange={(e) => setWalletWithdrawEth(e.target.value)}
                          className="w-full rounded-lg border border-[#1b2538] bg-[#0b111e] px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={walletTxPending}
                          onClick={() =>
                            runWalletCall(() =>
                              writeContract({
                                address: vaultAddress,
                                abi: AEGIS_GUARDIAN_VAULT_ABI,
                                functionName: "withdraw",
                                args: [parseEther(walletWithdrawEth || "0.005")],
                              })
                            )
                          }
                          className="shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                        >
                          Withdraw
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Pause / Unpause */}
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3 space-y-2">
                    <label className="text-[11px] text-slate-400">
                      Guardian Circuit Breaker Reason
                    </label>
                    <input
                      type="text"
                      value={walletPauseReason}
                      onChange={(e) => setWalletPauseReason(e.target.value)}
                      className="w-full rounded-lg border border-[#1b2538] bg-[#0b111e] px-2.5 py-1.5 text-xs text-white"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={walletTxPending}
                        onClick={() =>
                          runWalletCall(() =>
                            writeContract({
                              address: vaultAddress,
                              abi: AEGIS_GUARDIAN_VAULT_ABI,
                              functionName: "pauseByGuardian",
                              args: [walletPauseReason || "Guardian emergency pause"],
                            })
                          )
                        }
                        className="flex-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                      >
                        pauseByGuardian()
                      </button>
                      <button
                        type="button"
                        disabled={walletTxPending}
                        onClick={() =>
                          runWalletCall(() =>
                            writeContract({
                              address: vaultAddress,
                              abi: AEGIS_GUARDIAN_VAULT_ABI,
                              functionName: "unpause",
                            })
                          )
                        }
                        className="flex-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        unpause()
                      </button>
                    </div>
                  </div>

                  {/* Flag Suspicious Activity */}
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3 space-y-2">
                    <label className="text-[11px] text-slate-400">
                      flagSuspiciousActivity(actor, category, severityScore)
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={walletFlagActor}
                        onChange={(e) => setWalletFlagActor(e.target.value)}
                        placeholder="0x actor"
                        className="col-span-2 rounded-lg border border-[#1b2538] bg-[#0b111e] px-2.5 py-1.5 font-mono text-xs text-white"
                      />
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={walletFlagScore}
                        onChange={(e) => setWalletFlagScore(e.target.value)}
                        className="rounded-lg border border-[#1b2538] bg-[#0b111e] px-2.5 py-1.5 font-mono text-xs text-white"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={walletTxPending}
                      onClick={() =>
                        runWalletCall(() => {
                          if (!isAddress(walletFlagActor)) {
                            throw new Error("Actor must be a valid 0x address.");
                          }
                          writeContract({
                            address: vaultAddress,
                            abi: AEGIS_GUARDIAN_VAULT_ABI,
                            functionName: "flagSuspiciousActivity",
                            args: [
                              walletFlagActor as `0x${string}`,
                              "WHALE_DRAIN_RISK",
                              BigInt(Math.max(0, Math.min(100, Number(walletFlagScore) || 85))),
                            ],
                          });
                        })
                      }
                      className="w-full rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      Emit On-Chain Suspicious Activity Flag
                    </button>
                  </div>
                </div>

                {/* MockRiskToken Direct Calls */}
                <div className="aegis-card space-y-4 rounded-2xl p-5">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      MockRiskToken (ERC-20 Approval Threat Lab)
                    </h3>
                    <p className="font-mono text-[11px] text-slate-400">
                      Contract: {tokenAddress}
                    </p>
                  </div>

                  {/* Faucet */}
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 space-y-2">
                    <label className="text-[11px] text-slate-400">
                      Mint Test Tokens via faucet(amount)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        value={walletFaucetTokens}
                        onChange={(e) => setWalletFaucetTokens(e.target.value)}
                        className="flex-1 rounded-lg border border-[#1b2538] bg-[#0b111e] px-3 py-1.5 font-mono text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={walletTxPending}
                        onClick={() =>
                          runWalletCall(() =>
                            writeContract({
                              address: tokenAddress,
                              abi: MOCK_RISK_TOKEN_ABI,
                              functionName: "faucet",
                              args: [parseUnits(walletFaucetTokens || "1000", 18)],
                            })
                          )
                        }
                        className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-4 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        Mint Faucet
                      </button>
                    </div>
                  </div>

                  {/* Spender & Allowance */}
                  <div className="rounded-xl border border-[#1b2538] bg-[#070b15] p-3.5 space-y-3">
                    <div>
                      <label className="text-[11px] text-slate-400">
                        Spender Address (for Unlimited Approval / Revocation)
                      </label>
                      <input
                        type="text"
                        value={walletSpender}
                        onChange={(e) => setWalletSpender(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#1b2538] bg-[#0b111e] px-3 py-1.5 font-mono text-xs text-white"
                      />
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-[#1b2538] bg-[#050811] px-3 py-2 font-mono text-[11px]">
                      <span className="text-slate-400">Current Allowance:</span>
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
                          ? "UNLIMITED (MAX_UINT256)"
                          : `${formatUnits(onchainAllowance, 18)} MRT`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={walletTxPending}
                        onClick={() =>
                          runWalletCall(() => {
                            if (!isAddress(walletSpender)) {
                              throw new Error("Spender must be a valid 0x address.");
                            }
                            writeContract({
                              address: tokenAddress,
                              abi: MOCK_RISK_TOKEN_ABI,
                              functionName: "approve",
                              args: [walletSpender as `0x${string}`, MAX_UINT256],
                            });
                          })
                        }
                        className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                      >
                        approve(MAX_UINT256)
                      </button>

                      <button
                        type="button"
                        disabled={walletTxPending}
                        onClick={() =>
                          runWalletCall(() => {
                            if (!isAddress(walletSpender)) {
                              throw new Error("Spender must be a valid 0x address.");
                            }
                            writeContract({
                              address: tokenAddress,
                              abi: MOCK_RISK_TOKEN_ABI,
                              functionName: "revokeApproval",
                              args: [walletSpender as `0x${string}`],
                            });
                          })
                        }
                        className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        revokeApproval(spender)
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
