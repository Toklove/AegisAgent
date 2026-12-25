"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App as AntdApp, ConfigProvider, theme as antdTheme } from "antd";
import enUS from "antd/locale/en_US";
import zhCN from "antd/locale/zh_CN";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { I18nProvider, useI18n } from "@/lib/i18n";
import { wagmiConfig } from "@/lib/wagmi";

function AntdThemeShell({ children }: { children: ReactNode }) {
  const { locale } = useI18n();

  return (
    <ConfigProvider
      locale={locale === "zh" ? zhCN : enUS}
      theme={{
        algorithm: antdTheme.darkAlgorithm,
        token: {
          colorPrimary: "#22d3ee",
          colorInfo: "#22d3ee",
          colorSuccess: "#34d399",
          colorWarning: "#f59e0b",
          colorError: "#fb7185",
          colorBgBase: "#060911",
          colorBgContainer: "#0d1320",
          colorBgElevated: "#0f172a",
          colorBgLayout: "#060911",
          colorBorder: "#1b2538",
          colorBorderSecondary: "#162033",
          colorText: "#e2e8f0",
          colorTextSecondary: "#94a3b8",
          colorTextTertiary: "#64748b",
          borderRadius: 10,
          borderRadiusLG: 14,
          fontFamily:
            '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
        },
        components: {
          Card: {
            colorBgContainer: "rgba(13, 19, 32, 0.92)",
            colorBorderSecondary: "#1b2538",
          },
          Table: {
            colorBgContainer: "#0a101d",
            headerBg: "#070b15",
            headerColor: "#94a3b8",
            rowHoverBg: "#111b2e",
            rowExpandedBg: "#060a14",
            borderColor: "#1b2538",
          },
          Select: {
            colorBgContainer: "#090f1d",
            colorBgElevated: "#0f172a",
            optionSelectedBg: "rgba(34, 211, 238, 0.16)",
            optionActiveBg: "rgba(34, 211, 238, 0.08)",
          },
          Input: {
            colorBgContainer: "#090f1d",
          },
          InputNumber: {
            colorBgContainer: "#090f1d",
          },
          Segmented: {
            trackBg: "#070b15",
            itemSelectedBg: "rgba(34, 211, 238, 0.18)",
            itemSelectedColor: "#67e8f9",
            itemColor: "#94a3b8",
            itemHoverColor: "#e2e8f0",
          },
          Menu: {
            darkItemBg: "transparent",
            darkSubMenuItemBg: "transparent",
            darkItemSelectedBg: "rgba(34, 211, 238, 0.14)",
            darkItemSelectedColor: "#67e8f9",
            darkItemHoverBg: "rgba(30, 41, 59, 0.55)",
            itemBorderRadius: 10,
          },
          Dropdown: {
            colorBgElevated: "#0c1322",
          },
          Button: {
            primaryColor: "#04131c",
            fontWeight: 600,
          },
        },
      }}
    >
      <AntdApp>{children}</AntdApp>
    </ConfigProvider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  return (
    <I18nProvider>
      <AntdThemeShell>
        <WagmiProvider config={wagmiConfig}>
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        </WagmiProvider>
      </AntdThemeShell>
    </I18nProvider>
  );
}
