import Link from "next/link";
import type { User } from "@/lib/auth";
import { ManageBillingButton } from "./manage-billing-button";
import { isInPaymentGrace } from "@/lib/access";
import { utilityButton } from "@/components/utility/form-style";

/**
 * Says why Pro is not active when a subscription has lapsed. Without it a past-due or
 * cancelled subscriber saw the free upsell with no explanation. Staff accounts never
 * depend on a subscription and never see it.
 */
export function SubscriptionStatusNotice({ user }: { user: Pick<User, "role" | "subscription_status" | "stripe_customer_id" | "past_due_since"> }) {
  if (user.role === "admin" || user.role === "analyst") return null;

  if (user.subscription_status === "past_due") {
    return (
      <div role="status" className="mb-8 rounded-xl border border-brick/30 bg-brick-tint/40 p-5 text-ink shadow-sm">
        <p className="text-[14px] font-semibold">Your Hamilton payment is past due.</p>
        <p className="mt-1 text-[13px]">
          {isInPaymentGrace(user as User)
            ? "Your last payment did not go through. Hamilton stays open while the card is retried; update it to keep Hamilton running."
            : "Hamilton is paused until the payment goes through. Update your card to pick up where you left off."}
        </p>
        {user.stripe_customer_id && (
          <div className="mt-3">
            <ManageBillingButton variant="primary" label="Update payment method" />
          </div>
        )}
      </div>
    );
  }

  if (user.subscription_status === "canceled") {
    return (
      <div role="status" className="mb-8 rounded-xl border border-border bg-surface-0 p-5 shadow-sm">
        <p className="text-[14px] font-semibold text-ink">Your Hamilton subscription has ended.</p>
        <p className="mt-1 text-[13px] text-ink-muted">
          Your saved institutions and fee alerts are kept. Ask us any time to get the workspace back.
        </p>
        <Link
          href="/for-institutions#demo"
          className={`mt-3 ${utilityButton("primary")}`}
        >
          Ask to restart Hamilton
        </Link>
      </div>
    );
  }

  return null;
}
