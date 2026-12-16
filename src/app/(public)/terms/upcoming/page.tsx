import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_LINK, LegalPage, LegalSection, MailLink, NEXT_TERMS_EFFECTIVE, NEXT_TERMS_UPDATED } from "@/components/public/legal-page";

export const metadata: Metadata = {
  title: `Terms of Service from ${NEXT_TERMS_EFFECTIVE}`,
  description: `The Fee Insight terms of service that take effect on ${NEXT_TERMS_EFFECTIVE}.`,
  // Not the terms in force yet: /terms is the page search should show until they take effect.
  robots: { index: false },
};

/**
 * The revised terms (James's Dec 15 draft), posted ahead of time because the current terms promise
 * account holders 30 days' email before a material change. On the effective date this text moves
 * to /terms and this page goes away.
 */
export default function UpcomingTermsPage() {
  return (
    <LegalPage title="Terms of Service" question="Questions about these terms?" updated={NEXT_TERMS_UPDATED}>
      <p className="rounded border border-border bg-surface-0 px-4 py-3 text-ink">
        These terms take effect on {NEXT_TERMS_EFFECTIVE}. Until then, our{" "}
        <Link href="/terms" className={LEGAL_LINK}>current Terms of Service</Link> apply.
      </p>

      <LegalSection title="1. Who is agreeing to these terms?">
        <div className="space-y-3">
          <p>Fee Insight LLC, a Washington limited liability company (“Fee Insight” or “we”), operates feeinsight.com, the Bank Fee Index, Hamilton, our reports, API and email services. Together these are the “Service.”</p>
          <p>You agree to these terms when you accept them online or sign an order that incorporates them. If you accept for an organization, you confirm you have authority to bind it. An invited user agrees to the rules for their own use. An invitation alone gives no purchasing authority. Sections 6 and 7 explain how visitors can use our public pages without an account.</p>
          <p>A signed agreement or order controls where it conflicts with these terms. Our <Link href="/privacy" className={LEGAL_LINK}>Privacy Policy</Link> explains how we handle personal information.</p>
        </div>
      </LegalSection>

      <LegalSection title="2. What we provide">
        <div className="space-y-3">
          <p>We organize published U.S. bank and credit union fees into research, benchmarks and analysis. Some tools require a paid plan or invitation. We may update the Service. Section 17 explains what happens if we discontinue a paid service.</p>
        </div>
      </LegalSection>

      <LegalSection title="3. Accounts and team access">
        <div className="space-y-3">
          <p>You must be at least 18 to open an account. Keep your profile accurate and use an individual login. Protect your credentials and report suspected misuse to <MailLink />.</p>
          <p>The standard institution plan covers five people, including the owner. Pending, unexpired invitations reserve seats. Workspace members can see names, emails, roles, pending invitations and shared peer groups. Administrators should remove people who no longer need access.</p>
        </div>
      </LegalSection>

      <LegalSection title="4. Paid plans and automatic renewal">
        <div className="space-y-3">
          <p><strong className="text-ink">Your order.</strong> Before you pay, we show the covered organization, price, billing period, features and limits. Standard new plans are annual. Existing monthly subscriptions continue on their stated cycle. Stripe processes payments. An agreed invoice or purchase order may specify other payment arrangements.</p>
          <p><strong className="text-ink">Renewal.</strong> Unless your order says otherwise, your subscription renews automatically for the same period until canceled. You authorize us to charge your payment method at renewal for the disclosed price and applicable taxes. We’ll tell you before a discount ends what you’ll pay next.</p>
          <h3 className="pt-1 text-[14px] font-semibold text-ink">Cancellations, refunds and price changes</h3>
          <p><strong className="text-ink">Canceling.</strong> The payer can stop renewal in the billing section of <Link href="/account" className={LEGAL_LINK}>your account</Link> before the next charge. If you can’t access billing, email <MailLink />. We use the time you submitted the cancellation. Removing a team member or unsubscribing from emails doesn’t cancel a plan.</p>
          <p><strong className="text-ink">First annual payment.</strong> Cancel within 14 days of your first annual payment for a full refund. No separate refund request is needed. Paid access ends when we issue that refund. Otherwise, you keep access through the paid term and we don’t refund unused time, except as section 17 or applicable law provides. The 14-day offer excludes renewals and one-time reports.</p>
          <p><strong className="text-ink">Prices and tiers.</strong> Hamilton pricing uses the covered institution’s total assets in the latest available regulatory filing, or the consultant rate for other organizations. Tell us if the covered organization changes. We’ll email you at least 30 days before a price or tier change takes effect at renewal, with the reason, new amount and how to cancel. Contact us if the classification looks wrong. We won’t reprice a paid period retroactively.</p>
        </div>
      </LegalSection>

      <LegalSection title="5. Commissioned reports">
        <div className="space-y-3">
          <p><strong className="text-ink">Ordering.</strong> A commissioned report is a one-time purchase. We confirm the institution, peer group, price, format and delivery timing with you before you commit. If we cannot verify fees for at least 10 comparable institutions in the agreed group, we won’t charge you. We may require broader coverage. The number of peers varies by fee.</p>
          <p><strong className="text-ink">Payment and delivery.</strong> Standard payment links last 60 days. Pay by card or, where offered, by invoice due within 30 days. After payment clears, we provide a private report link. If it isn’t available immediately, we’ll email it within one business day unless we agreed on another delivery date.</p>
          <p>Each report link expires 90 days after issue. A report may show current figures each time you open it or a snapshot from a stated date. Print to PDF or export a CSV where available. Date your copy for your records. We supply a separate fixed PDF when the order calls for one. We’ll return duplicate payments and refund you if we cannot deliver the agreed report. A full refund closes the link.</p>
        </div>
      </LegalSection>

      <LegalSection title="6. How you may use reports and data">
        <div className="space-y-3">
          <p><strong className="text-ink">Public research.</strong> You may read public pages and share links. For personal or noncommercial use, you may quote short excerpts or individual figures with credit to the Bank Fee Index and a link to the source page. These terms preserve rights you have under applicable law.</p>
          <p><strong className="text-ink">Paid plans.</strong> Authorized users may analyze data and include results in their organization’s internal research, presentations and board or committee materials. Keep any required source credits. You may retain completed reports and internal materials for those purposes after the subscription ends.</p>
          <p><strong className="text-ink">Commissioned reports.</strong> The named purchasing institution may retain and use its paid report and permitted exports internally, including in board materials. Keep private links within the authorized group. Anyone with the link may be able to open it.</p>
          <p><strong className="text-ink">Consultants.</strong> A consultant plan lets you research multiple institutions. Sharing Fee Insight data or reports with clients requires written permission specifying the clients, deliverables and permitted use. Your own independent conclusions remain yours.</p>
          <p><strong className="text-ink">Other uses.</strong> Unless a written license allows it, don’t resell, redistribute or republish our datasets, offer a competing feed built from them, or use them to train models. You may provide relevant materials to regulators as legally required and to professional advisers and auditors bound by confidentiality for your internal review.</p>
        </div>
      </LegalSection>

      <LegalSection title="7. Automated access and exports">
        <div className="space-y-3">
          <p>Use the documented API and export tools within your plan. You may keep authorized internal copies current within those limits. When API access ends, stop syncing and using the feed. You may keep completed work and records needed for audit or legal obligations.</p>
          <p>Other automated extraction or bulk downloading requires written permission. Search engines and AI assistants may crawl public pages as allowed by our <a href="/robots.txt" className={LEGAL_LINK}>crawler instructions</a> to display search results and answers with source links. This permission excludes private pages, bulk republication and model training.</p>
          <p>No plan or crawler permission allows you to bypass access controls, evade rate limits, disguise automated traffic or disrupt the Service. Contact <MailLink /> for broader rights.</p>
        </div>
      </LegalSection>

      <LegalSection title="8. API keys and optional integrations">
        <div className="space-y-3">
          <p>Each user must use their own key. Treat a connector link containing a key like a password. Use it only in a private integration approved by your organization. Keep keys out of shared files, public code, browser scripts and logs. Turn off or replace an exposed key from <Link href="/account" className={LEGAL_LINK}>your account</Link> and notify us promptly.</p>
          <p>Your plan and the <Link href="/api-docs" className={LEGAL_LINK}>API documentation</Link> describe limits by time, institution and dataset. On standard Hamilton API plans, users and integrations share a monthly allowance. When more than one person uses the API, members may see call counts by name or email. At the monthly limit, calls pause until the first day of the next month, in UTC, without overage charges. Hamilton remains available subject to its own limits.</p>
          <p>If you connect an outside tool such as Claude, you authorize it to request data available to your key, including saved institution and peer group settings. Its terms govern how it handles information it receives. Disconnect it and revoke the key to stop future access through that key.</p>
        </div>
      </LegalSection>

      <LegalSection title="9. Hamilton and AI-assisted research">
        <div className="space-y-3">
          <p>Hamilton uses research tools and AI models, currently from Anthropic. To generate an answer, we may send your question, prior conversation excerpts, institution, peer group, research results and pricing scenarios to the model provider.</p>
          <p>We save questions and answers with your account and keep service logs. To check accuracy, we may run selected questions again, including through Anthropic, to the extent permitted by our agreement with you and our Privacy Policy. Connecting a third-party tool under section 8 is a separate choice.</p>
          <p><strong className="text-ink">Verify the results.</strong> Answers and citations can be inaccurate or incomplete. Check original sources, dates and assumptions before acting. A price scenario illustrates how a choice compares with other published fees. You decide what to charge.</p>
          <p><strong className="text-ink">Usage limits.</strong> The standard consultant allowance is 10 Hamilton reports per calendar month. Your order states whether users share this allowance or have individual limits. It resets on the first day of the month in UTC. A higher plan requires your approval. Contact us if a failed generation used your allowance so we can restore the credit.</p>
        </div>
      </LegalSection>

      <LegalSection title="10. Your information and public submissions">
        <div className="space-y-3">
          <p><strong className="text-ink">Your work.</strong> You retain your rights in the material you supply. You authorize us and our providers to process your questions, files, assumptions and messages to provide, support, secure and check the Service as described in sections 8 and 9 and our Privacy Policy. We may also process them as required by law.</p>
          <p><strong className="text-ink">Private material.</strong> We treat nonpublic workspace content and support correspondence as confidential. We limit access to authorized users, staff and providers who need it for those purposes. We won’t publish private inputs or put your nonpublic figures into other customers’ benchmarks. Use only information you have authority to share for the processing described here.</p>
          <p><strong className="text-ink">Uploads.</strong> Use aggregate figures only. Exclude customer and member records, account numbers, credentials, individual transactions and other identifying details, including in file names and labels. The spreadsheet tool stores file details and a preview even if you never apply it. It does not save the original spreadsheet.</p>
          <p><strong className="text-ink">Public contributions.</strong> If you deliberately submit a public fee source or correction for publication, you give us nonexclusive, worldwide, royalty-free permission to verify, edit, publish and maintain it in our research. We may use voluntary product suggestions without payment. This permission does not cover private messages or contact details.</p>
        </div>
      </LegalSection>

      <LegalSection title="11. Responsible use and independent pricing">
        <div className="space-y-3">
          <p>Do not use Fee Insight to coordinate prices, exchange nonpublic pricing plans with competitors or reach agreements about fees. Each institution must make its own decisions independently.</p>
          <p>Do not access other people’s accounts without permission, disrupt or reverse-engineer the Service except as law permits, upload malicious code, submit knowingly false information, harass others, misrepresent a source or use the Service unlawfully.</p>
        </div>
      </LegalSection>

      <LegalSection title="12. Ownership and trademarks">
        <div className="space-y-3">
          <p>We own or license the software, original analysis, charts, design and protectable selection and arrangement of our data. Individual public fee amounts remain facts you can obtain independently.</p>
          <p>Fee Insight, Bank Fee Index and Hamilton are our marks. Other names and marks belong to their owners. Listing an institution implies no endorsement or affiliation. Do not imply our endorsement without written permission.</p>
        </div>
      </LegalSection>

      <LegalSection title="13. Accuracy and professional advice">
        <div className="space-y-3">
          <p>A source date shows when we read a document. Fees may change or depend on eligibility, waivers and account type. Benchmarks reflect the institutions covered. Verify terms with the institution. See our <Link href="/data-disclaimer" className={LEGAL_LINK}>Data Disclaimer</Link> or <Link href="/submit-fees" className={LEGAL_LINK}>report an error</Link>.</p>
          <p>The Service provides research. It does not provide financial, investment, tax, legal or compliance advice or recommend a product, institution or price.</p>
        </div>
      </LegalSection>

      <LegalSection title="14. Warranties">
        <div className="space-y-3">
          <p>Except for express commitments in these terms or an agreed order, we provide the Service as available and as is. To the extent permitted by law, we disclaim implied warranties of merchantability, fitness for a particular purpose and noninfringement. We cannot guarantee error-free or uninterrupted access.</p>
        </div>
      </LegalSection>

      <LegalSection title="15. Limits on liability">
        <div className="space-y-3">
          <p>To the extent law permits, Fee Insight is not liable for indirect, incidental, special, consequential or punitive damages or lost profits, revenue or data. Our total liability for claims arising from the Service is limited to the greater of $100 or the amount you paid us in the 12 months before the first claim.</p>
          <p>These limits do not reduce promised refunds or exclude liability for fraud, gross negligence, willful misconduct or anything the law does not allow us to limit.</p>
        </div>
      </LegalSection>

      <LegalSection title="16. Third-party claims against Fee Insight">
        <div className="space-y-3">
          <p>If you are an organization, you will cover third-party damages and reasonable legal costs to the extent caused by your unlawful redistribution of our data or submission of material that infringes another person’s rights. This obligation excludes losses caused by us and does not apply to individuals acting for personal purposes.</p>
          <p>We will notify you promptly and cooperate. You may control the defense with qualified counsel. Neither party may accept a settlement imposing liability, costs or an admission on the other without its written consent.</p>
        </div>
      </LegalSection>

      <LegalSection title="17. Suspension, cancellation and account closure">
        <div className="space-y-3">
          <p>We may restrict the affected account, key or feature immediately to prevent harm, comply with law or address serious misuse. Where reasonably possible, we will explain the problem and allow you to correct it before suspending access. We may end access for serious, repeated or unresolved breaches.</p>
          <p>If a subscription payment fails and the plan is past due, we allow seven days for payment retries before paid access may pause. Contact <MailLink /> to dispute a restriction or get help with payment.</p>
          <p><strong className="text-ink">When a subscription ends,</strong> paid tools and API access end. With an open account in good standing, you can still view and download your saved Hamilton reports from <Link href="/account/reports" className={LEGAL_LINK}>Your reports</Link>. Commissioned reports follow section 5. If we discontinue a prepaid service without a comparable replacement, we’ll refund the unused portion of the prepaid term.</p>
          <p><strong className="text-ink">To close your account,</strong> email us. Save any records you need first. Tell us if you manage a team so we can arrange a transfer or cancellation. Closing your individual account does not cancel another person’s subscription. For deletion of personal information, see our Privacy Policy.</p>
          <p>Accrued payment and refund obligations, permitted use of retained materials, confidentiality, ownership, restrictions on reuse and sections 14, 15, 16 and 18 continue as applicable after access ends.</p>
        </div>
      </LegalSection>

      <LegalSection title="18. Governing law and disputes">
        <div className="space-y-3">
          <p>Washington law governs, without regard to conflict-of-law rules. Before filing a claim, email <MailLink /> and allow 30 days for resolution. Either party may act sooner to seek urgent relief or preserve a legal deadline. The parties agree to state or federal courts in Washington, except where mandatory law gives you other rights or a different forum.</p>
        </div>
      </LegalSection>

      <LegalSection title="19. Changes and contact">
        <div className="space-y-3">
          <p>We’ll post updated terms with an effective date and email account holders at least 30 days before material changes take effect. We’ll request fresh acceptance when required. Changes apply prospectively and do not override a signed agreement. If you disagree, you can decline new terms and stop renewal. Your existing paid term remains governed by the terms you accepted unless you agree otherwise or a change is required by law.</p>
          <p>Questions about these terms? Email <MailLink />.</p>
        </div>
      </LegalSection>

    </LegalPage>
  );
}
