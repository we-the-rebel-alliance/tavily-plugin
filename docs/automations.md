# Automations

This plugin has no sources, so there is nothing to schedule: it declares no events feed, no snapshot and no cursor, and
it creates no OpenCode automation. Its `status` and `probe` reads are on demand. Direct calls to the five
action-backed raw Tavily tools follow the access level (allow-by-default under `all`, prompt under `ask-changes`,
denied under `read-only`). Paid `plan_*`/`commit_*` calls work on plain OpenCode through the same permission rules; avoid
automating a commit under `all` unless the preview and its `maxCredits` bound are already agreed in the automation's own
text.

Every committed run spends Tavily credits under the unverified credit schedule in [Security](security.md#spending); no
USD price per credit is recorded, and the plugin sets no local limit. Decide how often it may run and which alias it
uses, and write the preview's numeric `maxCredits` bound into the automation's own text so the person who owns it sees
what each run can spend. A commit takes a planId the preview answered, so a committing run makes the two calls in one
run: a plan is live for fifteen minutes. When Tavily returns `usage.credits`, the commit returns it reconciled with
`maxCredits` (`withinBound: false` when over bound) and marked `hostSettlement: "not-claimed"`, not host-authoritative
billing settlement; when `usage` is missing or unusable, the result is returned without `usage`. A failed or uncertain
commit is never retried automatically; read status and check Tavily usage before a new plan.

Tavily's tools are not a feed: there is no `events_list`, no cursor and no "what changed since last time". An automation
that needs the latest web answer runs a search each time; an automation that needs the person's own data does not
belong here.
