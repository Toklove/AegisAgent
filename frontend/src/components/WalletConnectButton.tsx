"use client";

import { AlertTriangle, LogOut, RefreshCw, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { formatEther } from "viem";
import {
  useAccount,
  useBalance,
  useConnect,
  useDisconnect,
  useSwitchChain,
} from "wagmi";
import { sepolia } from "wagmi/chains";
import { truncateAddress } from "@/lib/utils";

export function WalletConnectButton() {
  const [mounted, setMounted] = useState(false);
  const { address, chain, isConnected } = useAccount();
  const { connectors, connect, isPending, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  const { data: balanceData } = useBalance({
    address,
    query: {
      enabled: Boolean(address),
    },
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="h-9 w-36 animate-pulse rounded-xl border border-[#1b2538] bg-[#0d1320]" />
    );
  }

  const isSepolia = chain?.id === sepolia.id;
  const formattedBalance = balanceData
    ? `${Number(formatEther(balanceData.value)).toFixed(4)} ${balanceData.symbol}`
    : null;

  if (!isConnected) {
    const injectedConnector = connectors[0];
    return (
      <div className="relative flex items-center gap-2">
        <button
          type="button"
          disabled={isPending || !injectedConnector}
          onClick={() => {
            if (injectedConnector) {
              connect({ connector: injectedConnector });
            }
          }}
          title={connectError?.message || "Connect injected browser wallet (MetaMask / Rabby)"}
          className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition hover:border-cyan-400/70 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Wallet className="h-3.5 w-3.5 text-cyan-300" />
          {isPending ? "Connecting…" : "Connect Wallet"}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!isSepolia && (
        <button
          type="button"
          disabled={isSwitching}
          onClick={() => switchChain({ chainId: sepolia.id })}
          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
        >
          {isSwitching ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5" />
          )}
          Switch to Sepolia
        </button>
      )}

      <div className="flex items-center gap-2.5 rounded-xl border border-[#1b2538] bg-[#0d1320] px-3 py-1.5">
        <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
        <div className="flex flex-col leading-tight">
          <span className="font-mono text-xs font-semibold text-slate-100">
            {truncateAddress(address)}
          </span>
          <span className="text-[10px] text-slate-400">
            {chain?.name || "Unknown Chain"}
            {formattedBalance ? ` · ${formattedBalance}` : ""}
          </span>
        </div>
        <button
          type="button"
          onClick={() => disconnect()}
          title="Disconnect wallet"
          className="ml-1 rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-rose-300"
        >
          <LogOut className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
