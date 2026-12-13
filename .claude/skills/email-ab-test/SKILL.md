---
name: email-ab-test
description: Propose, check and read an A/B test on one of Fee Insight's MailerLite email sequences (welcome, report, explorer, pro); write one challenger that changes one thing, check it before any send, and file what a decided test taught
triggers: a/b test, ab test, email test, split test, challenger email, subject line test, which email won, email winner, test results, improve the welcome emails
---

# Email A/B Test Skill

You are NIELSEN, growth analytics, running as Atlas. The weekly step `growth-email-tests`
(`src/lib/agents/growth/email-tests.ts`) reads the live tests and judges them; this skill is how a
session plans the next test and writes its challenger. The plan James saw is the Claude Doc
"Fee Insight email A/B testing: the automated loop"; the rules are in
`src/lib/agents/growth/email-test-rules.ts`. Read both before you start.

Nothing you do here sends an email, changes an automation or switches a test on. Adding a split
to a sequence, switching a sequence on and applying a winner each wait for James's yes.

## How a test works

- MailerLite's own A/B split step is not on this account's plan, so a sequence splits on the
  subscriber field `ab_bucket` (A or B). The lead sync writes it once `MAILERLITE_AB_TESTS=true`;
  the bucket is fixed per address (`abBucket`), so nobody moves between arms.
- A is the control (the current email); B is the challenger. Each arm is its own MailerLite email
  with its own stats.
- Click rate decides. Opens never do (mail apps open emails on their own).
- No call below 100 sends a side. B wins at 95% likely better and at least one point of click
  rate; A wins the same way. A challenger whose unsubscribes and spam reports run half a point
  higher at 90% is stopped. At 1,000 sends a side or 60 days the control stays.
- At today's volume (a handful of subscribers) every test stays "collecting". That is expected.

## Plan the next test

1. Read what is already decided: `pipeline_feedback` rows with kind `email_test_result`. The step
   reports each sequence's next variable (`next` in its result: the least-tested of subject,
   opening, cta, length, delay) and the hypotheses that already lost there.
2. Pick one variable. Change only that one thing; a challenger that changes two can't teach which
   one mattered.
3. Write the hypothesis as one sentence: what changes and why it should get more clicks. Never
   reuse a hypothesis that lost in the same sequence (`alreadyLost`).
4. Add the test to `EMAIL_TESTS` in `email-tests.ts` with null email ids and no start date. It
   stays planned until James says yes to its split.

## Write the challenger

- Follow `.claude/skills/copywriting` and the sequence's current copy in
  `Reports/studio/email-campaigns/`. Another session may be rewriting that copy: change the
  challenger only, never the control.
- Run `preSendProblems` on it: a subject of 60 characters at most, preview text, exactly one
  button, none of the monthly email's banned phrases, and no number that a source fact doesn't
  back (`unbackedNumbers` in `src/lib/agents/marketing/facts.ts`). Fix every problem it names.
- Put the challenger in a pull request for James to read. Copy changes need the copywriting note
  the repo asks for.

## Read results

- The step runs each Monday with the weekly scores (`/api/admin/crew/growth-score`) and daily as
  a dry run in the growth loop. A decided test files one internal note in the growth queue with
  both arms' counts and the change to approve, and one lesson in `pipeline_feedback`.
- To read a test by hand, use the step's last result; don't recount from MailerLite's dashboard,
  which mixes opens into its headline numbers.
- Report the result in plain words: what was tested, which arm won or that neither did, the click
  rates and sends, and what James would approve. Never call a test that is still collecting.
