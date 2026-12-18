import Link from "next/link";
import { BRAND, CHAIN, hasGithub } from "@/config/brand";
import { FOOTER } from "@/config/nav";
import { CopyCa } from "@/components/site/CopyCa";
import { Mark } from "@/components/site/Logo";

export function SiteFooter() {
  return (
    <footer className="ft">
      <div className="wrap ft-in">
        <div>
          <Mark size={22} />
        </div>
        <div>
          <div className="ft-cols">
            {FOOTER.map((c) => (
              <div key={c.title}>
                <h2>{c.title}</h2>
                <ul className="mt-3">
                  {c.items.map((x) => (
                    <li key={x.href}>
                      <Link href={x.href} prefetch={false}>
                        {x.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <CopyCa />
          <div className="mt-[72px] flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px] leading-5 text-white/65">
            {BRAND.hasX ? <a href={BRAND.x} target="_blank" rel="noreferrer">X</a> : null}
            {hasGithub ? <a href={BRAND.github} target="_blank" rel="noreferrer">GitHub</a> : null}
            <a href={CHAIN.explorer} target="_blank" rel="noreferrer">Explorer</a>
            <span>{CHAIN.name}</span>
            <span>Not affiliated with Robinhood, Morpho or any token issuer</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
