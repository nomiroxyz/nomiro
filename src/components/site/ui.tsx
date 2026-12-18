import { explorerAddress, explorerTx } from "@/config/brand";

export const Addr = ({ a, label }: { a: string; label?: string }) => (
  <a className="link mono" href={explorerAddress(a)} target="_blank" rel="noreferrer">
    {label ?? a}
  </a>
);
export const Tx = ({ h }: { h: string }) => (
  <a className="link mono" href={explorerTx(h)} target="_blank" rel="noreferrer">
    {h}
  </a>
);
/** One titled row of an inner page: title on the left, content on the right, hairline above. */
export function Row({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <div id={id}>
      <h2 className="h3">{title}</h2>
      <div className="body grid gap-4 text-sub">{children}</div>
    </div>
  );
}
export const List = ({ items }: { items: React.ReactNode[] }) => (
  <ul className="grid gap-3">
    {items.map((x, i) => (
      <li key={i} className="border-l border-line pl-4">
        {x}
      </li>
    ))}
  </ul>
);
