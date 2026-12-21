"use client";

import { useState } from "react";
import { BRAND, TOKEN } from "@/config/brand";
import { CheckIcon, CopyIcon } from "@/components/site/Icons";

/** Contract address field with a copy button. Off until the token exists. */
export function CopyCa({ light = false }: { light?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="ft-ca" style={light ? { background: "#ebebeb", color: "#000", marginTop: 0 } : undefined} data-testid="copy-ca">
      <span className="min-w-0 flex-1 py-1">
        {BRAND.symbol} address: {TOKEN.isLive ? <span className="mono block break-all">{BRAND.ca}</span> : "TBA"}
      </span>
      <button
        type="button"
        style={light ? { background: "#000" } : undefined}
        disabled={!TOKEN.isLive}
        aria-label={TOKEN.isLive ? (done ? "Copied" : `Copy the ${BRAND.symbol} address`) : `${BRAND.symbol} has no address yet`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(BRAND.ca);
            setDone(true);
            setTimeout(() => setDone(false), 1800);
          } catch {
            // clipboard refused; the address stays selectable
          }
        }}
      >
        {done ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
      </button>
    </div>
  );
}
