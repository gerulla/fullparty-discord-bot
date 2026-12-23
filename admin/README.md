# FullParty Bot Admin

This npm workspace contains the admin API, telemetry persistence/query layer,
shared contracts, and Vue dashboard. In production the dashboard is an independent
Node service; it stays available while the bot reboots.

## Layout

- `src/server/`: account and session enforcement, `/admin/api/*` routes, and static `/admin/` serving.
- `src/server/store/`: separate telemetry writes, record queries, aggregate metrics,
  guild queries, and row mappings. `SqliteAdminStore` composes these repositories.
- `src/shared/`: TypeScript DTOs and Zod response schemas shared with the UI.
- `ui/src/pages/`: independently loaded sidebar pages; login loads without charts.
- `ui/src/composables/`: session, dashboard metrics, and cancellable log polling.
- `ui/src/api/`: authenticated request client with validation and timeouts.
- `tests/`: API-client regression tests. Root tests exercise the bot/API contract
  using real in-memory SQLite data.

## Boundary

The package exports `@fullparty/admin`, `@fullparty/admin/contracts`, and
`@fullparty/admin/schemas`. It does not import Discord or files under the bot's
`src/`. `src/server/ports.ts` describes the runtime callbacks supplied by the bot
adapter in the root `src/admin/integration.ts`.

The standalone entry point, `src/application/dashboard.ts` at the repository root,
opens the shared SQLite state and a separate, dashboard-only credentials database.
Admin reporting reads the bot's settings, failures, member cache and automation
queue as a shared data model. Live Discord reads, MFA delivery, and related actions
use a typed, authenticated loopback RPC. No Discord credential is needed in the
dashboard service.

Changing a response requires updating the shared contract/schema, server response,
and relevant UI consumer together. New notification/automation behavior belongs
in the bot, not in this package.

## Development

Configure `ADMIN_BOT_BRIDGE_SECRET` and a separate `ADMIN_MFA_KEY` in your local
`.env`, each a random base64url or hex value of 32–128 characters. Use separate
local database paths, an isolated Discord test application when needed, and keep
`ADMIN_SYSTEMD_RESTART_ENABLED=false`. Default HTTP ports are 3000 for the bot,
3001 for the dashboard and 3002 for the bot bridge.

From the repository root:

```sh
npm ci
npm run build
npm run admin:start   # http://127.0.0.1:3001/admin/
```

Use `npm run admin:root -- provision` to provision the configured
`ADMIN_ROOT_DISCORD_USER_ID`, with a strong password provided through non-echoing
stdin. The same owner ID is required in the bot process. Root can create staff
accounts after its first Discord-MFA sign-in. See the [runbook](../DEPLOYMENT.md)
for the stdin procedure and account recovery.

For development with hot reload, start the bot only if you need live Discord
operations, and start Vite in another terminal:

```sh
npm run dev:watch     # optional bot on a separate development application
npm run admin:dev     # Vite serves /admin/, proxies /admin/api to port 3001
```

For cookie authentication through Vite, set `ADMIN_ORIGIN` to the exact Vite
origin and restart the dashboard. Production has no Vite process.

```sh
npm run typecheck
npm run lint
npm test
npm run format:check
npm run build
```

To run just this workspace's checks:

```sh
npm run typecheck --workspace @fullparty/admin
npm run test --workspace @fullparty/admin
npm run build --workspace @fullparty/admin
```

## Diagnostics

Under **Activity**, open a traced record to find **Trace payloads**. Expanding a
traced **Console** entry also lets you open the same captures. Each capture is
loaded separately and opening its JSON is audited. Captures start with this
release; older events are not backfilled.

The archive saves signed webhook JSON before application validation, traced
Discord interactions, FullParty JSON API calls and responses, automation
inputs/results, and layouts for traced bot-log messages and DMs. It does not save
unsigned bodies, authentication headers, recognized secrets, attachments,
private joining details, or rendered Discord message text and links. Copies are
available for up to 30 days, subject to a 128 MiB archive budget. Single captures
over 2 MiB are replaced with a marked JSON preview. These limits apply to the
trace archive only, not queue data or backup retention.

On **Servers**, **Refresh server list** checks the bot's current Discord
memberships. An incomplete Discord response does not replace the saved list.
Open a server to refresh its channels, roles, and bot permissions or request a
fresh searchable member list. The separate linked member-cache action queues
refreshes for FullParty adoption statistics.

The Configuration page's FullParty website check uses the public `/up` route on
`FULLPARTY_WEB_BASE_URL`. It measures reachability without sending or verifying
the FullParty integration token. API commands and inbound webhooks are unchanged.

## Deployment

The root build emits bot and dashboard entry points into `dist/`, shared API code
into `admin/dist/`, and browser assets into `admin/ui/dist/`. Deploy them together
as one versioned release using the [split-service runbook](../DEPLOYMENT.md). The
dashboard keeps an HTTP-only session cookie and uses real data, never demo metrics.

## Server announcements

Open **Announcements** to compose Components V2 or a classic message and embed with
a live browser preview. Use **JSON** to paste an existing Discord message object.
**Load update draft** loads the bundled, editable announcement from
[`ui/src/templates/bot-update.json`](ui/src/templates/bot-update.json).

- The browser preview sends nothing. The optional Discord DM preview goes only to the configured bot operator.
- **Review server send** shows a confirmation with the eligible server count.
  Each server receives one message in its configured **Bot Log Channel**. Servers
  with no usable log channel are listed as skipped. Broadcasts never send user DMs.
- Delivery history shows each server's result. Sending runs in the background;
  leaving the page does not stop an accepted broadcast.

Both classic messages/embeds and Components V2 are supported, including remote
images and link buttons. Mentions are always disabled. Interactive controls, polls,
file uploads and attachment references are rejected. Each endpoint requires an
authenticated dashboard session.

Requests and delivery results are persisted in SQLite. Retrying the same request
ID returns the existing operation. After a restart, queued deliveries resume when
Discord is ready; interrupted or uncertain sends are marked **unknown** and are
not automatically repeated. Check the destination channel before manually sending
again. The composer text itself is held only in browser memory.

The bot supplies delivery through the `AdminAnnouncements` port. Endpoints:

- `GET /admin/api/announcements`: destinations, revision and recent batches.
- `GET /admin/api/announcements/:id`: a batch's delivery results.
- `POST /admin/api/announcements/preview`: `{ messageJson, requestId }`.
- `POST /admin/api/announcements/broadcast`: additionally requires the reviewed
  `targetsRevision`; changed destinations require another review.

`requestId` must be a UUID. Apply the normal build and restart to load the new
dashboard, routes and automatic database migration; no slash-command registration
is needed.
