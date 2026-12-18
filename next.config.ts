import type { NextConfig } from "next";

/*
 * Content-Security-Policy. connect-src lists every host the browser talks to: this site (the /api relay), the Robinhood Chain
 * RPCs used as read fallbacks (and the configured one, also a localhost RPC for local end-to-end builds), and WalletConnect
 * (relay, verify, pulse, Reown APIs) when a project id is configured. Next.js inline bootstrap scripts need 'unsafe-inline'
 * without a nonce setup (a nonce would make every page dynamic). Browser wallets inject from their extension, which a page
 * CSP does not block. 'wasm-unsafe-eval' lets the proof worker run its WebAssembly; it does not allow eval.
 */
const origin = (u?: string) => {
  try {
    return u ? new URL(u).origin : "";
  } catch {
    return "";
  }
};

const connect = [
  "'self'",
  "https://rpc.mainnet.chain.robinhood.com",
  "https://robinhood-rpc.publicnode.com",
  "https://robinhood.drpc.org",
  origin(process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL),
  "https://*.walletconnect.com",
  "wss://*.walletconnect.com",
  "https://*.walletconnect.org",
  "wss://*.walletconnect.org",
  "https://*.reown.com",
  "wss://*.reown.com",
  "https://*.web3modal.org",
  "https://*.web3modal.com",
]
  .filter((v, i, all) => v && all.indexOf(v) === i)
  .join(" ");

const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src ${connect}`,
  "frame-src https://verify.walletconnect.com https://verify.walletconnect.org",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Next writes agent instruction files at the repo root unless this is off.
  // The public repository carries no Markdown but its README.
  agentRules: false,
  // Put metadata in <head> for every client, so titles, canonicals and share
  // cards are in the first HTML any crawler or link previewer reads.
  htmlLimitedBots: /.*/,
  // Lets a second build (local end-to-end tests) live next to the production one.
  // Self-contained server for the Docker image (Coolify); Vercel ignores it.
  output: "standalone",
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // The forge tests are not part of the site bundle.
  outputFileTracingExcludes: { "*": ["contracts/**"] },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
