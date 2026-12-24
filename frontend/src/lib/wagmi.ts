import { createConfig, http } from "wagmi";
import { arbitrumSepolia, baseSepolia, sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";

export const SUPPORTED_CHAINS = [sepolia, baseSepolia, arbitrumSepolia] as const;

export const DEFAULT_CHAIN_ID = Number(
  process.env.NEXT_PUBLIC_CHAIN_ID || sepolia.id
);

export const wagmiConfig = createConfig({
  chains: [sepolia, baseSepolia, arbitrumSepolia],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http(),
    [baseSepolia.id]: http(),
    [arbitrumSepolia.id]: http(),
  },
  ssr: true,
});
