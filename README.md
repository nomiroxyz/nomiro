# NOMIRO

A loan on a public chain shows everybody which wallet took it, how large it is and at which price it is liquidated. NOMIRO is for people who hold stock tokens on Robinhood Chain and want to borrow USDG without tying that loan to their main wallet. Assets go into a pool, and a proof made in the browser lets a fresh one-time address open the loan on Morpho Blue.

Borrow USDG against your stock tokens on Robinhood Chain from an address that is not your main wallet. NOMIRO opens the loan from a one-time address funded by your private balance.

## Read this before anything else

This repository is the working code behind https://nomiro.xyz.

- **The contracts are not deployed.** They are written and tested against a fork of Robinhood Chain. Until they are deployed, the site shows real market data, makes keys and backups, and works out loans. It cannot take a deposit.
- **The loan is public.** The one-time address, collateral, debt, liquidation price and every later step are visible to everyone. So are deposits and exits, with amount and time. Only the link between a deposit and its later use is not published, and in a small pool it can be guessed.
- **Funds can be lost.** Loans can be liquidated. A lost key or passphrase cannot be replaced. The issuer of a stock token can pause it, block an address or burn a balance, also inside a pool. The contracts here are new code.
- **There are roles.** A publisher key of the team approves public deposits against a screening list, and holds loan notes when money from outside may be in them. An owner can replace that key, change deposit caps and name the token for the burn once, each after a public wait of 6 hours. Nobody can pause, upgrade or move pool funds.
- **Planned, not built:** several notes in one step, warnings while the page is closed, more relayers, a second approving team. Nothing in this repository promises a value for $NOMIRO, which does not exist yet.

## Layout

| Path | What it is |
|---|---|
| `src/app/` | Pages and API routes (Next.js App Router). |
| `src/components/` | Interface components. `loan/` is the loan app. |
| `src/config/` | `brand.ts` (name, ticker, token address, links) and `contracts.ts` (addresses, markets, caps). |
| `src/lib/` | Chain reads and the logic the tests cover. `notes/` holds keys, backup, scan, proofs and loan arithmetic. |
| `contracts/` | Solidity sources (`src/`), Foundry tests (`test/`) and the Privacy Pools contracts they use (`vendor/`). |
| `keeper/` | Two programs: the publisher, which approves deposits, and the relayer, which sends finished steps. |
| `scripts/` | Deployment check, explorer kit, artifact builder, browser test and local chain helpers. |
| `public/` | Images, icons and the circuit files used to make proofs. |

## Run the tests

Node.js 20 or newer.

```
npm install
npm run typecheck
npm test
```

Contracts use [Foundry](https://book.getfoundry.sh/). The setup script also fetches the code of the live Morpho contracts, which the local tests run against:

```
cd contracts
bash setup.sh
forge test --no-match-path 'test/NomiroFork.t.sol'
```

### What was checked for this snapshot

18 December 2026, Node.js 25.8 and forge 1.5.1:

- `npm run typecheck` and lint: no errors. `npm test`: 60 pass, 0 fail. `npm run build`: finishes.
- `forge test`: 91 pass, 0 fail (unit, fuzz, hostile and invariant suites, with real proofs). The 4 fork tests against the live chain also pass.
- `scripts/e2e-browser.mjs` on a local fork: 56 checks pass. It makes a key, deposits, opens two loans, repays, cashes out, restores from the backup and uses the exit right, and it records every request the browser makes.
- `scripts/e2e-keeper.mts` on a local fork: 20 checks pass. The relayer refuses steps that would not pay it. The publisher holds notes that money from outside may be in, and every loan note when events are missing or a block is reorganised.
- `scripts/e2e-deploy.mjs` on a local fork: the deploy page creates all eleven contracts, and `verify-deployment` passes on the result.

Not run: anything on the live network, since the contracts are not deployed. Phones and browsers other than Chrome were not tested with real proofs, and no outside party has reviewed the contracts.

## Look at the site

```
npm install
npm run build
npm start
```

Open http://localhost:7340. Market data, key creation and the loan calculator work with no configuration. Without `RELAYER_URL` the page says that no relayer is configured, and without `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` WalletConnect is shown as not configured.

## Contracts

| Contract | What it does | Address |
|---|---|---|
| NomiroVault | Takes deposits, keeps the approved set | not deployed yet |
| NomiroFlows | Carries out signed loan steps | not deployed yet |
| NomiroFeeRouter | Splits the borrow fee of 0.10% | not deployed yet |
| NomiroTimelock | 6 hour public wait for every setting | not deployed yet |
| Five pools, two verifiers | Privacy Pools, unchanged | not deployed yet |

Loans use four existing Morpho Blue markets: NVDA, GOOGL, SPY and QQQ as collateral, USDG to borrow. The address recorded with a note can always take that note out of its pool in public, without approval, relayer or site.

A note on writing your own client: deposit codes are public, so a stranger can make a second deposit with yours. Both share one spending mark, and using the copy makes the original unusable. Derive the code from the paying address, as `src/lib/notes/crypto.ts` does, and never spend a note that came from another payer.

## Verify a deployment

```
npm run verify-deployment -- --file deployment.json
```

`deployment.json` is the output of the local deploy page; without the flag the addresses in `src/config/contracts.ts` are used. The script rebuilds all eleven creation transactions from this repository, compares them with the chain byte for byte, reads the contracts' own settings, and prints PASS or FAIL for each.

## Add the network to your wallet

| Field | Value |
|---|---|
| Network | Robinhood Chain |
| Chain ID | 4663 |
| Currency | ETH |
| RPC | https://rpc.mainnet.chain.robinhood.com |
| Explorer | https://robinhoodchain.blockscout.com |

The site offers to add it when you connect.

## Data sources and limits

- **Robinhood Chain RPC**: markets, pools, events and positions. A value that cannot be read is shown as not read, never as zero.
- **Prices**: the Chainlink feeds that the markets themselves use, through Morpho's oracle contracts. Those contracts do not check how old an answer is.
- **Events and positions** are offered as whole lists at `/api/events` and `/api/loans`, the same for every visitor, so that no request says which entries somebody cares about. They are read again every few seconds and grow with use.
- **What the server can still see** when a step is relayed is listed on the method page of the site.

## Token

$NOMIRO is the NOMIRO token on Robinhood Chain. Contract address: announced on https://nomiro.xyz at launch. It has no promised value. Concept: half of the borrow fee is set aside and sold for the token in a falling-price sale, and the token received is burned. The contract for this exists, and does nothing until the token is named in it.

## Deploy your own

1. Deploy the contracts: run the site locally, open `http://localhost:7340/deploy` (a 404 on any other host) and send the eleven transactions from one wallet.
2. Put the printed JSON into `DEPLOYED` in `src/config/contracts.ts` and run `npm run verify-deployment`.
3. Import the repository into a Next.js host with root `./`, or build the `Dockerfile`.
4. Run `npm run publisher` and `npm run relayer` on a computer you control. Both only check and print until you add `-- --send`.
5. After the deploy, `/` answers 200, `/api/health` shows chain id 4663 and `/deploy` answers 404.

| Variable | What it is for | Format |
|---|---|---|
| `RELAYER_URL`, `RELAYER_TOKEN` | Where the site finds the relayer, and the shared secret | URL; 32 or more random characters |
| `ROBINHOOD_RPC_URL` | RPC for the server and the programs | URL |
| `NEXT_PUBLIC_ROBINHOOD_RPC_URL` | RPC the browser falls back to; visible to everyone | URL |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | WalletConnect | 32 hex characters |
| `KV_REDIS_URL`, or `KV_REST_API_URL` and `KV_REST_API_TOKEN` | Shared rate limits | `redis://` URL, or URL and token |
| `TRUST_PROXY_HEADERS` | Set only behind your own proxy | `1` |
| `PUBLISHER_KEY_FILE`, `SCREENING_FILE` | Publisher program: key file and list of refused payers | file paths |
| `CHECK_RPC_URL` | Publisher program, advised: second RPC provider whose loan events must match the first | `https://…` |
| `REVIEWED_FILE` | Publisher program, optional: held loan notes an operator lets through, one "label reason" per line, and "label override address reason" for a payer on the screening list | file path |
| `RELAYER_KEY_FILE`, `RELAYER_PORT`, `RELAYER_HOST` | Relayer program | file path, number, address |

Key files must be readable by their owner only.

## Contributing

Fork the repository, branch from `main`, and run `npm run typecheck`, `npm test`, `npm run build` and `forge test` before opening a pull request. For a bug, open an issue with the expected and actual behavior and minimal steps. Keep private keys, seed phrases, backups and environment values out of issues.

## Security

Please do not open a public issue for a suspected vulnerability. Use GitHub private vulnerability reporting: open the **Security** tab of this repository and choose **Report a vulnerability**. The contracts, the note and proof code, the API routes and the two programs are in scope; Morpho Blue, wallets, RPC providers and explorers are not. There is no bug bounty.

## Notices and license

This project's original code is released under the [MIT License](LICENSE).

- `contracts/vendor/privacy-pools-core/` and the files in `public/circuits/` come unchanged from [Privacy Pools](https://github.com/0xbow-io/privacy-pools-core) by 0xbow, under Apache-2.0. The commit is in `UPSTREAM.txt` there. The two verifier contracts were generated by snarkjs and are under GPL-3.0.
- Proofs are made with [snarkjs](https://github.com/iden3/snarkjs) (GPL-3.0), installed from npm.
- The fonts Funnel Sans, Geist Mono and Newsreader are under the SIL Open Font License; their license texts are in `src/fonts/`.
- Token and wallet logos belong to their owners and are used only to identify the asset or wallet. NOMIRO is not affiliated with Robinhood, Morpho, 0xbow, Chainlink or the companies behind the stock tokens.

The NOMIRO name, logo and artwork belong to the project and are not licensed for reuse as a brand.
