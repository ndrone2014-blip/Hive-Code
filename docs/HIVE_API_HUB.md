# Hive API Hub

A catalog of APIs that are useful in student and hobby projects (weather, maps, finance, media, messaging, email,
translation, payments in test mode…) with **honest** pricing labels.

## Labels
- **Free**: a real free tier (with the provider's own limits).
- **Limited free**: a small free allowance, then paid (e.g. Alpha Vantage 25 requests/day, Resend 3,000 emails/month).
- **Trial**: free only for development (e.g. NewsAPI's Developer plan can't be used in production).
- **Subscription / Paid**: needs a paid plan.

Every entry links its pricing source. Entries checked on a date show "Pricing checked YYYY-MM-DD"; the rest say
"Pricing not re-checked yet, confirm on their site". Hive Code never scrapes providers and never creates keys for you.

## Keys
1. Press **Add key** → the key is encrypted on the server (only a masked hint comes back).
2. If the entry has a test endpoint, Hive Code calls it once and stores "Working" or the reason it failed.
3. **Use in a project** copies the key into that project's encrypted Environment variables (default name like
   `OPENWEATHER_API_KEY`), so code reads it with `os.environ[...]` / `process.env...`. Removing the key removes it from
   those projects too. Stripe only accepts test keys (`sk_test_`/`rk_test_`).

## Updating the catalog without a rebuild
- Seed: `backend/app/hub/catalog.json`.
- Admins: `GET /api/admin/hub/apis`, `PUT /api/admin/hub/apis/{id}` (full entry, validated: https links only,
  allowed pricing labels, env var format), `DELETE /api/admin/hub/apis/{id}/override` to go back to the seed.
  Set `"hidden": true` to take an entry out of the hub. (An admin screen for this is planned.)

## API
`GET /api/hub/apis` · `GET|POST /api/hub/connections` · `POST /api/hub/connections/{id}/test` ·
`POST /api/hub/apis/{id}/test` (no-key APIs) · `DELETE /api/hub/connections/{id}` ·
`POST /api/hub/connections/{id}/assign` · `DELETE /api/hub/connections/{id}/assign/{project_id}`.
