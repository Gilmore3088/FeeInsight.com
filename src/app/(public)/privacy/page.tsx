import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_ENTITY_LINE } from "@/lib/constants";
import { LEGAL_LINK, LegalList, LegalPage, LegalSection, MailLink } from "@/components/public/legal-page";
import { SESSION_COOKIE } from "@/lib/session-cookie";
import { READER_COOKIE } from "@/lib/email/subscription-token";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "Fee Insight privacy policy: what we collect, how we use it, who we share it with, and your choices.",
};

const TH = "border-b border-border py-2 pr-4 text-left font-semibold text-ink";
const TD = "border-b border-border py-2 pr-4 align-top";

const COOKIES: readonly { name: string; what: string; howLong: string }[] = [
  { name: `${SESSION_COOKIE} cookie`, what: "Keeps you signed in", howLong: "30 days" },
  {
    name: `${READER_COOKIE} cookie`,
    what: "Remembers the email you confirmed for updates, so the free report form doesn’t ask again",
    howLong: "1 year, or until you unsubscribe",
  },
  {
    name: "Browser storage (not a cookie)",
    what: "Your light or dark setting, pinned Hamilton questions, reports you added to a list, and a marker so one visit to a page isn’t counted twice",
    howLong: "Until you clear it",
  },
];

const PROVIDERS: readonly { name: string; what: string }[] = [
  { name: "Vercel", what: "Hosting, page analytics and server logs" },
  { name: "Supabase", what: "Our database" },
  { name: "Stripe", what: "Payments" },
  { name: "Resend", what: "Account and report emails" },
  { name: "MailerLite", what: "Our mailing list" },
  { name: "Anthropic", what: "Producing Hamilton’s answers: your questions are sent to Anthropic for that purpose" },
];

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" question="Questions about this policy?">
      <p>
        {LEGAL_ENTITY_LINE} runs feeinsight.com, bankfeeindex.com, the Bank Fee Index and Hamilton, and is
        responsible for the personal information this policy describes. It doesn’t cover other sites we link to.
      </p>

      <LegalSection title="The short version">
        <LegalList>
          <li>We collect what you give us and basic information about how the site is used.</li>
          <li>We use it to run Fee Insight, answer you and send what you asked for.</li>
          <li>
            We don’t sell your personal information, and we don’t use advertising cookies or cross-site tracking.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="What we collect">
        <LegalList>
          <li>
            <strong>Account:</strong> your name, email address and password (stored only as a one-way hash), and
            optionally your institution, role, state and asset size.
          </li>
          <li>
            <strong>Hamilton:</strong> the questions you ask Hamilton and its answers, saved with your account so
            you can see your history.
          </li>
          <li>
            <strong>Forms:</strong> when you ask for a report or a demo, send a message or submit a fee source, we
            keep what you enter, such as your name, email, institution, role, the details of your request and any
            file or link you send.
          </li>
          <li>
            <strong>Email list:</strong> your email address and choices. Our email providers may record whether an
            email was opened or a link clicked.
          </li>
          <li>
            <strong>Payments:</strong> Stripe handles payments. We keep your Stripe customer ID, your plan and its
            payment status, never your card number.
          </li>
          <li>
            <strong>Usage:</strong> pages viewed and features used, recorded by our own event tracking and by
            Vercel Analytics. Our hosting provider also keeps server logs, including IP address, browser type and
            time, for security and fixing problems.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="Cookies and storage in your browser">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr>
                <th className={TH}>Name</th>
                <th className={TH}>What it does</th>
                <th className={TH}>How long</th>
              </tr>
            </thead>
            <tbody>
              {COOKIES.map((c) => (
                <tr key={c.name}>
                  <td className={`${TD} font-medium text-ink`}>{c.name}</td>
                  <td className={TD}>{c.what}</td>
                  <td className={TD}>{c.howLong}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3">
          Vercel Analytics counts visits in total without cookies. We don’t use advertising cookies or
          cross-site tracking.
        </p>
      </LegalSection>

      <LegalSection title="How we use it">
        <LegalList>
          <li>Run the Bank Fee Index and Hamilton and keep them working and secure</li>
          <li>Tailor benchmarks to the institution you tell us about</li>
          <li>Answer your messages and deliver reports you asked for</li>
          <li>Process payments and manage your account</li>
          <li>Send service emails (sign-in, billing, security) and, if you subscribed, updates</li>
          <li>Understand how the site is used so we can improve it</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="Who we share it with">
        <p>
          We share personal information only with providers that help us run the Service, and only as much as
          each needs:
        </p>
        <ul className="list-disc pl-6 space-y-1.5 mt-2">
          {PROVIDERS.map((p) => (
            <li key={p.name}>
              <strong>{p.name}:</strong> {p.what}
            </li>
          ))}
        </ul>
        <p className="mt-3">
          Each provider has its own privacy policy. We may also share information when the law requires it, to
          protect our rights or someone’s safety, or as part of a sale or merger of the business. Otherwise we
          share it only with your permission.
        </p>
      </LegalSection>

      <LegalSection title="Where it is kept">
        <p>Our providers store data in the United States.</p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <LegalList>
          <li>Account details and saved Hamilton conversations: while your account is open.</li>
          <li>Form submissions and mailing list entries: until you ask us to remove them or you unsubscribe.</li>
          <li>
            When you ask us to delete your information, we do it within 30 days, except records we must keep for
            billing, tax or legal reasons.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="Security">
        <p>
          We protect your information with standard measures: passwords are hashed, connections are encrypted,
          and access to our database is limited. Card payments are handled entirely by Stripe. No system is
          perfectly secure. If a breach affects your information, we will tell you as the law requires.
        </p>
      </LegalSection>

      <LegalSection title="Your choices and rights">
        <LegalList>
          <li>
            Ask to see, correct, delete or get a copy of your personal information by emailing <MailLink />. We
            reply within 30 days.
          </li>
          <li>
            Unsubscribe from updates with the link in any marketing email, or on the{" "}
            <Link href="/email-preferences" className={LEGAL_LINK}>email preferences page</Link>.
          </li>
          <li>Close your account at any time.</li>
        </LegalList>
        <p className="mt-3">Some states give you more rights. We honor these requests wherever you live.</p>
      </LegalSection>

      <LegalSection title="Our fee data">
        <p>
          The fee data we publish is about institutions, not people. It comes from documents institutions
          publish and from public regulatory data.
        </p>
      </LegalSection>

      <LegalSection title="Children">
        <p>
          Fee Insight is for people working in or researching banking and personal finance. It isn’t directed at
          children under 13, and accounts are for people 18 or older.
        </p>
      </LegalSection>

      <LegalSection title="Changes to this policy">
        <p>
          If we make a material change, we email account holders before it takes effect and update the date at
          the top.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
