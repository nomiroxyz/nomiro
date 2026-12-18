"use client";

import { useState } from "react";
import { checkFiles } from "@/lib/notes/worker";

/** Downloads the circuit files in the proof worker and compares their sha256 with the list the page was built with. */
export function FileCheck({ files }: { files: Record<string, string> }) {
  const [state, setState] = useState<"idle" | "busy" | "ok" | string>("idle");
  const [sizes, setSizes] = useState<Record<string, number>>({});
  return (
    <div>
      <table className="tbl stack">
        <thead>
          <tr>
            <th>File</th>
            <th>sha256</th>
            <th className="r">Result</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(files).map(([f, h]) => (
            <tr key={f}>
              <td data-l="File">{f}</td>
              <td data-l="sha256" className="mono">
                {h}
              </td>
              <td data-l="Result" className="r">
                {sizes[f] ? `Matches, ${(sizes[f] / 1e6).toFixed(1)} MB` : "Not checked"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        className="btn btn-grey btn-sm mt-6"
        disabled={state === "busy"}
        data-testid="file-check"
        onClick={async () => {
          setState("busy");
          try {
            setSizes(Object.fromEntries(await checkFiles(Object.keys(files))));
            setState("ok");
          } catch (e) {
            setState(e instanceof Error ? e.message : "The check did not finish.");
          }
        }}
      >
        {state === "busy" ? "Checking 23.7 MB" : "Check them in this browser"}
      </button>
      <p className="small mt-3" aria-live="polite" data-testid="file-result">
        {state === "ok" ? "All files match." : state === "idle" || state === "busy" ? "" : state}
      </p>
    </div>
  );
}
