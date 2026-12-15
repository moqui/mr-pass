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
{"format":"local.issue.v1","project":"group/project","title":"Playback stops","body":"Steps to reproduce","operationId":"00000000-0000-4000-8000-000000000001","confidential":true}
```

Use a random UUID per report. Reuse it only for an identical retry.
Check for `accepted: true` and a matching operation ID. A 200 alone does not confirm receipt.
The server returns no issue number or read access. It limits each repository to ten new reports per minute.
Apply request limits at the edge too. Anonymous means no account is required.
Network infrastructure can still process addresses. Keep personal data out of reports.

Run `node --test test/Smithy/anonymous-reports.cjs` to check access, validation, rate limits and retries.
