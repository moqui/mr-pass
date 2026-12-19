# Anonymous issue reports

The inbox is off by default. To enable it, install a private file at
`conf/anonymous-reports.json` in this component. Keep it out of source control.

```json
{"enabled":true,"projects":{"group/project":{"repositoryId":"repository-id"}}}
```

Use the exact repository path and ID. Enable issues for that repository.
The site must match the repository. Remove an entry to disable that destination.

Send a form POST to `/-/do/submitReport` under the code mount.
Set `X-App-Report: 1`. Omit cookies, credentials and browser origins.
Use one field named `packet` with this JSON value.

```json
{"format":"local.issue.v1","project":"group/project","title":"List cannot load","body":"Steps to reproduce","operationId":"00000000-0000-4000-8000-000000000001","confidential":true}
```

Use a random UUID per report. Reuse it only for an identical retry.
Check for `accepted: true` and a matching operation ID. A 200 alone does not confirm receipt.
The server returns no issue number or read access. It limits each repository to ten new reports per minute.
Apply request limits at the edge too. Anonymous means no account is required.
Network infrastructure can still process addresses. Keep personal data out of reports.

Run `node --test test/Smithy/anonymous-reports.cjs` to check access, validation, rate limits and retries.

Each refusal writes one WARN line with a reason code and, if known, the configured project id.
The codes are `header`, `config`, `project`, `packet` and `file`. The line never contains report text, headers or addresses.

## Optional evidence

Require the reporter to review coded events before attaching them. Do not record by default.
A report can include a reason instead of text. Supported values are `incorrect`, `unresponsive`,
`missing`, `slow`, `unexpected` and `other`.

```json
{"format":"local.issue.v1","project":"group/project","reason":"missing","operationId":"00000000-0000-4000-8000-000000000002","confidential":true,"evidence":{"mode":"once","events":[{"action":"ui.list.load","step":"data","outcome":"failed","ms":50}]}}
```

Use at most 100 events per submission. Use only coded actions, steps, outcomes and elapsed milliseconds.
Never include entered text, account identifiers, screen content or arbitrary event attributes.
A project can allow additional action names with an `actions` array in its private settings.

Independent batches require separate client consent and a project setting of `telemetryEnabled: true`.
Omitting this setting disables independent batches. The server accepts only `local.telemetry.v1` with
`evidence.mode` set to `shared` for these batches. The limit is 120 new batches per repository per minute.
They cannot create issues.

Only an administrator can run `pass.ReportEvidenceServices.review#ReportEvidence` locally.
Supply the site and private repository identifiers. The summary includes up to 250 rows per source.
It excludes issue text. It groups reports by coded outcomes and includes at most two samples per group.
Review excludes evidence older than seven days. Install the hourly cleanup job from the seed data.
Check that it runs after upgrades. Confidential issue text follows the repository retention policy.

## Verify retry behavior

Run `moqui test mr-pass --spec ReportReceipts --db fresh` with the Git feature enabled in an isolated test runtime.
The fixture creates synthetic private repositories. It replaces only request data, settings and the reply channel.
The handler runs in separate transactions. The test waits for all workers to finish before it reads durable state.

- Repeat the same request concurrently. Confirm one confidential issue, one receipt and one linked evidence row.
- Interrupt the reply before commit. Confirm complete rollback. Replay the original request and inspect the new rows.
- Submit different reasons with one operation identifier. Compare the winner, stored reason and administrator review after replay.

The forum can enforce a minimum interval between new posts from one reporter.
Reports to the same repository share a reporter. Separate the test repositories to avoid coupling unrelated cases.
A receipt retry for the same content does not create another post.

The Node suite also replays a synthetic lost reply and checks encoded request and response sizes.
The transfer budgets cover the example packets. They exclude HTTP headers and transport overhead.
