// Single place to change project identity. Everything on the site reads from here.
// To publish the token contract address, replace the value of CA below. The footer field, the header menu, the token page and
// every explorer link derive from it. Anything that is not a 0x + 40 hex address is treated as "not launched yet".

/** Contract address of $NOMIRO on Robinhood Chain. "TBA" until the token exists. */
const CA: string = "0xF992c6099e7870734FEE7980f7910099B27B2693";

/**
 * True once the domain serves this site. While false, pages carry noindex.
 * Live since 19 Dec 2026.
 */
export const DOMAIN_LIVE = true;

export const isAddress = (v: string): v is `0x${string}` => /^0x[0-9a-fA-F]{40}$/.test(v);

const NAME = "NOMIRO";
const TICKER = "NOMIRO";
const DOMAIN = "nomiro.xyz";
/** X account of the project. Empty hides X links, twitter:site and sameAs. */
const X_HANDLE: string = "nomiroxyz";

export const BRAND = {
  name: NAME,
  slug: "nomiro",
  ticker: TICKER,
  symbol: `$${TICKER}`,
  domain: DOMAIN,
  url: `https://${DOMAIN}`,
  slogan:
    "Borrow USDG against your stock tokens on Robinhood Chain from an address that is not your main wallet. NOMIRO opens the loan from a one-time address funded by your private balance.",
  description:
    "Borrow USDG against stock tokens on Robinhood Chain from a one-time address instead of your main wallet. The loan sits in an existing Morpho Blue market; the position, its size and its liquidation price stay public.",
  x: X_HANDLE ? `https://x.com/${X_HANDLE}` : "",
  hasX: X_HANDLE.length > 0,
  xHandle: X_HANDLE ? `@${X_HANDLE}` : "",
  /** Public source repository. Empty hides the footer link, sameAs and the llms.txt line. */
  github: "https://github.com/nomiroxyz/nomiro" as string,
  ca: CA,
} as const;

export const hasGithub = /^https:\/\/github\.com\/[^/]+\/[^/]+/.test(BRAND.github);

const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";

export const CHAIN = {
  id: 4663,
  hex: "0x1237",
  name: "Robinhood Chain",
  nativeSymbol: "ETH",
  decimals: 18,
  publicRpc: PUBLIC_RPC,
  rpc: process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL || PUBLIC_RPC,
  fallbackRpc: "https://robinhood-rpc.publicnode.com",
  explorer: "https://robinhoodchain.blockscout.com",
} as const;

/** wallet_addEthereumChain parameters, used when the wallet does not know the chain yet (error 4902). */
export function addChainParams() {
  return {
    chainId: CHAIN.hex,
    chainName: CHAIN.name,
    rpcUrls: [CHAIN.publicRpc],
    blockExplorerUrls: [CHAIN.explorer],
    nativeCurrency: { name: "Ether", symbol: CHAIN.nativeSymbol, decimals: CHAIN.decimals },
  };
}

export const TOKEN = {
  get isLive() {
    return isAddress(BRAND.ca);
  },
};

export const explorerAddress = (address: string) => `${CHAIN.explorer}/address/${address}`;
export const explorerToken = (address: string) => `${CHAIN.explorer}/token/${address}`;
export const explorerTx = (hash: string) => `${CHAIN.explorer}/tx/${hash}`;
export function shortAddress(address: string, head = 6, tail = 4) {
  return address.length <= head + tail + 2 ? address : `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/** Chart links: DEXTools, which lists Robinhood Chain under the slug "robinhood". */
export const chartUrl = (address: string) =>
  isAddress(address) ? `https://www.dextools.io/app/en/robinhood/pair-explorer/${address.toLowerCase()}` : null;
