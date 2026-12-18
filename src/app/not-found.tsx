import Link from "next/link";

export const metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="wrap page">
      <h1>This page does not exist</h1>
      <p className="lede">The address may be mistyped, or the page has moved.</p>
      <Link href="/" className="btn btn-black mt-10">
        Back to the start
      </Link>
    </div>
  );
}
