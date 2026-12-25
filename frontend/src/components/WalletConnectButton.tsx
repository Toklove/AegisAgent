"use client";

import { Button, Space, Tooltip } from "antd";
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
import { useI18n } from "@/lib/i18n";
import { truncateAddress } from "@/lib/utils";

export function WalletConnectButton() {
  const { t } = useI18n();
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
    return <Button loading size="middle">{t.wallet.connect}</Button>;
  }

  const isSepolia = chain?.id === sepolia.id;
  const formattedBalance = balanceData
    ? `${Number(formatEther(balanceData.value)).toFixed(4)} ${balanceData.symbol}`
    : null;

  if (!isConnected) {
    const injectedConnector = connectors[0];
    return (
      <Tooltip title={connectError?.message || t.wallet.connectTooltip}>
        <Button
          type="primary"
          ghost
          loading={isPending}
          disabled={!injectedConnector}
          icon={<Wallet className="h-3.5 w-3.5" />}
          onClick={() => {
            if (injectedConnector) {
              connect({ connector: injectedConnector });
            }
          }}
        >
          {isPending ? t.wallet.connecting : t.wallet.connect}
        </Button>
      </Tooltip>
    );
  }

  return (
    <Space size={8} wrap>
      {!isSepolia && (
        <Button
          size="small"
          loading={isSwitching}
          icon={
            isSwitching ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            )
          }
          onClick={() => switchChain({ chainId: sepolia.id })}
        >
          {t.wallet.switchToSepolia}
        </Button>
      )}

      <div className="flex items-center gap-2 rounded-lg border border-[#1b2538] bg-[#0d1320] px-3 py-1">
        <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
        <div className="flex flex-col leading-tight">
          <span className="font-mono text-xs font-semibold text-slate-100">
            {truncateAddress(address)}
          </span>
          <span className="text-[10px] text-slate-400">
            {chain?.name || t.wallet.unknownChain}
            {formattedBalance ? ` · ${formattedBalance}` : ""}
          </span>
        </div>
        <Tooltip title={t.wallet.disconnect}>
          <Button
            type="text"
            size="small"
            danger
            icon={<LogOut className="h-3.5 w-3.5" />}
            onClick={() => disconnect()}
          />
        </Tooltip>
      </div>
    </Space>
  );
}
