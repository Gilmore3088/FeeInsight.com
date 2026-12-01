import { DEMO_REQUEST_NAV } from "@/components/nav-items";
import { SITE_NAME } from "@/lib/constants";

const SERIF = { fontFamily: "var(--fi-font-sans)" };

// The report's last section: the same market, kept current in Hamilton (James, 6 Oct 2026).
// No plans or prices on the site (James, 2026-11-30): the reader asks for access on the one
// request form every page links to (#1983).
export function HamiltonClose({ competitors }: { competitors: number; institutionId?: number | null }) {
  return (
    <section className="mt-8 rounded-xl border border-border bg-surface-0 p-6 sm:p-8 print:hidden" aria-labelledby="hamilton-heading">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-brick">Keep it current</p>
      <h2 id="hamilton-heading" className="font-bold mt-2 text-[1.35rem] leading-snug text-ink sm:text-[1.6rem]" style={SERIF}>
        Track this market in Hamilton
      </h2>
      <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink-soft">
        This report is a snapshot. Hamilton, the {SITE_NAME} workspace, keeps these {competitors} competitors on a watchlist
        and shows a competitor&apos;s change once its schedule is re-read.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
        <a href={DEMO_REQUEST_NAV.href} className="fi-btn fi-btn-brick min-h-12 px-6 text-[15px]">
          Request access
        </a>
      </div>
    </section>
  );
}
