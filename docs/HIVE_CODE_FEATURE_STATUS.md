# Hive Code feature status (master expansion)

Checked 2026-12-05 on branch `expansion` (local, not deployed). Backend: 143 tests pass, 5 skipped (they need
Docker or network). Earlier IDE features keep their detailed status in IDE_FEATURE_STATUS.md.

| Feature | Status | Evidence / what's missing |
|---|---|---|
| Provider catalog: Gemini, OpenRouter, Groq, Mistral, Cohere, Hugging Face, Cloudflare Workers AI, Ollama | Tested | `test_provider_manager.py::test_catalog_lists_every_provider_with_honest_free_labels` |
| Honest free labels (Mistral paid, Hugging Face paid for free accounts, Cohere trial) | Tested | same test; sources linked per provider |
| Add / replace / remove a key, test it, load models the key can use | Tested (mocked) | real provider calls need your keys: **Blocked by external configuration** |
| Priority order, turn providers on/off, preferred model | Tested | `test_preferences_reorder_and_disable` |
| Automatic fallback with "rate limited 3 min ago" status | Implemented | fallback tested earlier (`test_provider_fallback`); status is per server process |
| Live quota numbers | Not offered on purpose | providers don't publish remaining quota |
| Per-project AI on/off, provider allow-list, excluded files | Tested | `test_project_ai_policy_blocks_and_limits_providers`, `test_sensitive_files_never_reach_the_ai` |
| API Hub catalog (19 APIs, categories, search, filters, pricing source + checked date) | Tested | `test_api_hub.py` |
| API Hub keys: encrypted, masked, tested, given to projects as env vars | Tested (test calls mocked) | real test calls depend on network access from the server |
| Catalog editable without a rebuild | Tested (API) | admin screen for it: **Planned** |
| Integrations: 19 connectors, connect/check/disconnect | Tested (mocked services) | no real tokens tried yet |
| Firebase connector | Planned | needs safe service-account storage |
| Gmail connector | Blocked by external configuration | needs a Google OAuth app approved for gmail.send |
| Plans page, billing off, "notify me" waitlist | Tested | `test_plans_billing_is_off` |
| Notification preferences | Tested | `test_notification_preferences_mute_groups` |
| Project AI memory (add/edit/delete, used in AI prompts, secrets refused) | Tested | `test_project_memory_crud_reaches_ai_and_refuses_secrets` |
| Usernames | Tested | `test_usernames` |
| Two-factor sign-in (authenticator app, QR, recovery codes, Google sign-in too) | Tested | `test_twofa.py` incl. RFC 6238 vector; Google path is code-reviewed, not run (needs Google OAuth) |
| Migration 0003 | Tested | upgrade, `alembic check`, downgrade and re-upgrade on Postgres 16 |
| Live deploy of this update | Not done | waiting for Nolan's OK on screenshots |
