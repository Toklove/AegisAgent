import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: "AegisAgent — Web3 AI Security Operations Center",
  description:
    "Autonomous LangGraph on-chain threat monitor, policy guardrail engine, and EVM testnet guardian command center.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#060911] font-sans text-slate-100 antialiased selection:bg-cyan-500/30 selection:text-cyan-100">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
