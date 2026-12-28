// CC0 1.0 Universal plus Grant of Patent License. See LICENSE.md.
const test = require("node:test")
const assert = require("node:assert/strict")
const vm = require("node:vm")
const fs = require("node:fs")
const crypto = require("node:crypto")
const project = "group/project"
const operationId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const draft = {project, operationId, format: "local.issue.v1", title: "Sample", body: "Private description", confidential: true}
const step = {action: "ui.list.load", step: "service", outcome: "failed", ms: 100}
const evidence = {mode: "once", events: [step]}
const batch = {project, operationId, format: "local.telemetry.v1", evidence: {mode: "shared", events: [step]}}
const config = {enabled: true, projects: {[project]: {repositoryId: "repo", actions: ["item.entry.save"]}}}
const shared = {enabled: true, projects: {[project]: {...config.projects[project], telemetryEnabled: true}}}
const entity = "pass.smithy.ReportEvidence"
const hash = x => crypto.createHash("sha256").update(x).digest("hex")
function app(settings, opts = {}) {
    const rows = new Map(),
        written = [],
        logs = []
    const table = name => {
        if (!rows.has(name)) rows.set(name, [])
        return rows.get(name)
    }
    const repository = {
        repositoryId: "repo",
        siteId: "one",
        repositoryPath: project,
        issuesEnabled: "Y",
        visibilityEnumId: "SmvPrivate",
        ...opts.repository
    }
    table("mantle.smithy.SmithyRepository").push(repository)
    table("moqui.resource.GitRepository").push({repositoryId: "repo", archivedDate: opts.archived})
    let response,
        disabled = false,
        now = 1700000000000
    function find(name, fields = {}) {
        const tests = []
        let limit = Infinity
        const ok = row => tests.every(test => test(row))
        const query = {
            condition(field, op, value) {
                if (typeof field === "object") tests.push(r => Object.keys(field).every(k => r[k] === field[k]))
                else if (op === "greater") tests.push(r => r[field] > +value)
                else if (op === "less-equals") tests.push(r => r[field] <= +value)
                else throw Error("unexpected operator")
                return query
            },
            orderBy(key) {
                assert.equal(key, "-receivedDate")
                return query
            },
            limit(n) {
                limit = n
                return query
            },
            list() {
                return table(name)
                    .filter(ok)
                    .sort((a, b) => b.receivedDate - a.receivedDate)
                    .slice(0, limit)
            },
            one() {
                return query.list()[0]
            },
            deleteAll() {
                const before = table(name).length
                rows.set(
                    name,
                    table(name).filter(r => !ok(r))
                )
                return before - table(name).length
            }
        }
        return query.condition(fields)
    }
    const forum = {
        F: "mantle.forum.",
        hash,
        now: () => now,
        millis: x => x,
        find,
        one: (name, key) => find(name, key).one(),
        create: (name, value) => table(name).push(value)
    }
    const ec = {
        logger: {warn: line => logs.push(line)},
        user: {
            userId: opts.user,
            isInGroup: g => opts.admin && g === "ADMIN",
            get nowTimestamp() {
                return now
            },
            timestampMillis: x => x
        },
        entity: {find},
        web: {
            response: {setHeader: (k, v) => assert.deepEqual([k, v], ["Cache-Control", "no-store"])},
            request: {getHeader: k => ({"x-app-report": "1", ...opts.headers})[k]},
            parameters: {},
            sendJsonResponse: x => {
                response = x
            }
        },
        artifactExecution: {
            disableAuthz() {
                disabled = true
            },
            enableAuthz() {
                disabled = false
            }
        },
        factory: {getConfValue: name => (name === "pass@anonymous-reports" ? JSON.stringify(settings) : opts.backend)},
        resource: {
            script: path =>
                path.endsWith("Core.js")
                    ? {M: "mantle.smithy.", forum, mounted: () => !opts.unmounted}
                    : () => ({
                          fileIssue: item => {
                              if (opts.failure) throw Error("transaction failed")
                              written.push(item)
                              table("mantle.smithy.SmithyIssue").push({
                                  repositoryId: "repo",
                                  reporterPartyId: item.partyId,
                                  createdAt: now
                              })
                              return {issueNumber: written.length}
                          }
                      })
        }
    }
    const load = path => vm.runInNewContext(fs.readFileSync(__dirname + "/../../" + path, "utf8"), {ec})
    const api = load("screen/Smithy/AnonymousReports.js")
    return {
        written,
        logs,
        table,
        admin: load("service/pass/ReportEvidence.js"),
        advance: ms => (now += ms),
        send(packet, site = "one") {
            response = undefined
            ec.web.parameters.packet = typeof packet === "string" ? packet : JSON.stringify(packet)
            try {
                api.submit(site)
            } finally {
                assert.equal(disabled, false)
            }
            return response
        }
    }
}

test("missing settings, unknown projects, inactive or nonprivate repositories fail closed", () => {
    assert.equal(app(config, {backend: "https://authority.example"}).send(draft).accepted, false)
    for (const c of [undefined, {}, {...config, enabled: false}, {enabled: true, projects: {}}])
        assert.equal(app(c).send(draft).accepted, false)
    for (const options of [
        {archived: 1},
        {unmounted: true},
        {repository: {visibilityEnumId: "SmvPublic"}},
        {repository: {issuesEnabled: "N"}},
        {repository: {repositoryPath: "wrong/project"}}
    ])
        assert.equal(app(config, options).send(draft).accepted, false)
    assert.equal(app(config).send(draft, "wrong").accepted, false)
})
test("no browser session, credentials, origin or missing app marker", () => {
    for (const headers of [
        {cookie: "session"},
        {authorization: "token"},
        {origin: "https://example.org"},
        {"x-app-report": null}
    ])
        assert.equal(app(config, {headers}).send(draft).accepted, false)
    assert.equal(app(config, {user: "reader"}).send(draft).accepted, false)
})
test("manual receipt, legacy trace, validation and idempotency", () => {
    const a = app(config)
    for (const p of [
        {project: "group/other"},
        {body: ""},
        {title: "a\nb"},
        {confidential: false},
        {trace: "password"},
        {trace: "A01.60001"},
        {operationId: "bad"},
        {partyId: "owner"},
        {reason: "free text"},
        {evidence, trace: "A01.2"}
    ])
        assert.equal(a.send({...draft, ...p}).accepted, false)
    for (const raw of ["{", "[]", "null", "x".repeat(33000)]) assert.equal(a.send(raw).accepted, false)
    for (let i = 0; i < 2; i++) assert.equal(a.send({...draft, trace: "A01.10"}).operationId, operationId)
    assert.equal(a.send({...draft, title: "changed"}).accepted, false)
    assert.equal(a.written.length, 1)
    assert.equal(a.written[0].confidential, true)
    assert.equal(a.written[0].canModerate, false)
    assert.doesNotMatch(a.written[0].source, /A01\.10/)
    assert.equal(JSON.parse(a.table(entity)[0].evidenceJson).events[0].ms, 10)
    assert.equal(a.send({...draft, trace: "A01.11"}).accepted, false)
    assert.equal(a.table(entity).length, 1)
    assert.throws(() => app(config, {failure: true}).send(draft), /transaction failed/)
})
test("manual reports work without any recording or typed description", () => {
    const a = app(config)
    for (const reason of ["incorrect", "unresponsive", "missing", "slow", "unexpected", "other"]) {
        const answer = a.send({...draft, operationId: crypto.randomUUID(), reason, title: undefined, body: undefined})
        assert.equal(answer.accepted, true)
    }
    assert.equal(a.written.length, 6)
    assert.equal(
        a.table(entity).some(row => row.evidenceJson),
        false
    )
})
test("one-time and explicitly attached shared evidence never turn on batch collection", () => {
    for (const mode of ["once", "shared"]) {
        const a = app(config)
        const packet = {...draft, evidence: {mode, events: [step, {...step, action: "item.entry.save"}]}}
        for (let i = 0; i < 2; i++) assert.equal(a.send(packet).accepted, true)
        assert.equal(a.send(batch).accepted, false)
        assert.equal(a.written.length, 1)
        assert.equal(a.table(entity).length, 1)
        const [row] = a.table(entity)
        assert.equal(row.issueNumber, 1)
        assert.equal(JSON.stringify(row).includes(draft.body), false)
        assert.equal(a.written[0].source.includes(step.action), false)
    }
})
test("reject unconsented, malformed, excessive, unknown or content-bearing data", () => {
    const a = app(shared)
    for (const invalid of [
        undefined,
        null,
        evidence,
        {mode: "shared", events: []},
        {...batch.evidence, text: "secret"},
        {mode: "shared", events: Array(101).fill(step)}
    ])
        assert.equal(a.send({...batch, evidence: invalid}).accepted, false)
    for (const p of [
        {action: "unlisted.ui.action"},
        {action: "https://example.org"},
        {text: "canary"},
        {step: "other"},
        {outcome: "other"},
        {ms: -1},
        {ms: 60001},
        {ms: 0.5},
        {ms: "4"}
    ])
        assert.equal(a.send({...batch, evidence: {mode: "shared", events: [{...step, ...p}]}}).accepted, false)
    for (const p of [{body: "canary"}, {deviceId: "canary"}, {trace: "A01.1"}, {confidential: false}])
        assert.equal(a.send({...batch, ...p}).accepted, false)
    assert.equal(a.table(entity).length, 0)
    assert.equal(a.written.length, 0)
})
test("shared batches deduplicate without filing issues or creating parties", () => {
    const a = app(shared)
    for (let i = 0; i < 2; i++) assert.equal(a.send(batch).operationId, operationId)
    assert.equal(a.send({...batch, evidence: {mode: "shared", events: [{...step, ms: 5}]}}).accepted, false)
    assert.equal(a.table(entity).length, 1)
    assert.equal(a.table("mantle.party.Party").length, 0)
    assert.equal(a.written.length, 0)
})
test("triage joins the first failed step to manual cases, hides old data and expires it", () => {
    const a = app(shared, {admin: true})
    const e = {mode: "once", events: [{...step, step: "input", outcome: "ok"}, step, {...step, step: "ui", outcome: "timeout"}]}
    a.send({...draft, evidence: e, reason: "slow"})
    a.send(batch)
    assert.throws(() => app(shared).admin.review("one", "repo"), /denied/)
    assert.throws(() => a.admin.review("another", "repo"), /denied/)
    const summary = a.admin.review("one", "repo")
    assert.equal(summary.groups.length, 1)
    const [group] = summary.groups
    assert.equal(group.groupCode, "ui.list.load/service/failed")
    assert.equal(group.reports[0].issueNumber, 1)
    assert.equal(group.reports[0].reason, "slow")
    assert.equal(group.batches, 1)
    assert.equal(group.examples.length, 2)
    assert.equal(JSON.stringify(summary).includes(draft.body), false)
    assert.equal(a.admin.expire(), 0)
    a.advance(7 * 86400000)
    assert.equal(a.admin.review("one", "repo").groups.length, 0)
    assert.equal(a.admin.expire(), 2)
    assert.equal(a.written.length, 1)
    assert.equal(a.send({...draft, evidence: e, reason: "slow"}).accepted, true)
    assert.equal(a.table(entity).length, 0)
})
test("independent rate limits preserve retries and manual reports", () => {
    const a = app(shared)
    for (let i = 0; i < 120; i++) assert.equal(a.send({...batch, operationId: crypto.randomUUID()}).accepted, true)
    assert.equal(a.send(batch).busy, true)
    for (let i = 0; i < 10; i++) assert.equal(a.send({...draft, operationId: crypto.randomUUID()}).accepted, true)
    assert.equal(a.send(draft).busy, true)
    a.advance(60001)
    assert.equal(a.send(draft).accepted, true)
    assert.equal(a.send(batch).accepted, true)
})

test("text-only reports enter review without copying the body or collecting history", () => {
    const a = app(config, {admin: true})
    assert.equal(a.send(draft).accepted, true)
    assert.equal(a.send(draft).accepted, true)
    const summary = a.admin.review("one", "repo")
    assert.equal(summary.groups.length, 1)
    const [group] = summary.groups
    assert.equal(group.groupCode, "manual")
    assert.equal(group.reports.length, 1)
    assert.equal(group.reports[0].issueNumber, 1)
    assert.equal(group.reports[0].reason, null)
    assert.equal(group.examples.length, 0)
    assert.equal(JSON.stringify(a.table(entity)).includes(draft.body), false)
})

test("a protected action does not hide a subsequent failure", () => {
    const a = app(shared, {admin: true})
    const events = [{...step, step: "system", outcome: "blocked"}, step]
    assert.equal(a.send({...batch, evidence: {mode: "shared", events}}).accepted, true)
    assert.equal(a.admin.review("one", "repo").groups[0].groupCode, "ui.list.load/service/failed")
})

test("replay a recorded intake exchange through loss, recovery and a duplicate", () => {
    // Synthetic wire capture. Replay the same response sequence without network access or production data.
    const packet = {...draft, reason: "missing", evidence}
    const response = {accepted: true, operationId}
    const tape = [
        {request: packet, reply: response, deliver: false, records: 1},
        {request: packet, reply: response, deliver: true, records: 1},
        {request: {...packet, reason: "slow"}, reply: {accepted: false}, deliver: true, records: 1},
        {request: batch, reply: {accepted: false}, deliver: true, records: 1}
    ]
    const replay = () => {
        const a = app(config, {admin: true})
        let confirmed = false,
            bytes = 0
        const states = []
        for (const exchange of tape) {
            const wire = new URLSearchParams({packet: JSON.stringify(exchange.request)}).toString()
            const reply = JSON.stringify(a.send(new URLSearchParams(wire).get("packet")))
            assert.deepEqual(JSON.parse(reply), exchange.reply)
            bytes += Buffer.byteLength(wire) + Buffer.byteLength(reply)
            if (exchange.deliver && exchange.reply.accepted) confirmed = true
            const reports = a.admin.review("one", "repo").groups.flatMap(g => g.reports)
            assert.equal(reports.length, exchange.records)
            assert.equal(a.written.length, exchange.records)
            states.push({confirmed, issues: a.written.length, reports})
        }
        assert(bytes < 4096)
        return states
    }
    const states = replay()
    assert.deepEqual(
        states.map(x => x.confirmed),
        [false, true, true, true]
    )
    assert.deepEqual(JSON.parse(JSON.stringify(states)), JSON.parse(JSON.stringify(replay())))
    assert(!JSON.stringify(states).includes(draft.body))
})

test("a full coded batch stays under the transfer budget and overflow cannot change stored state", () => {
    const a = app(shared)
    const send = events => {
        const raw = JSON.stringify({...batch, evidence: {mode: "shared", events}})
        const encoded = new URLSearchParams({packet: raw}).toString()
        const reply = a.send(raw)
        return {sent: Buffer.byteLength(encoded), received: Buffer.byteLength(JSON.stringify(reply)), reply}
    }
    const events = Array.from({length: 100}, () => ({...step, ms: 60000}))
    const first = send(events)
    assert.equal(first.reply.accepted, true)
    assert(first.sent < 16384)
    assert(first.received <= 80)
    const stored = JSON.stringify(a.table(entity))
    assert.equal(send([...events, step]).reply.accepted, false)
    assert.equal(JSON.stringify(a.table(entity)), stored)
    assert.equal(a.written.length, 0)
})

test("each refusal logs one reason code and the configured project id only", () => {
    const cases = [
        [app(config, {headers: {cookie: "session"}}), draft, "header project=-"],
        [app({...config, enabled: false}), draft, "config project=-"],
        [app(config), {...draft, project: "group/other"}, "project project=-"],
        [app(config), {...draft, operationId: "bad"}, "packet project=-"],
        [app(config), {...draft, title: "a\nb"}, "packet project=" + project],
        [
            app(config),
            {...draft, evidence: {mode: "once", events: [{...step, action: "unlisted.ui.action"}]}},
            "packet project=" + project
        ],
        [app(config, {archived: 1}), draft, "file project=" + project]
    ]
    for (const [a, packet, line] of cases) {
        assert.equal(a.send(packet).accepted, false)
        assert.deepEqual(a.logs, ["Anonymous report refused: " + line])
        assert.equal(/Sample|Private description|session|a\nb/.test(a.logs[0]), false)
    }
    const a = app(config)
    assert.equal(a.send(draft).accepted, true)
    assert.deepEqual(a.logs, [])
})

test("app operation names from the report editor are accepted as evidence", () => {
    const a = app({enabled: true, projects: {[project]: {repositoryId: "repo"}}})
    for (const action of [
        "ui.unknown",
        "map.search.submit",
        "finance.transaction.save",
        "finance.dashboard.load",
        "finance.accounts.refresh",
        "code.project.import",
        "code.history.load",
        "code.history.save",
        "keyboard.autocorrect.revert",
        "keyboard.model.download",
        "phone.notification.show",
        "phone.call.place"
    ]) {
        a.advance(60001) // stay under the per-minute report budget
        assert.equal(
            a.send({...draft, operationId: crypto.randomUUID(), evidence: {mode: "once", events: [{...step, action}]}}).accepted,
            true,
            action
        )
    }
    assert.deepEqual(a.logs, [])
})

test("a version is optional: an empty one is left out, and one that is no short line is refused", () => {
    for (const version of ["1.4.2", " 1.4.2 ", "", " ", null]) assert.equal(app(config).send({...draft, version}).accepted, true)
    for (const version of ["1\n2", 14, "9".repeat(65)]) assert.equal(app(config).send({...draft, version}).accepted, false)
})
