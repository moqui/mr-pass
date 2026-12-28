// CC0 1.0 Universal plus Grant of Patent License. See LICENSE.md.
// An anonymous sender can submit a report or a consented batch, never read data or request a repair.
// hemp: mr-pass:process/TakeAnonymousReport
const RECEIPT = "pass.smithy.ReportReceipt"
const ENTITY = "pass.smithy.ReportEvidence"
const ACTIONS = new Set([
    "ui.control.activate",
    "ui.screen.open",
    "ui.report.submit",
    "ui.list.load",
    "ui.session.start",
    "ui.service.request",
    "ui.navigation.change",
    "ui.data.write",
    "ui.media.play",
    "ui.unknown",
    // App operations recorded by the shared report editor.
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
])
const REASONS = new Set(["incorrect", "unresponsive", "missing", "slow", "unexpected", "other"])
const STEPS = new Set(["ui", "service", "data", "input", "system"])
const OUTCOMES = new Set(["ok", "failed", "unknown", "blocked", "timeout", "cancelled"])
const only = (obj, keys) =>
    !!obj && typeof obj === "object" && !Array.isArray(obj) && Object.keys(obj).every(k => keys.includes(k))
const valid = (s, n) => typeof s === "string" && s.trim() && s.length <= n && !s.includes("\0")

function codes(value, target, automatic) {
    if (!only(value, ["mode", "events"]) || !(value.mode === "shared" || (!automatic && value.mode === "once"))) return null
    if (!Array.isArray(value.events) || !value.events.length || value.events.length > 100) return null
    const events = []
    for (const e of value.events) {
        if (
            !only(e, ["action", "step", "outcome", "ms"]) ||
            typeof e.action !== "string" ||
            e.action.length > 80 ||
            !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){1,5}$/.test(e.action) ||
            !(ACTIONS.has(e.action) || (Array.isArray(target.actions) && target.actions.includes(e.action))) ||
            !STEPS.has(e.step) ||
            !OUTCOMES.has(e.outcome) ||
            !Number.isInteger(e.ms) ||
            e.ms < 0 ||
            e.ms > 60000
        )
            return null
        events.push({action: e.action, step: e.step, outcome: e.outcome, ms: e.ms})
    }
    return {mode: value.mode, events}
}

// Set why.reason (and why.project once it is a configured project) before each refusal.
function inputOf(raw, config, why = {}) {
    why.reason = "config"
    if (config?.enabled !== true) return null
    why.reason = "packet"
    if (typeof raw !== "string" || raw.length > 32768) return null
    let d
    try {
        d = JSON.parse(raw)
    } catch {
        return null
    }
    const automatic = d?.format === "local.telemetry.v1"
    const keys = ["format", "project", "operationId", "confidential", "evidence"]
    if (!automatic) keys.push("title", "body", "trace", "reason", "version")
    if (
        !only(d, keys) ||
        !(automatic || d.format === "local.issue.v1") ||
        (d.confidential !== true && !(automatic && d.confidential === undefined)) ||
        !valid(d.operationId, 36) ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(d.operationId)
    )
        return null
    why.reason = "project"
    if (
        !valid(d.project, 250) ||
        !/^[\w.-]+(?:\/[\w.-]+){1,4}$/.test(d.project) ||
        !Object.hasOwn(config.projects || {}, d.project)
    )
        return null
    why.project = d.project
    const target = config.projects[d.project]
    if (!valid(target?.repositoryId, 255) || (automatic && target.telemetryEnabled !== true)) return null
    why.reason = "packet"
    const item = {project: d.project, operationId: d.operationId}
    let legacy
    if (!automatic) {
        if (d.reason !== undefined && !REASONS.has(d.reason)) return null
        const fallback = d.reason ? "Reported problem (" + d.reason + ")" : ""
        const title = d.title === undefined || d.title === "" ? fallback : d.title
        const body = d.body === undefined || d.body === "" ? fallback : d.body
        if (!valid(title, 200) || /[\r\n]/.test(title) || !valid(body, 4000)) return null
        const trace = d.trace ?? ""
        if (
            typeof trace !== "string" ||
            trace.length > 200 ||
            (trace &&
                (d.evidence ||
                    trace.split(",").length > 20 ||
                    trace
                        .split(",")
                        .some(e => !/^(A(0[1-9]|1[0-6])|E0[1-4])\.\d{1,5}$/.test(e) || Number(e.split(".")[1]) > 60000)))
        )
            return null
        // Preserve the original v1 receipt hash for in-flight retries.
        item.title = title.trim()
        item.body = "AppReportV1 " + (trace || "none") + "\n\n" + body.trim()
        // Retain only the content hash in permanent receipts. Expire old recordings like new ones.
        if (trace)
            legacy = {
                mode: "once",
                events: trace.split(",").map(value => {
                    const [code, gap] = value.split(".")
                    const failed = code.startsWith("E")
                    const service = ["A13", "E03", "E04"].includes(code)
                    return {
                        action: service ? "ui.service.request" : code === "A02" ? "ui.navigation.change" : "ui.control.activate",
                        step: service ? "service" : failed ? "ui" : "input",
                        outcome: failed ? "failed" : "unknown",
                        ms: Number(gap)
                    }
                })
            }
        if (d.reason) item.reason = d.reason
        // left out when it is empty, as the title and text are
        const version = typeof d.version === "string" ? d.version.trim() : (d.version ?? "")
        if (version !== "") {
            if (!valid(version, 64) || /[\r\n]/.test(version)) return null
            item.version = version
        }
    }
    if (automatic || d.evidence !== undefined) {
        item.evidence = codes(d.evidence, target, automatic)
        if (!item.evidence) return null
    }
    return {item, automatic, repositoryId: target.repositoryId, legacy}
}

function file(siteId, parsed) {
    const refused = {accepted: false}
    const {item: d, automatic, repositoryId, legacy} = parsed
    const core = ec.resource.script("component://mr-mantle/service/mantle/smithy/SmithyCore.js")
    const {one, find, create, hash, now, millis} = core.forum
    // Serialize competing retries for this repository inside the POST transition transaction.
    const repo = one(core.M + "SmithyRepository", {repositoryId}, true)
    if (
        !repo ||
        repo.siteId !== siteId ||
        repo.repositoryPath !== d.project ||
        repo.issuesEnabled !== "Y" ||
        repo.visibilityEnumId !== "SmvPrivate"
    )
        return refused
    const git = one("moqui.resource.GitRepository", {repositoryId})
    if (!git || git.archivedDate || !core.mounted(siteId)) return refused
    const partyId = "Report" + hash(repositoryId).slice(0, 22)
    const receipt = {siteId, repositoryId, operationId: d.operationId}
    const key = {siteId, repositoryId, source: automatic ? "shared" : "manual", operationId: d.operationId}
    const payloadHash = hash(JSON.stringify(d))
    const old = automatic ? one(ENTITY, key) : one(RECEIPT, receipt)
    const accepted = {accepted: true, operationId: d.operationId}
    if (old) return old.payloadHash === payloadHash ? accepted : refused
    const receivedDate = now()
    const budget = automatic ? 120 : 10
    const recent = automatic
        ? find(ENTITY, {siteId, repositoryId, source: "shared"})
        : find(core.M + "SmithyIssue", {repositoryId, reporterPartyId: partyId})
    const field = automatic ? "receivedDate" : "createdAt"
    if (
        recent
            .condition(field, "greater", new Date(millis(receivedDate) - 60000))
            .limit(budget)
            .list().length >= budget
    )
        return {accepted: false, busy: true}
    let issueNumber
    let filed = null
    if (!automatic) {
        if (!one("mantle.party.Party", {partyId})) create("mantle.party.Party", {partyId, partyTypeEnumId: "PtyOrganization"})
        const issues = ec.resource.script("component://mr-mantle/service/mantle/smithy/SmithyIssues.js")({
            core,
            methods: {},
            text: x => String(x ?? ""),
            flag: x => x === true || x === "Y"
        })
        filed = issues.fileIssue({
            r: {repo, git},
            partyId,
            title: d.title,
            source: legacy ? d.body.replace(/^AppReportV1 [^\n]+/, "AppReportV1 none") : d.body,
            confidential: true,
            confirmed: true,
            canModerate: false
        })
        issueNumber = filed.issueNumber
        create(RECEIPT, {...receipt, payloadHash})
    }
    // Text-only reports also enter triage. Copy only the private issue number.
    const evidence = d.evidence || legacy
    const events = evidence?.events || []
    const first =
        events.find(e => ["failed", "timeout"].includes(e.outcome)) ||
        events.find(e => e.outcome === "blocked") ||
        events.find(e => e.outcome === "unknown") ||
        events[events.length - 1]
    const groupCode = first ? [first.action, first.step, first.outcome].join("/") : "manual"
    const row = {...key, receivedDate, groupCode, reasonCode: d.reason || null}
    if (automatic) row.payloadHash = payloadHash
    else row.issueNumber = issueNumber
    if (d.version) row.version = d.version
    if (evidence) row.evidenceJson = JSON.stringify(evidence)
    create(ENTITY, row)
    // The report's request is made once the report is saved: a failure there is logged and never costs the report. One that the
    // forum holds for review gets its request when it is approved (entity/AppIssues.eecas.xml).
    if (filed?.state === "published")
        ec.resource
            .script("component://mr-pass/service/pass/smithy/AppIssues.js")
            .queueReportRequest(repositoryId, issueNumber)
    return accepted
}

function submit(siteId) {
    const web = ec.web,
        request = web.request
    web.response.setHeader("Cache-Control", "no-store")
    // One line per refusal: a reason code and a configured project id. Never report text, headers or addresses.
    const warn = (reason, project) => ec.logger?.warn?.("Anonymous report refused: " + reason + " project=" + (project || "-"))
    const refuse = (reason, project) => {
        warn(reason, project)
        web.sendJsonResponse({accepted: false})
    }
    if (
        !siteId ||
        ec.user.userId ||
        request.getHeader("cookie") ||
        request.getHeader("authorization") ||
        request.getHeader("origin") ||
        request.getHeader("x-app-report") !== "1"
    )
        return refuse("header")
    let config
    try {
        config = JSON.parse(ec.factory.getConfValue("pass@anonymous-reports") || "{}")
    } catch {
        return refuse("config")
    }
    if (ec.factory.getConfValue("pass@backend-url")) return refuse("config")
    const why = {}
    const parsed = inputOf(web.parameters.packet, config, why)
    if (!parsed) return refuse(why.reason, why.project)
    const was = ec.artifactExecution.disableAuthz()
    let result
    try {
        result = file(siteId, parsed)
    } catch (error) {
        // the forum's refusal of a post (too soon after the last, not taken by its rules), or a failure: nothing is kept
        warn("error", parsed.item.project)
        throw error
    } finally {
        if (!was) ec.artifactExecution.enableAuthz()
    }
    if (result.accepted !== true) warn(result.busy ? "busy" : "file", parsed.item.project)
    web.sendJsonResponse(result)
}
;({submit})
