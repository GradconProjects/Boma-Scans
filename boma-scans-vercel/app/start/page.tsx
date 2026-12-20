import Link from "next/link";
import { redirect } from "next/navigation";
import { getOwnerUser } from "@/app/server/owner-auth";

/** After sign-in: choose between the Scanner and Whale System 2. */
export default async function StartPage() {
  const owner = await getOwnerUser();
  if (!owner) redirect("/login");
  return (
    <main className="mx-auto flex min-h-[80vh] max-w-3xl flex-col justify-center px-4 py-10 text-slate-100">
      <p className="text-xs font-bold uppercase tracking-widest text-cyan-200">Boma Main Scan</p>
      <h1 className="mt-2 text-3xl font-bold text-white">Where to?</h1>
      <p className="mt-2 text-slate-400">Your Boma Main Scan v1.5 scanner and Whale System 2 work together: when the scanner finds a qualified trade, Whale System 2 analyses it first and fires the Telegram signal.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <Link href="/" className="rounded-3xl border border-cyan-300/30 bg-cyan-300/[0.06] p-6 transition hover:bg-cyan-300/[0.12]">
          <p className="text-2xl">📡</p>
          <h2 className="mt-2 text-xl font-semibold text-white">Boma Scanner</h2>
          <p className="mt-2 text-sm leading-6 text-slate-300">Boma Main Scan v1.5 scanner on Bybit USDT perpetuals: qualified long and short setups with entry, stop, five targets, sizing, and signal cards.</p>
        </Link>
        <Link href="/whales-2" className="rounded-3xl border border-fuchsia-300/30 bg-fuchsia-300/[0.06] p-6 transition hover:bg-fuchsia-300/[0.12]">
          <p className="text-2xl">🐋²</p>
          <h2 className="mt-2 text-xl font-semibold text-white">Whale System 2</h2>
          <p className="mt-2 text-sm leading-6 text-slate-300">Analyses every qualified scanner trade first with separate scores for direction, entry timing, exhaustion, data quality, and calibrated rating, then sends the Telegram signal.</p>
        </Link>
      </div>
    </main>
  );
}
