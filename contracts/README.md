# AegisAgent Smart Contracts & Testnet Suite

Standalone Solidity `^0.8.24` contracts, Foundry unit tests, pre-exported JSON ABIs, and Python deployment/demo scripts for **Ethereum Sepolia**, **Base Sepolia**, **Arbitrum Sepolia**, and local **Anvil**.

## Contracts

| Contract | Path | Purpose |
| --- | --- | --- |
| `AegisGuardianVault` | `src/AegisGuardianVault.sol` | ETH vault with 24-hour withdrawal guardrails, owner/guardian pause & emergency rescue, custom reentrancy guard (zero external dependencies), and on-chain `SuspiciousActivityFlagged` telemetry events. |
| `MockRiskToken` | `src/MockRiskToken.sol` | Standalone ERC-20 testnet token (`AEGIS-TEST` / `AGST`) with a public `faucet`, standard `approve` / `transfer` / `transferFrom`, and `revokeApproval` for testing unlimited approval (`type(uint256).max`) detection and revocation. |

### Pre-Generated ABIs

The backend (`web3.py`) and Next.js frontend (`wagmi`/`viem`) consume these JSON ABIs directly:

- `abi/AegisGuardianVault.json`
- `abi/MockRiskToken.json`

Running `scripts/deploy_testnet.py` automatically recompiles with `solc 0.8.24` and refreshes both ABI files.

---

## Option 1: Python `uv run` Deployment & Demo (Recommended — No Foundry Required)

### 1. Configure Testnet Credentials

Set the following in the repository root `.env` (or export them in your shell):

```bash
WEB3_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
GUARDIAN_PRIVATE_KEY=0x<your_funded_sepolia_private_key>
```

Supported chain IDs are auto-detected (`11155111` Sepolia, `84532` Base Sepolia, `421614` Arbitrum Sepolia, `31337` Anvil).

### 2. Deploy Both Contracts

From the repo root:

```bash
make deploy-testnet
```

Or directly from `contracts/`:

```bash
uv run --with web3 --with eth-account --with py-solc-x \
  python scripts/deploy_testnet.py --daily-limit-eth 5.0
```

Useful flags:
- `--dry-run`: Compile contracts and verify RPC connectivity + deployer balance without sending transactions.
- `--guardian 0x...`: Assign a separate guardian relayer address (defaults to deployer).
- `--daily-limit-eth 5.0`: Set the initial 24-hour withdrawal limit in ETH.
- `--initial-token-supply 1000000`: Initial `AGST` supply minted to deployer.

Deployment addresses are saved to `contracts/deployments.json`, and ready-to-paste `.env` lines are printed to stdout.

### 3. Trigger Live Testnet Demo Transactions

Generate real on-chain events against your deployed contracts for the AegisAgent monitor & LangGraph pipeline:

```bash
# Deposit 0.02 ETH into AegisGuardianVault
uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py \
  --action deposit --amount 0.02

# Withdraw 0.01 ETH from AegisGuardianVault
uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py \
  --action withdraw --amount 0.01

# Grant an unlimited (MAX_UINT256) AGST approval to trigger approval anomaly detection
uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py \
  --action unlimited-approve

# Revoke that AGST approval back to 0
uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py \
  --action revoke-approve

# Pause the vault as Guardian
uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py \
  --action pause --reason "Suspicious whale drain detected by AegisAgent"

# Emit an on-chain SuspiciousActivityFlagged alert
uv run --with web3 --with eth-account python scripts/trigger_demo_tx.py \
  --action flag --category FLASH_LOAN_ANOMALY --severity 94
```

Add `--dry-run` to any command above to test via `eth_call` and gas estimation without broadcasting.

---

## Option 2: Foundry (`forge`) Development & Testing

If you have [Foundry](https://book.getfoundry.sh/) installed:

```bash
cd contracts

# Install forge-std once for Foundry unit tests
forge install foundry-rs/forge-std --no-commit

# Compile contracts
forge build

# Run full unit test suite (deposit, daily limit, guardian pause, emergency rescue, reentrancy, MockRiskToken)
forge test -vvv
```

### Deploy with Foundry CLI (`forge create` / `anvil`)

Start a local node:

```bash
anvil
```

Deploy to local Anvil or Sepolia:

```bash
# Deploy AegisGuardianVault (guardian = deployer, daily limit = 5 ETH)
forge create src/AegisGuardianVault.sol:AegisGuardianVault \
  --rpc-url "$WEB3_RPC_URL" \
  --private-key "$GUARDIAN_PRIVATE_KEY" \
  --constructor-args "$GUARDIAN_ADDRESS" 5000000000000000000

# Deploy MockRiskToken (initial supply = 1,000,000 AGST)
forge create src/MockRiskToken.sol:MockRiskToken \
  --rpc-url "$WEB3_RPC_URL" \
  --private-key "$GUARDIAN_PRIVATE_KEY" \
  --constructor-args 1000000000000000000000000
```
