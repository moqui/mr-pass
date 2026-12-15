// CC0 1.0 Universal plus Grant of Patent License. See LICENSE.md.
function inputOf(raw) {
    if (typeof raw !== "string" || raw.length > 32768) return null
    let d
    try { d = JSON.parse(raw) } catch { return null }
    const valid = (s, n) => typeof s === "string" && s.trim() && s.length <= n && !s.includes("\0")
    if (!d || d.format !== "local.issue.v1" || d.confidential !== true ||
        !valid(d.title, 200) || /[\r\n]/.test(d.title) || !valid(d.body, 4000) ||
        !valid(d.operationId, 36) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(d.operationId) ||
        !valid(d.project, 250) || !/^[\w.-]+(?:\/[\w.-]+){1,4}$/.test(d.project)) return null
    const trace = d.trace ?? ""
    if (typeof trace !== "string" || trace.length > 200 || (trace && (trace.split(",").length > 20 ||
        trace.split(",").some(e => !/^(A(0[1-9]|1[0-6])|E0[1-4])\.\d{1,5}$/.test(e) || Number(e.split(".")[1]) > 60000)))) return null
    return {project: d.project, operationId: d.operationId, title: d.title.trim(),
        body: "AppReportV1 " + (trace || "none") + "\n\n" + d.body.trim()}
}

function file(siteId, config, d) {
    const refused = {accepted: false}
    if (!siteId || !d || config?.enabled !== true || !Object.hasOwn(config.projects || {}, d.project)) return refused
    const repositoryId = config.projects[d.project]?.repositoryId
    if (!repositoryId || typeof repositoryId !== "string") return refused
    const core = ec.resource.script("component://mr-mantle/service/mantle/smithy/SmithyCore.js")
    const {one, find, create, hash, F, now, millis} = core.forum
    const repo = one(core.M + "SmithyRepository", {repositoryId}, true)
    if (!repo || repo.siteId !== siteId || repo.repositoryPath !== d.project || repo.issuesEnabled !== "Y") return refused
    const git = one("moqui.resource.GitRepository", {repositoryId})
    if (!git || git.archivedDate || !core.mounted(siteId)) return refused
    // This party has no login, membership, or rights. Never act as a repository owner.
    const partyId = "Report" + hash(repositoryId).slice(0, 22)
    const receipt = {siteId, actorPartyId: partyId, operationId: d.operationId, action: "anonymousReport"}
    const payloadHash = hash(JSON.stringify(d))
    const old = one(F + "ForumOperationReceipt", receipt)
    const accepted = {accepted: true, operationId: d.operationId}
    if (old) return old.payloadHash === payloadHash ? accepted : refused
    const recent = Array.from(find(core.M + "SmithyIssue", {repositoryId, reporterPartyId: partyId})
        .orderBy("-createdAt").limit(10).list())
    if (recent.length >= 10 && millis(now()) - millis(recent[9].createdAt) < 60000) return {accepted: false, busy: true}
    if (!one("mantle.party.Party", {partyId})) create("mantle.party.Party", {partyId, partyTypeEnumId: "PtyOrganization"})
    const issues = ec.resource.script("component://mr-mantle/service/mantle/smithy/SmithyIssues.js")({
        core, methods: {}, text: x => String(x ?? ""), flag: x => x === true || x === "Y"
    })
    issues.fileIssue({r: {repo, git}, partyId, title: d.title, source: d.body,
        confidential: true, confirmed: true, canModerate: false})
    create(F + "ForumOperationReceipt", {...receipt, payloadHash, resultJson: JSON.stringify(accepted)})
    return accepted
}

function submit(siteId) {
    const web = ec.web, request = web.request
    web.response.setHeader("Cache-Control", "no-store")
    const refuse = () => web.sendJsonResponse({accepted: false})
    if (ec.user.userId || request.getHeader("cookie") || request.getHeader("authorization") ||
        request.getHeader("origin") || request.getHeader("x-app-report") !== "1") return refuse()
    const d = inputOf(web.parameters.packet)
    if (!d) return refuse()
    let config
    try { config = JSON.parse(ec.resource.getLocationText("component://mr-pass/conf/anonymous-reports.json", false)) }
    catch { return refuse() }
    const was = ec.artifactExecution.disableAuthz()
    let result
    try { result = file(siteId, config, d) }
    finally { if (!was) ec.artifactExecution.enableAuthz() }
    web.sendJsonResponse(result)
}
;({submit})
