import { ASSETS, MARKETS } from "@/config/contracts";

export type Item = { href: string; label: string };
export type NavGroup = { label: string; href?: string; items?: Item[] };

/** Header, in order: four menus and two plain links, then the wallet button. */
export const NAV: NavGroup[] = [
  {
    label: "Loan",
    items: [
      { href: "/loan", label: "Open a loan" },
      { href: "/loan#repay", label: "Repay and close" },
      { href: "/loan#balance", label: "Private balance" },
      { href: "/loan#backup", label: "Back up your key" },
    ],
  },
  {
    label: "Markets",
    items: MARKETS.map((m) => ({ href: `/stats#${m.key}`, label: ASSETS.find((a) => a.key === m.key)!.symbol })),
  },
  { label: "Stats", href: "/stats" },
  {
    label: "Method",
    items: [
      { href: "/method", label: "How a loan works" },
      { href: "/method#public", label: "What stays public" },
      { href: "/method#losses", label: "Ways to lose funds" },
      { href: "/method#powers", label: "Who can change what" },
    ],
  },
  { label: "Evidence", href: "/evidence" },
  {
    label: "More",
    items: [
      { href: "/token", label: "$NOMIRO" },
      { href: "/roadmap", label: "Roadmap" },
      { href: "/api/proof", label: "Proof JSON" },
      { href: "/llms.txt", label: "llms.txt" },
    ],
  },
];

export const FOOTER: { title: string; items: Item[] }[] = [
  { title: "Loan", items: NAV[0].items! },
  { title: "Markets", items: NAV[1].items! },
  { title: "Method", items: NAV[3].items! },
  { title: "Check it", items: [{ href: "/evidence", label: "Evidence" }, { href: "/stats", label: "Stats" }, { href: "/api/proof", label: "Proof JSON" }, { href: "/api/health", label: "Health JSON" }] },
  { title: "Project", items: [{ href: "/token", label: "$NOMIRO" }, { href: "/roadmap", label: "Roadmap" }, { href: "/llms.txt", label: "llms.txt" }] },
];

export const ROUTES = ["/", "/loan", "/stats", "/method", "/evidence", "/token", "/roadmap"];
