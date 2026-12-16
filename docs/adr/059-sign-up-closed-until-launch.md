# ADR-059: Sign-up closed until launch

## Status
Accepted

## Date
2026-12-15

## Context

Production goes live first for the operator's own company alone (Milestone 10). Others come later, once the legal texts are approved and the real prices, bank account and Payphone's production credentials are in place.

Until then the public site would still invite strangers to sign up. They would see placeholder prices and create an account under legal texts nobody has approved. Nothing in the app could stop it: anyone reaching the register page could make an account.

## Decision

**One setting, `SIGN_UP_OPEN`, decides whether anyone may create an account.** When it is `false`:

- **Core refuses a sign-up** (`SIGN_UP_CLOSED`, in `identity.signUp`), so the rule holds whatever page sends it. Better Auth mounts no HTTP routes here (ADR-009), so that call is the only way in.
- **The register page says sign-up is closed** and links to sign-in.
- **No prices are shown.** The pricing page answers 404, and the landing drops its plan teaser and every "create account" button. The menus and footer drop their pricing and register links. The landing's closing section invites the visitor to write to support instead.
- **Invitations keep working.** An invited person's account is made by `createVerifiedUser`, not by sign-up, so the operator can still add people to its company.

**Production must state it.** The web refuses to start in production without `SIGN_UP_OPEN`, so it is never open by accident. Unset elsewhere means open, so local, staging, CI and the E2E suite are unchanged.

Opening sign-up is changing it to `true` in production's `RUNTIME_ENV` and deploying.

## Consequences

- Production can go live with placeholder prices and unapproved legal texts, since nobody but invited people can get in.
- Nothing automated looks at the closed pages: the E2E suite runs with sign-up open. A unit test covers the setting and an integration test the refusal, and the closed pages were checked by hand.
- The pricing page isn't cached anywhere when closed, so it can't leak placeholder prices later.

## Alternatives considered

- **Setting the real prices first and leaving sign-up open.** It still puts unapproved legal texts in front of strangers, and the owner isn't ready to take customers.
- **Hiding the whole public site** behind the sign-in page. The landing and support pages say what Comprobify is and how to reach the operator, and they hold nothing that isn't final.
- **Deciding from `APP_ENV`.** Production would be closed forever, and opening it would need a release. A setting of its own opens it with a deploy.
