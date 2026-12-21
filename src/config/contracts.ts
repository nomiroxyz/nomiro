import { isAddress } from "@/config/brand";

/*
 * Addresses. DEPLOYED holds the contracts created on Robinhood Chain on 21 Dec 2026; `npm run verify-deployment` compares them with
 * this repository. A copy of this project with empty values says "not deployed" and turns off every step that needs a contract.
 * NEXT_PUBLIC_DEPLOYMENT lets a local end-to-end build point at a test chain: a JSON object with the same keys, read only when the
 * configured RPC is on this machine.
 */

type Deployment = {
  vault: string;
  flows: string;
  feeRouter: string;
  timelock: string;
  withdrawalVerifier: string;
  commitmentVerifier: string;
  pools: Record<string, string>;
  /** First block to scan for events. */
  fromBlock: number;
  deployTxs: string[];
};

export const DEPLOYED: Deployment = {
  vault: "0xfE3F3998199dcA333656d53a99237a28699E930C",
  flows: "0x6eb29c3006BBdC03740Ff91079F1C9a69Fd192F8",
  feeRouter: "0xc42E9CD77A52cd1a19aC4B2D628850B2DA32CcC5",
  timelock: "0xBb6381A924a25AB4BF9149Ff68aa589fC44232b2",
  withdrawalVerifier: "0xDaa02cf2c680C7D4e839D2b98646B9250157a6fC",
  commitmentVerifier: "0xbCE0eB2EAe96915834449F9494F151410d996547",
  pools: {
    usdg: "0x74cfDAF2cd4424629c1FF07dEE834175212c66DC",
    nvda: "0xBc26f0B0C67fF663E82f10147B92850e73D11d56",
    googl: "0x352F42E443A52fF23bcb444f61efF9bBd822a38d",
    spy: "0x991025C33b2F284F12AfcA6d6BE48035f58Db87E",
    qqq: "0x8860a8A8C5be5cD6769A16EFE8DfE402B04C8D06",
  },
  fromBlock: 143_297_371,
  deployTxs: [
    "0xbbcd554c9a05d6ffb46d60dc8221d470e87862d4ff5fa934e940c4024fa3d33c",
    "0xdcd5e593cf9e8f074fac3cba6b54bc55efdfd4926bf7e1c933bb4e38074bc325",
    "0x309fd771edb2809fc3790a980211a54c59b9fefc2bc376e54b6a33a602e81578",
    "0xa0364356e70663eae0ba2e2e5ea535fe4b0a3d7fc33b4d1be0b5885d4771fb6f",
    "0x56a2f9933a759e40d5a48ffbe832669dc408a54f1fbf284f1ffd8b67dd63f3e3",
    "0xdbd8b9ddb76e0cf1edf4a892f580e5ce9d022c47ee058b18bb0f1f12b76e4ff5",
    "0x935f238e7942273f6f7f9ce1811c6f87a6ac22937df936398e402be8264b03d2",
    "0x404c49cfa654d59304f2717318dca0a2ddb4e64af40b2c1f2f5c3b0360915429",
    "0xee9c9fbc08dc4f1a90a918fa0079ef05a65100550d481bc4eb49607f5ec4a321",
    "0x1d949de460e1b918b6be91cedbdcb30af6d480d949a78fde951562e0169176bc",
    "0x71777ec0cfa15ec8b515c4f4c24235adbe077cda010699d2dda7d1253a573092",
  ],
};

const LOCAL_RPC = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL ?? "");
function override(): Partial<Deployment> {
  if (!LOCAL_RPC || !process.env.NEXT_PUBLIC_DEPLOYMENT) return {};
  try {
    return JSON.parse(process.env.NEXT_PUBLIC_DEPLOYMENT) as Partial<Deployment>;
  } catch {
    return {};
  }
}

const TEST_CHAIN = override();
export const CONTRACTS: Deployment = { ...DEPLOYED, ...TEST_CHAIN };
export const isDeployed = () => isAddress(CONTRACTS.vault) && isAddress(CONTRACTS.flows);

/**
 * Set to true when the publisher program (keeper/publisher.mts, with --send --loop) is running, and not before: a deposit that nobody
 * approves can only leave in public. While false, the site refuses deposits and new borrowing and says why. Repaying, taking
 * collateral out, adding collateral to a loan, cashing out and the exit right never depend on it.
 */
export const PUBLISHER_LIVE: boolean = false;
/** A local test chain runs its own publisher, so the browser test can deposit there. */
export const depositsOpen = () => isDeployed() && (PUBLISHER_LIVE || Boolean(TEST_CHAIN.vault));
export const DEPOSITS_CLOSED = "Deposits are not open yet. The contracts are live and verified; deposits open when the program that approves them is running.";

/** `closingTx` is added when the loan has been repaid and its collateral taken out. */
export type TeamLoan = { oneTime: string; marketId: string; fundingTx: string; closingTx?: string; label: string };
/** The team's own loan, shown on the home page and /evidence. Empty until it exists. */
export const TEAM_PROOF: TeamLoan[] = [];

/** Existing contracts this product uses. Checked on chain 18 Dec 2026, block 140824270 (see /evidence). */
export const EXTERNAL = {
  usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  morpho: "0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010",
  irm: "0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1",
  oracleFactory: "0xB7c16F6F8cF531447Bf27Ca7220f981E79C9cdF2",
  poseidonT3: "0x3333333C0A88F9BE4fd23ed0536F9B6c427e3B93",
  poseidonT4: "0x4443338EF595F44e0121df4C21102677B142ECF0",
  /** Chainlink ETH / USD, 8 decimals. Used by the relayer to price gas. */
  ethUsd: "0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9",
  /** Creation of the oldest of the four markets below; nothing can have been paid into one of them earlier. */
  marketsFromBlock: 58_490_291,
  multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
} as const;

export type Asset = { key: string; symbol: string; name: string; address: `0x${string}`; decimals: number; cap: bigint; min: bigint };

const e18 = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;

/** Pool assets with the launch cap and the smallest public deposit. Order = pool order at deployment. */
export const ASSETS: Asset[] = [
  { key: "usdg", symbol: "USDG", name: "Global Dollar", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6, cap: 5_000_000_000n, min: 1_000_000n },
  { key: "nvda", symbol: "NVDA", name: "NVIDIA", address: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", decimals: 18, cap: e18(40), min: e18(0.005) },
  { key: "googl", symbol: "GOOGL", name: "Alphabet", address: "0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3", decimals: 18, cap: e18(20), min: e18(0.005) },
  { key: "spy", symbol: "SPY", name: "S&P 500 ETF", address: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C", decimals: 18, cap: e18(8), min: e18(0.001) },
  { key: "qqq", symbol: "QQQ", name: "Nasdaq 100 ETF", address: "0xD5f3879160bc7c32ebb4dC785F8a4F505888de68", decimals: 18, cap: e18(8), min: e18(0.001) },
];
export const USDG = ASSETS[0];
export const assetBy = (key: string) => ASSETS.find((a) => a.key === key || a.symbol === key || a.address.toLowerCase() === key.toLowerCase());

export type Market = { key: string; id: `0x${string}`; lltv: number; oracle: `0x${string}` };
/** Morpho Blue markets NomiroFlows accepts. Fixed at deployment. */
export const MARKETS: Market[] = [
  { key: "nvda", id: "0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c", lltv: 0.625, oracle: "0x37CF511fA79B8446f1C23D6a81Df117F28240bE0" },
  { key: "googl", id: "0x7408b08b03e05ffd2d21c797489a0e77a28e4bb36acb4e827c69e805d06272b4", lltv: 0.77, oracle: "0x75e5f0E2Fa72E6633371868EC62Ddeaf534914D0" },
  { key: "spy", id: "0xeb1739b2a69dd22a4285d366a06698a01018b37c24d2994fefe19cc72f313613", lltv: 0.77, oracle: "0xae67AE490E82F186F34977Cb6ed117b2585ECf6F" },
  { key: "qqq", id: "0x7508bd22c3b5623163666c34ef911c0bc36e36b4fce1a9093b7f22237e9016b0", lltv: 0.77, oracle: "0xb245B8073Ff100341b53458231e706B678a8AcF8" },
];

/** Constructor parameters that are not addresses of ours. */
export const PARAMS = {
  borrowFeeBps: 10,
  timelockSeconds: 6 * 3600,
  publishEveryMinutes: 10,
  minBurnLotUsdg: 25,
} as const;
