# Hive Integrations

The Integrations page connects outside services. "Connected" is only shown after the service itself accepted the
token. Tokens are encrypted on the server and never returned, logged or given to the AI.

| Category | Connector | How it's checked | Status |
|---|---|---|---|
| Code hosting | GitHub | `GET api.github.com/user` (plus the existing GitHub OAuth sign-in for push/pull) | Implemented |
| | GitLab | `GET gitlab.com/api/v4/user` | Implemented |
| | Bitbucket | `GET api.bitbucket.org/2.0/user` (email + API token) | Implemented |
| Deployment | Vercel | `GET api.vercel.com/v2/user` | Implemented |
| | Netlify | `GET api.netlify.com/api/v1/user` | Implemented |
| | Cloudflare | `GET …/user/tokens/verify` | Implemented |
| Databases | Supabase | `GET api.supabase.com/v1/projects` | Implemented |
| | Neon | `GET console.neon.tech/api/v2/users/me` | Implemented |
| | Firebase | | Planned (service-account storage) |
| Messaging | Discord | `GET discord.com/api/v10/users/@me` (bot token) | Implemented |
| | Slack | `POST slack.com/api/auth.test` | Implemented |
| | Gmail | | Blocked by external configuration (Google OAuth app with gmail.send) |
| Design & planning | Figma, Notion, Linear, Trello | each service's "me" endpoint | Implemented |
| Monitoring | Sentry | `GET sentry.io/api/0/organizations/` | Implemented |
| | Grafana | `GET {your https URL}/api/search?limit=1` (public addresses only) | Implemented |
| | Datadog | `GET api.{site}/api/v1/validate` | Implemented |

"Implemented" here means the flow is tested with the services mocked; none has been tried with a real token yet.

## Least privilege
Each connector shows what to grant (for example a fine-grained GitHub token limited to chosen repositories, a Slack
app with only `chat:write`, a Grafana Viewer service account). Disconnecting deletes the token from Hive Code and
reminds you to revoke it at the service.

## Adding a connector
Add a `Connector(...)` to `backend/app/integrations/connectors.py` with its fields and an async `check(values)` that
returns an account label or raises `ConnectorError`. Only call fixed, documented https endpoints.

## API
`GET /api/connectors` · `POST /api/connectors/{id}` `{values}` · `POST /api/connectors/{id}/check` · `DELETE /api/connectors/{id}`.
