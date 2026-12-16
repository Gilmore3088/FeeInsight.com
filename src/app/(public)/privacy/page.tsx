import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { LEGAL_ENTITY_LINE } from "@/lib/constants";
import { LEGAL_LINK, LegalPage, LegalSection, MailLink } from "@/components/public/legal-page";
import { SESSION_COOKIE } from "@/lib/session-cookie";
import { READER_COOKIE } from "@/lib/email/subscription-token";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "Fee Insight privacy policy: what we collect, what Hamilton sends to Anthropic, who can see what, who receives information and how to ask us to delete it.",
};

/** Change with any edit to this page's text. */
const PRIVACY_UPDATED = "December 15, 2026";

const PROVIDERS: readonly { name: string; href: string; what: string }[] = [
  { name: "Vercel", href: "https://vercel.com/legal/privacy-policy", what: "hosts the site and provides analytics and logs" },
  { name: "Supabase", href: "https://supabase.com/privacy", what: "hosts our database" },
  { name: "Cloudflare", href: "https://www.cloudflare.com/privacypolicy/", what: "stores and delivers certain report files" },
  { name: "Stripe", href: "https://stripe.com/privacy", what: "handles payments" },
  { name: "Resend", href: "https://resend.com/legal/privacy-policy", what: "delivers account and report emails" },
  { name: "MailerLite", href: "https://www.mailerlite.com/legal/privacy-policy", what: "manages mailing lists and tailored updates" },
  { name: "Anthropic", href: "https://www.anthropic.com/legal/privacy", what: "processes the Hamilton requests described above" },
];

function Para({ lead, children }: { lead: string; children: ReactNode }) {
  return (
    <p className="mt-3">
      <strong className="text-ink">{lead}</strong> {children}
    </p>
  );
}

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" question="Questions about this policy?" updated={PRIVACY_UPDATED}>
      <p>
        {LEGAL_ENTITY_LINE} runs Fee Insight. This policy explains how we handle personal information on
        feeinsight.com, in the Bank Fee Index and Hamilton, and through our reports and API. Other sites have their
        own policies. Our services aren’t directed to children under 13, and account holders must be at least 18.
      </p>
      <p>
        <strong className="text-ink">We don’t sell personal information or use advertising cookies.</strong> Our
        benchmarks come from published bank and credit union documents and public regulatory data. You can research
        fees without giving us anyone’s bank account details.
      </p>
      <p>
        <strong className="text-ink">Keep customer and member information out of Fee Insight.</strong> Never send
        account numbers, individual transactions, banking passwords, Social Security numbers or customer files
        through Hamilton, forms, uploads or email. Use only figures your institution authorizes you to share.
      </p>
      <p>
        For privacy questions or to report information sent by mistake, email <MailLink />. Tell us when and where
        you sent it without repeating the sensitive details.
      </p>

      <LegalSection title="What happens when you use Hamilton">
        <p>
          We save questions, answers and related sources with your account so you can revisit your work. We also use
          your institution, peer groups, watchlists and saved analyses to tailor comparisons.
        </p>
        <Para lead="AI answers.">
          When Hamilton uses Anthropic to write an answer, we can send your question, excerpts from earlier
          exchanges, the institution you selected or named in your profile, relevant peer data and research
          results. For a price comparison, this can include the fee you’re considering.
        </Para>
        <Para lead="Quality checks.">
          We also keep questions and short answers in service logs. To check accuracy, we may run selected questions
          again. For these tests, we may send your question and the name of the institution you researched to
          Anthropic, even if it already processed your question.
        </Para>
        <Para lead="Spreadsheet previews.">
          When you upload a fee spreadsheet, we read it to create a preview. We keep the file name, type, size and
          preview, including column headings, row labels and figures, even if you never apply them. We don’t save
          the original spreadsheet. Applying a preview saves the figures you select for later analysis. Use
          aggregate totals, such as monthly fee income or the number of waivers, and check the file name and labels
          for personal information before uploading.
        </Para>
      </LegalSection>

      <LegalSection title="What colleagues can see">
        <p>
          Members of an institution’s workspace can see names, work emails, roles, membership dates, pending
          invitations and shared peer groups. Your organization may give us your email address to invite you. On a
          shared API plan, members can see total monthly use and, when more than one person uses the API, call
          counts by name or email.
        </p>
      </LegalSection>

      <LegalSection title="What else we collect and why">
        <Para lead="Accounts and payments.">
          We use your name, email, sign-in details and any institution, role, state or asset range you provide to
          manage access and personalize results. Passwords are stored only as one-way hashes. We may check your work
          email domain against your institution’s website. Stripe processes payments. We keep your billing
          identifiers, purchase history, plan and payment status. We don’t store your card number.
        </Para>
        <Para lead="Requests and reports.">
          We use your contact details, organization, messages, links and files to answer questions, arrange demos
          and deliver reports. We can record which report you requested with your email address even if you don’t
          subscribe to updates.
        </Para>
        <Para lead="Fee sources and corrections.">
          We record the institution, source link, submitted fees, your role, notes, optional email and IP address to
          check submissions, prevent abuse and follow up. We may publish verified fees and source links. Our{" "}
          <Link href="/terms" className={LEGAL_LINK}>Terms</Link> also describe how we may reuse or publish
          submissions, messages and feedback. Send only public material for review.
        </Para>
        <Para lead="Business contacts.">
          We may collect names, job titles and work emails from banks’ and credit unions’ public websites to identify
          people who may find our research useful and contact them about Fee Insight. You can ask us to stop.
        </Para>
        <Para lead="Email.">
          We use your email address, preferences, selected state, institutions you follow and reports you request to
          tailor updates. We and our email providers may record recipients, subject lines, delivery status, opens and
          clicks to manage delivery and measure interest.
        </Para>
      </LegalSection>

      <LegalSection title="Site activity, cookies and browser storage">
        <p>
          We measure page views, report requests and plan selections to improve the site. Vercel Web Analytics
          measures visits without cookies. We may record campaign details, the page where you arrived and the
          referring website, and link them to a form you submit to learn which links led to requests.
        </p>
        <p className="mt-3">
          For security, troubleshooting and usage limits, we log request times, pages, browser details, IP addresses
          or codes derived from them, outcomes and, where relevant, account, organization and API key identifiers.
        </p>
        <Para lead="Cross-site tracking.">
          We don’t track you across unrelated websites or use third parties to do so, whether or not your browser
          sends a Do Not Track signal.
        </Para>
        <Para lead="Sign-in and report cookies.">
          The {SESSION_COOKIE} cookie keeps you signed in for 30 days and can renew as you use the site. The{" "}
          {READER_COOKIE} cookie remembers your confirmed email for up to one year so you can request free reports
          without retyping it. We stop using it when you unsubscribe.
        </Para>
        <Para lead="Browser storage.">
          Your browser holds campaign details until you close the tab. Your theme, page-view markers, pinned
          questions and report selections, including findings and test figures, may remain after sign-out. On a
          shared device, clear site data to remove them. This may sign you out and reset preferences.
        </Para>
      </LegalSection>

      <LegalSection title="Who receives information">
        <p>
          {PROVIDERS.map((p, i) => (
            <span key={p.name}>
              {i > 0 ? " " : ""}
              <a href={p.href} className={LEGAL_LINK} rel="noopener noreferrer">
                {p.name}
              </a>{" "}
              {p.what}.
            </span>
          ))}
        </p>
        <p className="mt-3">
          We may also disclose information with your permission, to meet legal obligations, to protect rights or
          safety, or as part of a merger or sale of our business.
        </p>
        <Para lead="Location and security.">
          We and our providers store and process information in the United States and other countries. MailerLite
          uses storage in the European Union. We encrypt connections, store passwords as one-way hashes and restrict
          database access. If a breach affects you, we’ll notify you as required by law.
        </Para>
      </LegalSection>

      <LegalSection title="How long we keep information">
        <p>
          We keep account details and saved Hamilton conversations while your account is open. We keep requests and
          submissions for follow-up and review until you ask us to remove them. Unsubscribing stops updates. It
          leaves earlier requests intact, and we keep a record of your choice to prevent unwanted email.
        </p>
        <p className="mt-3">
          Closing a preview doesn’t delete it. You can ask us to remove previews, saved figures or business contact
          details. We keep usage, delivery and quality logs as long as needed to investigate problems, enforce limits
          and check answers.
        </p>
      </LegalSection>

      <LegalSection title="How you can manage your information">
        <Para lead="Privacy requests.">
          Email <MailLink /> to see, correct, copy or delete your personal information, or to close your account.
          Tell us which service you used and what you want us to do. We may need to verify your identity. Please
          don’t send credentials or banking records.
        </Para>
        <p className="mt-3">
          We accept requests wherever you live. Within 30 days of your request, we’ll respond and delete any personal
          information you asked us to remove, except records we must keep for billing, tax or legal reasons. If we
          decline a request, you can reply to ask us to review the decision. Local law may give you additional
          rights.
        </p>
        <Para lead="Email and billing.">
          Use the unsubscribe link in an email to stop those updates. To stop all marketing, including sales emails,
          email <MailLink />. Manage alerts, digests and billing from{" "}
          <Link href="/account" className={LEGAL_LINK}>your account</Link>. Canceling a subscription leaves your
          account open. We may still send necessary billing, security and service messages.
        </Para>
      </LegalSection>

      <LegalSection title="Changes to this policy">
        <p>
          We’ll post revisions here and update the date at the top. We’ll email account holders before material
          changes take effect.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
