# Backups and restore

How the data is kept, how to bring it back, and the drill that proves it works (PRD 9.4: daily backups, point-in-time recovery, a restore drill every quarter). For the owner; every step is in DigitalOcean's panel or GitHub.

## What is kept, and where

| What | Where | Kept |
|---|---|---|
| Everything in the database: companies, documents with their signed and authorized XML, accounts and sessions, payments, the job queue | DigitalOcean's managed Postgres: a daily backup, plus point-in-time recovery to any second | 7 days |
| The secrets in `RUNTIME_ENV`, `DATABASE_CA_CERT` and the deploy keys | GitHub's secrets, which can be written but never read back | — |

**The secrets need their own copy.** Keep your own copy of the `.env` that `RUNTIME_ENV` holds, outside GitHub, and update it with every change. Anyone who reads it can open every company's certificate, so keep it encrypted: a password manager, or an encrypted file. A backup is unusable without two of its values:
- **`CERT_ENCRYPTION_KEY`**: every company's signing key is encrypted with it. After a rotation, a backup from before it needs the previous key too (ADR-052).
- **`AUTH_SECRET`**: Better Auth encrypts each account's two-step secret and backup codes with it. With another value, nobody with two-step can sign in, the super admin included.

The proofs of transfer and company logos are in the database too, so nothing else needs a backup.

## Before restoring a copy anywhere but production

A restored copy holds real companies, buyers' emails and certificates. Before it runs anywhere but production itself, its `RUNTIME_ENV` has these, so nothing reaches the outside (CLAUDE.md mistake 13):

| Setting | Why |
|---|---|
| `APP_ENV=staging` | Never `production`: SRI's ambiente is then always test (FR-ONB-6) |
| `EMAIL_REDIRECT_TO=<your address>`, or `EMAIL_PROVIDER=none` | Every email goes to you, marked `[REDIRIGIDO]`, instead of to buyers and members (ADR-015) |
| `PAYPHONE_TOKEN` and `PAYPHONE_STORE_ID` unset | No card can be charged (ADR-033) |
| `WEBHOOKS_DISABLED=true` | No company's webhook endpoint is called; deliveries wait in the queue (ADR-069, ADR-073) |
| `SRI_MOCK_MODE=true` | The companies' certificates never reach SRI, not even its test service |

The worker's schedules still run on the copy: renewals open payments and the emails go to you. Nothing is charged.

## The restore drill (every quarter)

It proves a restore works and how long it takes. It runs on the staging droplet, against a fork of a cluster, then the fork is deleted. Which cluster:

- **Before the cutover:** the staging cluster. Staging holds the imported company, so it is real data: the settings above apply.
- **After the cutover:** the production cluster, since the staging cluster is deleted then. Forking never touches production: the fork is a new cluster. The staging droplet runs on it with production's two keys, which also proves your copy of them. If staging is off (`STAGING_INFRA_ENABLED=false`), turn it on first, and off again at the end.

1. **Note the figures** on the cluster to be forked, connected as `doadmin` to its database (`comprobify_staging_db` or `comprobify_production_db`; DigitalOcean → the cluster → Connection details):
   ```sql
   SELECT now() AS taken_at,
     (SELECT count(*) FROM tenants) AS companies,
     (SELECT count(*) FROM documents) AS documents,
     (SELECT count(*) FROM documents WHERE status = 'AUTHORIZED') AS authorized,
     (SELECT max(created_at) FROM documents) AS newest_document,
     (SELECT count(*) FROM users) AS accounts;
   ```
   Wait a minute, so the restore point is after these figures. Running the query starts nothing: a fork rebuilds the cluster as it was at the moment you choose in step 2, from the daily backup and the changes recorded since.
2. **Fork the cluster** to a point a few seconds after `taken_at`: the cluster → **Actions → Fork database cluster** (or **Backups → Restore**), choosing the time, named `comprobify-<env>-restore`, same region and size. Note when you started it.
3. **When the fork is up:**
   - note how long it took;
   - add the staging droplet to its **trusted sources**;
   - check it has the users `comprobify_owner` and `comprobify_app`;
   - download its CA certificate, and compare it with `DATABASE_CA_CERT`.
4. **Compare the figures**: run the query of step 1 on the fork. Every count matches, and `newest_document` is the same.
5. **Run staging on the fork.**
   - In `RUNTIME_ENV` (the `staging` Environment), change the host in both database URLs to the fork's private host. Check the settings above.
   - After the cutover, the URLs are production's (its database name and passwords), and `AUTH_SECRET` and `CERT_ENCRYPTION_KEY` are production's, from your copy. Everything else stays staging's, the settings above included.
   - If the CA certificate differs, update `DATABASE_CA_CERT` too (`gh secret set DATABASE_CA_CERT --env staging < ca-certificate.crt`).
   - Run **Deploy to staging**.
6. **Check in the app**, on `app-staging.comprobify.com`:
   - Sign in with two-step. This proves `AUTH_SECRET`.
   - Open an authorized invoice's RIDE. This proves its XML is there.
   - In the test copy, issue an invoice. This proves `CERT_ENCRYPTION_KEY` opens the certificate, and the mock answers. It lives only in the fork, and goes with it.
7. **Switch back.**
   - Put staging's own `RUNTIME_ENV`, and the CA if changed, back in its secrets. Before the cutover, run **Deploy to staging** and check `/health`; after it, turn staging off if it was.
   - Delete the fork: **Databases** → `comprobify-<env>-restore` → **Actions → Destroy**. Check the name ends in `-restore` before you confirm.
8. **Record it** in the log below.

### Drill log

| Date | Restore point | Fork took | Figures match | App checks | By |
|---|---|---|---|---|---|
| 2026-12-14 | Staging, a couple of minutes after `taken_at` | 6 minutes (06:50 to 06:56) | Yes | Two-step sign-in, RIDE, invoice issued and authorized on the fork | Owner |

## Restoring production

For data lost or damaged by a mistake, within the last 7 days. Restoring always makes a new cluster; the damaged one stays as it was until you delete it.

1. **Choose the moment** just before the damage, in UTC. Every write after it is lost: note what you know of them (invoices issued, payments received) before you go on.
2. **Fork the production cluster** to that moment: **Actions → Fork database cluster**, named `comprobify-production-<date>`, same region and size. When it's up:
   - add the production droplet to its trusted sources;
   - check the two users;
   - download its CA certificate.
3. **Point production at it.**
   - In the `production` Environment, change the host in both database URLs in `RUNTIME_ENV` to the fork's private host, and `DATABASE_CA_CERT` if it differs. Keep everything else.
   - Run **Release to production** from the tag that is live: `gh workflow run production.yml --ref vX.Y.Z`, and approve it.
4. **Check:**
   - `/health` answers;
   - sign in;
   - the newest documents are the ones from before the chosen moment.
5. **Put SRI's numbers forward.** An invoice authorized after the restore point is at SRI, but not in the restored database. Its sequential would be issued again, and SRI refuses a number it already holds.
   - For each company that issued after that moment, find the last number SRI authorized, from SRI's portal or the buyers' emails.
   - Set the next sequential past it, in Empresa (forward only, ADR-039).
   - Card payments made after the moment are in Payphone's dashboard: record them again by hand.
6. **Keep the old cluster** until you're sure, then delete it. In DigitalOcean the fork is now production's cluster; rename nothing, since the URLs name its host.

## pg-boss's indexes

The job queue's indexes swell as jobs come and go, and pg-boss checks for that daily. The worker can't rebuild them: its role owns no tables (NFR-SEC-4). So it only reports, with a `jobs.warning` line in the logs saying an index "is bloated". The migrate step, which runs as the owner, rebuilds any that are, on every deploy (`jobs.reindexed` in its log), without stopping the queue (`REINDEX CONCURRENTLY`). Nothing needs doing by hand: the next release clears it. If a warning keeps coming between releases, deploy the live tag again (`gh workflow run production.yml --ref vX.Y.Z`). A rebuild that can't get its lock in 5 seconds is skipped, logged as `jobs.reindex_failed`, and tried on the next deploy (ADR-005).
