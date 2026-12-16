import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_ENTITY_LINE, LEGAL_ENTITY_NAME, LEGAL_ENTITY_STATE, REPORT_OFFER } from "@/lib/constants";
import {
  LEGAL_LINK,
  LegalList,
  LegalPage,
  LegalSection,
  MailLink,
  NEXT_TERMS_EFFECTIVE,
  NEXT_TERMS_PATH,
} from "@/components/public/legal-page";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Fee Insight terms of service: accounts, paid plans, reports, data use, automated access, AI answers and liability.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" question="Questions about these terms?">
      <p className="rounded border border-border bg-surface-0 px-4 py-3 text-ink">
        We’ve revised these terms. The{" "}
        <Link href={NEXT_TERMS_PATH} className={LEGAL_LINK}>new Terms of Service</Link> take effect on{" "}
        {NEXT_TERMS_EFFECTIVE}. The terms below apply until then.
      </p>

      <LegalSection title="1. Who we are and what these terms cover">
        <p>
          Fee Insight is run by {LEGAL_ENTITY_LINE} (“Fee Insight”, “we” or “us”). These terms cover
          feeinsight.com, the Bank Fee Index, Hamilton, our reports, our API and our emails
          (together, “the Service”). By using the Service you agree to these terms. If you use it for an
          organization, you confirm that you can agree for that organization, and “you” includes it.
        </p>
      </LegalSection>

      <LegalSection title="2. What the Service is">
        <p>
          We collect the fees that US banks and credit unions publish and turn them into searchable data,
          benchmarks, reports and analysis. Much of the Bank Fee Index is free to read. Hamilton and some
          reports need an account, an invitation or a paid plan. We may add, change or remove features at
          any time.
        </p>
      </LegalSection>

      <LegalSection title="3. Accounts">
        <p>
          You must be 18 or older to create an account. Give us accurate details and keep them current.
          Keep your password private: you are responsible for what happens under your account. If you
          think someone else has used it, tell us right away at <MailLink />.
        </p>
      </LegalSection>

      <LegalSection title="4. Paid plans">
        <LegalList>
          <li>Before you pay, we show or agree with you the price, what is included and how long the plan runs.</li>
          <li>
            Subscriptions renew automatically at the end of each term until you cancel. You can cancel at
            any time from your account’s billing page, and your access continues until the end of the term
            you paid for.
          </li>
          <li>
            If you cancel within 14 days of your first annual payment, we refund it in full. Otherwise we
            don’t refund the unused part of a term, except where the law requires it.
          </li>
          <li>
            Hamilton is priced by the total assets of the bank or credit union the plan covers, or at the
            consultant rate for organizations that are not a bank or credit union. If the plan is used for a
            different or larger organization than the one chosen at checkout, we may move it to the right
            tier. We will email you first, and the new price starts at the next billing period.
          </li>
          <li>We may change prices with 30 days’ notice by email. A new price starts at your next term.</li>
          <li>Stripe processes our payments, and Stripe’s own terms apply to the payment.</li>
          <li>If you sign a separate agreement or order form with us, it wins over these terms where the two differ.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="5. Commissioned reports">
        <LegalList>
          <li>
            A commissioned report (for example the {REPORT_OFFER.name}) is a one-time purchase at the price
            agreed when you order it.
          </li>
          <li>
            We confirm the peer group, the price and the delivery date with you before any work starts. We
            deliver the report as a PDF.
          </li>
          <li>
            If we can’t find at least 10 comparable institutions with verified fees for your peer group, we
            tell you and there is no charge.
          </li>
          <li>
            A report is licensed to the institution that bought it for internal use, including board and
            committee materials. Sharing it outside your institution or reselling it needs a separate
            agreement.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="6. Using our data">
        <LegalList>
          <li>
            <strong>Free use:</strong> you may read Bank Fee Index pages and quote or share small amounts of
            the data for personal or non-commercial use, with credit to “Bank Fee Index” and a link to the page.
          </li>
          <li>
            <strong>Paid use:</strong> a paid plan lets you use the data inside your organization, including in
            internal reports, presentations and board materials.
          </li>
          <li>
            <strong>Needs a written agreement:</strong> redistributing or reselling the data, downloading it in
            bulk, or using it to build a database or product that offers bank or credit union fee data to others.
          </li>
        </LegalList>
        <p className="mt-2">
          The fee amounts come from institutions’ own public documents. Our rights cover how we collect,
          check, organize and present them, and our own text, charts, software and design.
        </p>
      </LegalSection>

      <LegalSection title="7. Automated access and bulk data">
        <p>
          Unless you have a written agreement with us or are using the API within your plan (section 8), you
          agree, whether or not you are signed in, not to:
        </p>
        <ul className="list-disc pl-6 space-y-1.5 mt-2">
          <li>
            use scrapers, crawlers, bots, headless browsers or rotating proxies to copy or bulk-download data
            from the Service;
          </li>
          <li>
            get around rate limits, CAPTCHAs, IP blocks or other access controls, disguise automated traffic
            as a person, or send requests at a volume that burdens the Service.
          </li>
        </ul>
        <p className="mt-2">
          Search engines and AI assistants that follow our robots.txt may crawl the Service to show our pages
          in search results and answers. We may block, rate-limit or suspend any access that we believe breaks
          this section. For bulk data or a data license, email <MailLink />.
        </p>
      </LegalSection>

      <LegalSection title="8. API">
        <p>
          API access is subject to the rate limits of your plan. API keys belong to the account they were
          issued to: don’t share them or put them in code that runs in a browser. We may revoke API access if
          it is used against these terms.
        </p>
      </LegalSection>

      <LegalSection title="9. Hamilton and other AI features">
        <p>
          Hamilton uses AI models, currently from Anthropic, to answer questions about fee data. AI answers
          can be wrong, incomplete or out of date, even when they cite a source. Check an answer against its
          source documents before you rely on it for a decision. Don’t enter confidential information you
          aren’t allowed to share, such as your customers’ personal information. We save your questions and
          Hamilton’s answers with your account, as our{" "}
          <Link href="/privacy" className={LEGAL_LINK}>Privacy Policy</Link> describes.
        </p>
      </LegalSection>

      <LegalSection title="10. What you send us">
        <p>
          When you send us a fee schedule, a correction, a message or feedback, you confirm that you have the
          right to send it. You let us use, copy, publish and adapt it to run and improve the Service, without
          payment to you. Don’t send us anything confidential.
        </p>
      </LegalSection>

      <LegalSection title="11. Acceptable use">
        <p>You agree not to:</p>
        <ul className="list-disc pl-6 space-y-1.5 mt-2">
          <li>try to break into, reverse-engineer or disrupt the Service, or upload malicious code;</li>
          <li>use the Service to harass, defame or mislead anyone, including any financial institution;</li>
          <li>send us information you know to be false;</li>
          <li>resell or redistribute data except as section 6 allows;</li>
          <li>break any law in using the Service.</li>
        </ul>
      </LegalSection>

      <LegalSection title="12. Our names and other institutions’ names">
        <p>
          Fee Insight, Bank Fee Index and Hamilton, and their logos, are trademarks of {LEGAL_ENTITY_NAME}. You
          may not use them in a way that suggests we endorse you without our written permission. The names and
          trademarks of banks and credit unions belong to them. We use them only to say which institution a fee
          belongs to. We are not affiliated with, or endorsed by, any institution we cover.
        </p>
      </LegalSection>

      <LegalSection title="13. Accuracy and no advice">
        <p>
          Fee data can be wrong or out of date. Nothing in the Service is financial, legal, tax or compliance
          advice, or a recommendation of any institution or product. Our{" "}
          <Link href="/data-disclaimer" className={LEGAL_LINK}>Data Disclaimer</Link> explains this in more
          detail and tells you how to report an error.
        </p>
      </LegalSection>

      <LegalSection title="14. The Service is provided “as is”">
        <p>
          To the fullest extent the law allows, we provide the Service and all data “as is” and “as
          available”, without warranties of any kind, express or implied. That includes warranties of
          accuracy, merchantability, fitness for a particular purpose and non-infringement. We don’t promise
          that the Service will be uninterrupted or free of errors.
        </p>
      </LegalSection>

      <LegalSection title="15. Limits on our liability">
        <p>
          To the fullest extent the law allows, we are not liable for indirect, incidental, special,
          consequential or punitive damages, or for lost profits, revenue or data, arising from your use of the
          Service. Our total liability for any claim is limited to the greater of what you paid us for the
          Service in the 12 months before the claim, or $100. Some places don’t allow some of these limits;
          there, they apply as far as the law allows.
        </p>
      </LegalSection>

      <LegalSection title="16. Your responsibility for claims">
        <p>
          You agree to cover our losses and reasonable legal costs from claims by others that arise from your
          breaking these terms or misusing the data.
        </p>
      </LegalSection>

      <LegalSection title="17. Suspending or ending access">
        <p>
          We may suspend or end your access at any time if you break these terms, with or without notice. You
          may stop using the Service and close your account at any time. Sections 6, 7, 10 and 12 to 18
          continue after access ends, including after any block or suspension.
        </p>
      </LegalSection>

      <LegalSection title="18. Governing law and disputes">
        <p>
          {LEGAL_ENTITY_STATE} law governs these terms, without regard to its conflict-of-law rules. Before
          filing a claim, email us at <MailLink /> and give us 30 days to try to resolve it. Any dispute will
          be heard in the state or federal courts located in {LEGAL_ENTITY_STATE}, and you agree to their
          jurisdiction.
        </p>
      </LegalSection>

      <LegalSection title="19. Changes to these terms">
        <p>
          We may change these terms. For a material change, we email account holders at least 30 days before
          it takes effect and update the date at the top. If you keep using the Service after a change takes
          effect, the new terms apply.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
