import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_LINK, LegalList, LegalPage, LegalSection, MailLink } from "@/components/public/legal-page";

export const metadata: Metadata = {
  title: "Data Disclaimer",
  description:
    "Where Bank Fee Index fee data comes from, why a fee can be wrong, what the data is not, and how to report an error.",
};

export default function DataDisclaimerPage() {
  return (
    <LegalPage title="Data Disclaimer" question="Questions about our data?">
      <p>
        The Bank Fee Index and Hamilton show fees that US banks and credit unions publish. We work hard to get
        them right, but the data can be wrong or out of date. Check a fee with the institution before you rely
        on it.
      </p>

      <LegalSection title="Where the data comes from">
        <p>
          We read each institution’s own published fee schedules and web pages. We add public government and
          regulatory data for context, such as an institution’s size. We are not affiliated with any institution
          we cover, and institutions don’t pay to be listed.
        </p>
      </LegalSection>

      <LegalSection title="How we collect it">
        <p>
          Automated software, including AI models, finds the documents, reads them and records the fees.
          Automated checks and comparisons against hand-checked samples test the results. Our{" "}
          <Link href="/methodology" className={LEGAL_LINK}>methodology page</Link> explains how.
        </p>
      </LegalSection>

      <LegalSection title="Why a fee can be wrong">
        <LegalList>
          <li>The institution changed the fee after we read its document.</li>
          <li>The document itself was out of date, unclear or incomplete.</li>
          <li>We misread the document.</li>
          <li>The fee depends on the account, the state, a waiver or a condition we didn’t capture.</li>
          <li>A promotion or a negotiated price applies to you.</li>
        </LegalList>
        <p className="mt-2">
          Your account agreement and the institution’s current fee schedule decide what you actually pay.
        </p>
      </LegalSection>

      <LegalSection title="Dates">
        <p>
          Where a page shows a date such as “Read on”, it is when we read the source document. It is not a
          promise that the fee is still current.
        </p>
      </LegalSection>

      <LegalSection title="Averages, medians and indexes">
        <p>
          These are calculated from the institutions we cover at the time. They don’t cover every institution in
          the market. They can change as we add institutions, and a figure based on a small group is less
          reliable.
        </p>
      </LegalSection>

      <LegalSection title="Hamilton’s answers">
        <p>
          Hamilton uses AI to answer questions. Its answers can be wrong even when they cite a source, so check
          them against the source documents before you make a decision.
        </p>
      </LegalSection>

      <LegalSection title="Not advice">
        <p>
          Nothing on Fee Insight is financial, legal, tax, investment or compliance advice, or a recommendation
          to open, keep or close any account. If you are setting or reviewing your own institution’s fees, check
          compliance questions with your own advisers.
        </p>
      </LegalSection>

      <LegalSection title="Names and trademarks">
        <p>
          Institution names and trademarks belong to their owners. We use them only to say which institution a
          fee belongs to. Their use doesn’t mean the institution endorses us.
        </p>
      </LegalSection>

      <LegalSection title="Report an error">
        <p>If you see a wrong fee, or you work at an institution we cover:</p>
        <ul className="list-disc pl-6 space-y-1.5 mt-2">
          <li>
            email <MailLink /> with the institution, the fee, what is wrong and a link to the current fee
            schedule, or
          </li>
          <li>
            send us the current schedule on the{" "}
            <Link href="/submit-fees" prefetch={false} className={LEGAL_LINK}>submit a fee source</Link> page.
          </li>
        </ul>
        <p className="mt-2">We check every report against the source and correct or remove the fee if it is wrong.</p>
      </LegalSection>

      <LegalSection title="No warranty">
        <p>
          The data is provided “as is”, without any warranty. Sections 14 and 15 of our{" "}
          <Link href="/terms" className={LEGAL_LINK}>Terms of Service</Link> apply.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
