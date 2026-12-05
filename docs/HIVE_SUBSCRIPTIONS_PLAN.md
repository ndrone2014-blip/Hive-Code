# Hive subscriptions plan (billing OFF)

**Billing is disabled.** Nobody can pay, no card details are asked for, and no payment provider is called.

| Plan | Price shown | Can be chosen | Intended for |
|---|---|---|---|
| Free | $0 | Yes, everyone is on it | Learning and building, with the site's fair-use limits |
| Pro | Coming soon | No (waitlist only) | Higher AI/agent limits, more storage and run time |
| Ultimate | Coming soon | No (waitlist only) | Teams, highest limits, always-on bots once a paid runner exists |

## How it's built
- `backend/app/billing/plans.py`: `BILLING_ENABLED = False` (a code constant). `BillingProvider` is the abstraction a
  real provider would implement; `DisabledBilling` is the only one and refuses every checkout with a clear message.
- `current_plan()` returns "free" whatever a `subscriptions` row says while billing is off.
- Usage tracking already exists (`usage_records`, the Usage page); Free plan limits come from the admin's limits.
- "Notify me when it launches" saves the plan id in the user's own preferences. Admins see counts only.
- Admins can edit plan names, taglines and feature lists (`PUT /api/admin/plans`); prices are labels only.

## Before billing could ever be switched on
Pick and review a payment provider, implement `BillingProvider` for it, add webhooks with signature checks, decide
real limits per plan, write terms and refunds, and get the owner's explicit approval. None of this is done.
