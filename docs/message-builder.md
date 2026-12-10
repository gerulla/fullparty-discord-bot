# Message Builder

The editor changes presentation. Webhook validation, recipient selection, guild
permissions, queueing, deduplication, and Discord interaction handling stay in
the bot. The Notification and Webhook tabs are separate catalogues.

## Personal Notifications

Every key in the [notification copy catalogue](../src/notifications/notificationCopy.json)
and the unknown-type fallback has a source-controlled editable layout in
[notification layouts](../src/messageTemplates/defaults/notificationLayouts.ts).
These layouts are the initial draft and published presentation. Opening the
builder does not write a revision. See
[the field projection](../src/messageTemplates/notifications.ts) for the actual
field manifest and
[presentation values](../src/messageTemplates/defaults/notificationFacts.ts)
for computed fields used by the defaults. The old formatters remain a local
reference for parity testing and for saved wording-only revisions.

| Output                                                                                          | Example checks                                                                                                                       |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `applications.*`                                                                                | Host versus applicant wording, private character information, application deep link, optional host note and real zero pending count. |
| `assignments.*`                                                                                 | Run and date, roster position, fill-in text, attendance or designation status, and repeated roster fields with icons.                |
| `runs.*`                                                                                        | Time and joining directions, run contacts, cancellation note, completion details, and Party Finder credentials with leading zeros.   |
| `characters.*`, `user.social_account.*`, username update, system messages, and unknown fallback | Existing embed color, text, fields, footer, action button and optional media.                                                        |
| `user.discord_login`                                                                            | Setup instructions, Discord install redirect, settings link, and optional supplied links.                                            |

[Parity tests](../tests/messageTemplates.test.ts) compare the Discord message
structures and text for typical, sparse, extended, and boundary fixture payloads.
A long reminder also checks the existing text limit and private-link behavior.
Mentions are disabled in compiled layouts, including classic notifications whose
old embed body did not explicitly set a mention policy. Invalid custom layouts
fall back to the built-in layout; if that cannot render safely, the bot fails
the delivery rather than sending an unchecked message.

## Webhook Outputs

The [webhook catalogue](../src/messageTemplates/webhooks.ts) records distinct
destinations and field whitelists. All of these outputs have editable defaults
and run through the same fixture parity tests as personal notifications:

| Trigger                                                                             | Outputs                                                                    |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `discord.user_app.installed`, `discord.user_app.disconnected`, `user.discord_login` | Account connection, disconnect guidance, or install instructions.          |
| `discord.admin.report`                                                              | Private configured-operator report.                                        |
| `discord.guild.run_reminder`                                                        | Start, role result, and nickname result sent to configured guild channels. |
| `discord.guild.run_participant_sync`                                                | Participant synchronization result.                                        |
| `discord.guild.run_completed`, `discord.guild.run_cancelled`                        | Run role cleanup results.                                                  |
| `discord.guild.runs_changed`                                                        | Plain/expanded schedule replacement or refresh warning.                    |

Signed healthchecks, settings updates, guild unlink, and settings/membership
snapshots do not send Discord messages. Manual slash-command replies unrelated
to a website trigger are outside this catalogue.

The bot-owned controls block sets the location of existing actions and can
combine them with editable link buttons. The builder does not create interactive
handlers or modify control IDs. Preview and test sends omit those live controls.

Compact schedules repeat public run rows; expanded schedules repeat complete
cards with optional thumbnails and buttons. Both keep the existing post size
limits and overflow notice. Run-detection refreshes pin the template when
accepted. Timed refreshes pin it when first claimed. Both retain it across
retries and process restarts. A new accepted run-detection event replaces the
older coalesced request. See the [schedule tests](../tests/guildSchedule.test.ts).

## Editing and Publication

Use the field browser to insert a typed variable. Values displayed there come
from the selected synthetic fixture, not from real Discord members or
webhooks. Fields marked as formatted already contain the existing presentation
for that value, such as a Discord timestamp or a printable roster label.

Save changes as a shared draft, preview them with multiple examples, and compare
the currently published message with the draft before publishing. Revision
history supports restoring the source default or a prior approved revision.
Discord test sends use separate receipts, configured test channels or verified
staff DMs, fixture data, disabled mentions, and a visible test marker.
