import type { ReactNode } from "react";
import { PAGE_HEADER } from "@/components/public/page-header";
import { CONTACT_EMAIL } from "@/lib/constants";

/** The date each legal page shows as "Last updated". Change it with any edit to that page's text. */
export const LEGAL_PAGES_UPDATED = "December 13, 2026";

/**
 * The revised terms at /terms/upcoming. The current terms promise account holders 30 days' email
 * before a material change, so the notice has to go out by January 2, 2027 for this date to hold.
 */
export const NEXT_TERMS_EFFECTIVE = "February 1, 2027";
export const NEXT_TERMS_UPDATED = "December 16, 2026";
export const NEXT_TERMS_PATH = "/terms/upcoming";

const SANS = { fontFamily: "var(--fi-font-sans)" } as const;

/** The shared frame of /terms, /privacy and /data-disclaimer: title, date, body, contact line. */
export function LegalPage({
  title,
  question,
  updated = LEGAL_PAGES_UPDATED,
  children,
}: {
  title: string;
  question: string;
  /** A page whose text changed after the others shows its own date. */
  updated?: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-3xl px-6 py-14">
      <header className={PAGE_HEADER}>
        <h1
          className="font-extrabold text-[1.75rem] sm:text-[2.25rem] leading-[1.12] tracking-[-0.02em] text-ink"
          style={SANS}
        >
          {title}
        </h1>
        <p className="mt-2 text-[13px] text-ink-muted">Last updated: {updated}</p>
      </header>

      <div className="mt-8 space-y-6 text-[14px] leading-relaxed text-ink-soft">
        {children}
        <div className="pt-4 border-t border-border">
          <p className="text-[13px] text-ink-muted">
            {question} Contact us at <MailLink />
          </p>
        </div>
      </div>
    </div>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-[16px] font-bold text-ink mb-2" style={SANS}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export function LegalList({ children }: { children: ReactNode }) {
  return <ul className="list-disc pl-6 space-y-1.5">{children}</ul>;
}

export function MailLink() {
  return (
    <a href={`mailto:${CONTACT_EMAIL}`} className="text-brick hover:underline">
      {CONTACT_EMAIL}
    </a>
  );
}

export const LEGAL_LINK = "text-brick hover:underline";
