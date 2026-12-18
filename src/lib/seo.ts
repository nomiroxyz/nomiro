import type { Metadata } from "next";
import { BRAND, CHAIN, hasGithub } from "@/config/brand";

/** Share image version: bump when src/app/opengraph-image.jpg changes. */
export const OG_V = "1";
export const OG_ALT = `${BRAND.name}: borrow USDG against stock tokens from a one-time address.`;
export const HOME_TITLE = `${BRAND.name} | Borrow USDG against stock tokens from a one-time address`;
export const HOME_DESCRIPTION = BRAND.description;

export function pageMeta({ path, title, description, noindex = false }: { path: string; title: string; description: string; noindex?: boolean }): Metadata {
  const url = `${BRAND.url}${path === "/" ? "" : path}`;
  const images = [{ url: `/opengraph-image.jpg?v=${OG_V}`, width: 1200, height: 630, alt: OG_ALT }];
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", url, siteName: BRAND.name, title, description, locale: "en_US", images },
    twitter: { card: "summary_large_image", ...(BRAND.hasX ? { site: BRAND.xHandle, creator: BRAND.xHandle } : {}), title, description, images: [{ url: images[0].url, alt: OG_ALT }] },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

export const siteLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: BRAND.name,
  url: BRAND.url,
  description: HOME_DESCRIPTION,
  ...(BRAND.hasX || hasGithub ? { sameAs: [...(BRAND.hasX ? [BRAND.x] : []), ...(hasGithub ? [BRAND.github] : [])] } : {}),
  about: { "@type": "Thing", name: `Loans against stock tokens on ${CHAIN.name}` },
};
/** JSON-LD as an inline script body; "<" escaped so text can never close the tag. */
export const ldJson = (data: unknown) => ({ __html: JSON.stringify(data).replace(/</g, "\\u003c") });
