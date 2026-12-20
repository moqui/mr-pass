// CC0 1.0 Universal plus Grant of Patent License. See LICENSE.md.
// App issue filing and manual-report linking:
// - Manual reports: create a typed mantle.request.Request linked to the issue's CommunicationEvent
//   (RequestCommEvent) and WorkEffort (RequestWorkEffort), with RecordTag rows.
// - Client incidents: file or update one confidential SmithyIssue + Request + RequestRecord +
//   RequestWorkEffort + RecordTag rows + ReportEvidence (source=monitor, operationId=monitorIncidentId).
// - Matching: link a manual report to an open client MonitorIncident by attached evidence first,
//   else by product and version, via RequestRecord without merging or exposing report text.
const EVIDENCE = "pass.smithy.ReportEvidence"
const REQUEST = "mantle.request.Request"
const REQUEST_COMM = "mantle.request.RequestCommEvent"
const REQUEST_WORK = "mantle.request.RequestWorkEffort"
const REQUEST_RECORD = "mantle.request.RequestRecord"
const TAG_DEF = "mantle.record.RecordTagDefinition"
const RECORD_TAG = "mantle.record.RecordTag"
const INCIDENT = "moqui.monitor.MonitorIncident"
const REGRESSION = "moqui.monitor.MonitorRegression"
const INCIDENT_EVIDENCE = "moqui.monitor.MonitorIncidentEvidence"
const OPEN_INCIDENT_STATUSES = ["MicOpen", "MicMitigating", "MicMonitoring", "MicReopened"]
const CLOSED_WORK_STATUSES = ["WeComplete", "WeClosed", "WeCancelled"]
const DEFAULT_ORG_ID = "PassReportOrg"

const text = value => (value == null ? "" : String(value))
const lower = value => text(value).trim().toLowerCase()

function core() {
    return ec.resource.script("component://mr-mantle/service/mantle/smithy/SmithyCore.js")
}

function requestTypeForReason(reason) {
    const code = lower(reason)
    if (code === "missing" || code === "feature") return "RqtNewFeature"
    if (code === "other" || code === "support") return "RqtSupport"
    return "RqtBugFix"
}

function productCodeOf(repo, fallback) {
    return (
        text(repo?.componentName).trim() ||
        text(repo?.slug).trim() ||
        text(fallback).trim().split("/").pop() ||
        null
    )
}

function isInternalOrg(partyId) {
    if (!partyId) return false
    return !!ec.entity
        .find("mantle.party.PartyRole")
        .condition({partyId, roleTypeId: "OrgInternal"})
        .disableAuthz()
        .one()
}

function resolveOrganizationPartyId(workEffort) {
    if (workEffort?.rootWorkEffortId) {
        const root = ec.entity
            .find("mantle.work.effort.WorkEffort")
            .condition("workEffortId", workEffort.rootWorkEffortId)
            .disableAuthz()
            .one()
        if (isInternalOrg(root?.organizationPartyId)) return root.organizationPartyId
    }
    if (isInternalOrg(workEffort?.organizationPartyId)) return workEffort.organizationPartyId
    const existing = Array.from(
        ec.entity
            .find("mantle.party.PartyRole")
            .condition("roleTypeId", "OrgInternal")
            .orderBy("partyId")
            .limit(1)
            .disableAuthz()
            .list()
    )[0]
    if (existing?.partyId) return existing.partyId
    if (!ec.entity.find("mantle.party.Party").condition("partyId", DEFAULT_ORG_ID).disableAuthz().one()) {
        ec.entity
            .makeValue("mantle.party.Party")
            .setFields({partyId: DEFAULT_ORG_ID, partyTypeEnumId: "PtyOrganization"}, true, null, null)
            .create()
        ec.entity
            .makeValue("mantle.party.Organization")
            .setFields({partyId: DEFAULT_ORG_ID, organizationName: "Report Organization"}, true, null, null)
            .create()
    }
    ec.entity
        .makeValue("mantle.party.PartyRole")
        .setFields({partyId: DEFAULT_ORG_ID, roleTypeId: "OrgInternal"}, true, null, null)
        .create()
    return DEFAULT_ORG_ID
}

function cleanTagCode(value) {
    const cleaned = text(value)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._:/-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60)
    return cleaned || null
}

function tagRequest(requestId, organizationPartyId, rawTags) {
    if (!requestId || !organizationPartyId) return []
    const forum = core().forum
    const stamp = forum.now()
    const codes = Array.from(new Set((rawTags || []).map(cleanTagCode).filter(Boolean)))
    const applied = []
    for (const tagCode of codes) {
        let def = ec.entity
            .find(TAG_DEF)
            .condition({organizationPartyId, tagCode})
            .disableAuthz()
            .one()
        if (!def) {
            const recordTagDefinitionId =
                "RT" + forum.hash(JSON.stringify([organizationPartyId, tagCode])).slice(0, 32)
            def = ec.entity
                .find(TAG_DEF)
                .condition("recordTagDefinitionId", recordTagDefinitionId)
                .disableAuthz()
                .one()
            if (!def) {
                ec.entity
                    .makeValue(TAG_DEF)
                    .setFields(
                        {
                            recordTagDefinitionId,
                            organizationPartyId,
                            tagCode,
                            description: tagCode
                        },
                        true,
                        null,
                        null
                    )
                    .create()
                def = ec.entity
                    .find(TAG_DEF)
                    .condition("recordTagDefinitionId", recordTagDefinitionId)
                    .disableAuthz()
                    .one()
            }
        }
        if (!def || def.retiredDate != null) continue
        const existing = ec.entity
            .find(RECORD_TAG)
            .condition({
                recordEntityName: REQUEST,
                recordId: requestId,
                recordTagDefinitionId: def.recordTagDefinitionId,
                thruDate: null
            })
            .disableAuthz()
            .one()
        if (!existing) {
            ec.entity
                .makeValue(RECORD_TAG)
                .setFields(
                    {
                        recordEntityName: REQUEST,
                        recordId: requestId,
                        organizationPartyId,
                        recordTagDefinitionId: def.recordTagDefinitionId,
                        fromDate: stamp
                    },
                    true,
                    null,
                    null
                )
                .create()
        }
        applied.push(tagCode)
    }
    return applied
}

function ensureRequestRecord(requestId, recordEntityName, recordId) {
    if (!requestId || !recordEntityName || !recordId) return
    const existing = ec.entity
        .find(REQUEST_RECORD)
        .condition({requestId, recordEntityName, recordId})
        .disableAuthz()
        .one()
    if (existing) return
    ec.entity
        .makeValue(REQUEST_RECORD)
        .setFields(
            {
                requestId,
                recordEntityName,
                recordId,
                linkedDate: core().forum.now()
            },
            true,
            null,
            null
        )
        .create()
}

// ===== match manual report to open client MonitorIncident =====
function serviceMatchesProduct(serviceName, repo, project) {
    const svc = lower(serviceName)
    if (!svc) return false
    const candidates = [repo?.componentName, repo?.slug, repo?.repositoryPath, project].map(lower).filter(Boolean)
    return candidates.some(name => name === svc || name.endsWith("/" + svc))
}

function subjectTokens(value) {
    return lower(value)
        .split(/[:/,\s]+/)
        .filter(Boolean)
}

function regressionSubject(row) {
    try {
        return text(row.subject)
    } catch {
        return ""
    }
}

function matchOpenIncident(o) {
    const {repo, project, version, reason, evidence, groupCode} = o
    const openIncidents = Array.from(
        ec.entity
            .find(INCIDENT)
            .condition("source", "client")
            .condition("statusId", "in", OPEN_INCIDENT_STATUSES)
            .orderBy("-detectedDate,-monitorIncidentId")
            .limit(200)
            .disableAuthz()
            .list()
    ).filter(inc => serviceMatchesProduct(inc.serviceName, repo, project))
    if (!openIncidents.length) return null

    const events = Array.isArray(evidence?.events) ? evidence.events : []
    const actions = Array.from(new Set(events.map(e => lower(e.action)).filter(Boolean)))
    const steps = Array.from(new Set(events.map(e => lower(e.step)).filter(Boolean)))
    const outcomes = Array.from(
        new Set(events.map(e => lower(e.outcome)).filter(val => val && val !== "ok"))
    )
    const reasonCode = lower(reason)
    const groupLower = lower(groupCode)
    const hasEvidenceSignals =
        actions.length > 0 || steps.length > 0 || outcomes.length > 0 || !!reasonCode || (!!groupLower && groupLower !== "manual")

    // Priority 1: match by attached evidence (task, activity, step, reason against regression subject / incident evidence)
    if (hasEvidenceSignals) {
        let best = null
        let bestScore = 0
        for (const inc of openIncidents) {
            const regressions = Array.from(
                ec.entity
                    .find(REGRESSION)
                    .condition("monitorIncidentId", inc.monitorIncidentId)
                    .disableAuthz()
                    .list()
            )
            const evRows = Array.from(
                ec.entity
                    .find(INCIDENT_EVIDENCE)
                    .condition("monitorIncidentId", inc.monitorIncidentId)
                    .disableAuthz()
                    .list()
            )
            const blobParts = [inc.title, inc.summary]
            const tokenSet = new Set()
            const metrics = new Set()
            for (const reg of regressions) {
                const subj = regressionSubject(reg)
                if (subj) {
                    blobParts.push(subj)
                    for (const tok of subjectTokens(subj)) tokenSet.add(tok)
                }
                if (reg.metric) metrics.add(lower(reg.metric))
            }
            for (const ev of evRows) {
                for (const part of [ev.refId, ev.summary, ev.detailJson]) {
                    if (!part) continue
                    blobParts.push(part)
                    for (const tok of subjectTokens(part)) tokenSet.add(tok)
                }
            }
            const haystack = lower(blobParts.filter(Boolean).join(" "))
            let score = 0
            let matchedAction = false
            let matchedReason = false
            if (groupLower && groupLower !== "manual" && haystack.includes(groupLower)) {
                score += 10
                matchedAction = true
            }
            for (const action of actions) {
                if (tokenSet.has(action) || haystack.includes(action)) {
                    score += 6
                    matchedAction = true
                }
            }
            if (reasonCode && (tokenSet.has(reasonCode) || haystack.includes(reasonCode))) {
                score += 4
                matchedReason = true
            }
            if (reasonCode === "slow" && metrics.has("cost_p50")) {
                score += 3
                matchedReason = true
            }
            if (reasonCode === "unresponsive" && metrics.has("frustration_rate")) {
                score += 3
                matchedReason = true
            }
            for (const outcome of outcomes) {
                if (tokenSet.has(outcome)) {
                    score += 2
                    matchedReason = true
                }
            }
            if (matchedAction || matchedReason) {
                for (const step of steps) {
                    if (tokenSet.has(step)) score += 3
                }
            }
            if (score > bestScore) {
                bestScore = score
                best = inc
            }
        }
        if (best) return {incident: best, matchKind: "evidence"}
    }

    // Priority 2: fallback to app/product and version
    const wantedVersion = lower(version)
    if (wantedVersion) {
        for (const inc of openIncidents) {
            if (lower(inc.version) === wantedVersion) return {incident: inc, matchKind: "product_version"}
            const regressions = Array.from(
                ec.entity
                    .find(REGRESSION)
                    .condition("monitorIncidentId", inc.monitorIncidentId)
                    .disableAuthz()
                    .list()
            )
            if (regressions.some(reg => lower(reg.candidateVersion) === wantedVersion)) {
                return {incident: inc, matchKind: "product_version"}
            }
        }
    }
    return null
}

// ===== manual report Request, links, tags, and open incident link =====
function recordManualReport(o) {
    const {siteId, repo, partyId, filed, item, evidence, groupCode} = o
    if (!filed?.workEffortId || !filed?.rootCommEventId) return null
    const workEffort = ec.entity
        .find("mantle.work.effort.WorkEffort")
        .condition("workEffortId", filed.workEffortId)
        .disableAuthz()
        .one()
    const organizationPartyId = resolveOrganizationPartyId(workEffort)
    const requestId = ec.entity.sequencedIdPrimary(REQUEST)
    const requestTypeEnumId = requestTypeForReason(item?.reason)
    // Keep manual report body exclusively in the confidential CommunicationEvent / WorkEffort.
    const requestName = text(item?.title || "App report #" + filed.issueNumber).slice(0, 250)
    ec.entity
        .makeValue(REQUEST)
        .setFields(
            {
                requestId,
                organizationPartyId,
                requestTypeEnumId,
                statusId: "ReqSubmitted",
                requestName,
                requestDate: core().forum.now(),
                filedByPartyId: partyId || null
            },
            true,
            null,
            null
        )
        .create()
    ec.entity
        .makeValue(REQUEST_COMM)
        .setFields({requestId, communicationEventId: filed.rootCommEventId}, true, null, null)
        .create()
    ec.entity
        .makeValue(REQUEST_WORK)
        .setFields({requestId, workEffortId: filed.workEffortId}, true, null, null)
        .create()

    const signalTag = text(item?.reason).trim() || null
    const productTag = productCodeOf(repo, item?.project)
    tagRequest(requestId, organizationPartyId, ["manual", signalTag, productTag])

    const matched = matchOpenIncident({
        repo,
        project: item?.project,
        version: item?.version,
        reason: item?.reason,
        evidence,
        groupCode
    })
    if (matched?.incident?.monitorIncidentId) {
        // Link, never merge: keep manual report text isolated in its confidential issue.
        ensureRequestRecord(requestId, INCIDENT, matched.incident.monitorIncidentId)
    }
    return {
        requestId,
        requestTypeEnumId,
        matchedIncidentId: matched?.incident?.monitorIncidentId || null,
        matchKind: matched?.matchKind || null
    }
}

// ===== automatic confidential issue + Request for client MonitorIncident =====
function readReportConfig() {
    try {
        const raw = ec.resource.getLocationText("component://mr-pass/conf/anonymous-reports.json", false)
        if (raw) return JSON.parse(raw)
    } catch {
        // Optional config file; fall back to repository lookup.
    }
    try {
        const confVal = ec.factory.getConfValue("pass@anonymous-reports")
        if (confVal) return JSON.parse(confVal)
    } catch {
        // Ignore invalid conf value.
    }
    return null
}

function validPrivateTracker(repo) {
    if (!repo || repo.issuesEnabled !== "Y" || repo.visibilityEnumId !== "SmvPrivate") return null
    const git = ec.entity
        .find("moqui.resource.GitRepository")
        .condition("repositoryId", repo.repositoryId)
        .disableAuthz()
        .one()
    if (!git || git.archivedDate != null || !core().mounted(repo.siteId)) return null
    return {repo, git}
}

function resolveRepositoryForIncident(incident) {
    const serviceName = text(incident.serviceName).trim()
    if (!serviceName) return null
    const svcLower = serviceName.toLowerCase()
    const config = readReportConfig()
    if (config?.projects && typeof config.projects === "object") {
        for (const [projectPath, target] of Object.entries(config.projects)) {
            if (!target?.repositoryId) continue
            const matches =
                lower(target.serviceName) === svcLower ||
                lower(target.product) === svcLower ||
                lower(projectPath) === svcLower ||
                lower(projectPath).endsWith("/" + svcLower)
            if (!matches) continue
            const repo = ec.entity
                .find("mantle.smithy.SmithyRepository")
                .condition("repositoryId", target.repositoryId)
                .disableAuthz()
                .one()
            const valid = validPrivateTracker(repo)
            if (valid) return valid
        }
    }
    const candidates = Array.from(
        ec.entity
            .find("mantle.smithy.SmithyRepository")
            .condition({visibilityEnumId: "SmvPrivate", issuesEnabled: "Y"})
            .disableAuthz()
            .list()
    )
    for (const matcher of [
        r => lower(r.componentName) === svcLower,
        r => lower(r.slug) === svcLower,
        r => lower(r.repositoryPath) === svcLower || lower(r.repositoryPath).endsWith("/" + svcLower)
    ]) {
        const found = candidates.find(matcher)
        const valid = validPrivateTracker(found)
        if (valid) return valid
    }
    return null
}

function requestStatusForIncident(incidentStatusId, currentStatusId) {
    if (incidentStatusId === "MicResolved") return "ReqCompleted"
    if (incidentStatusId === "MicMitigating" || incidentStatusId === "MicMonitoring") return "ReqInProgress"
    if (incidentStatusId === "MicReopened") return currentStatusId === "ReqCompleted" ? "ReqInProgress" : currentStatusId || "ReqSubmitted"
    if (currentStatusId === "ReqCompleted") return "ReqInProgress"
    return currentStatusId || "ReqSubmitted"
}

function buildIncidentBody(incident, regressions) {
    const lines = [
        "Automatic client incident report (coded telemetry only).",
        "",
        "- Incident: `" + incident.monitorIncidentId + "`",
        "- Service: `" + (incident.serviceName || "unknown") + "`"
    ]
    if (incident.version) lines.push("- Version: `" + incident.version + "`")
    if (incident.severity) lines.push("- Severity: `" + incident.severity + "`")
    if (incident.statusId) lines.push("- Status: `" + incident.statusId + "`")
    if (regressions.length) {
        lines.push("", "### Regressions")
        for (const reg of regressions) {
            const subj = regressionSubject(reg)
            const parts = [reg.metric || "metric"]
            if (subj) parts.push("subject=" + subj)
            if (reg.baselineVersion || reg.candidateVersion) {
                parts.push("versions=" + (reg.baselineVersion || "-") + "->" + (reg.candidateVersion || "-"))
            }
            if (reg.baselineValue != null || reg.candidateValue != null) {
                parts.push("values=" + (reg.baselineValue ?? "-") + "->" + (reg.candidateValue ?? "-"))
            }
            if (reg.candidateSamples != null) parts.push("samples=" + reg.candidateSamples)
            if (reg.confidence != null) parts.push("confidence=" + reg.confidence)
            lines.push("- `" + parts.join(" ") + "`")
        }
    }
    return lines.join("\n")
}

function syncExistingStatus(incident, existingEvidence, repo, regressions) {
    const issue = ec.entity
        .find("mantle.smithy.SmithyIssue")
        .condition({repositoryId: repo.repositoryId, issueNumber: existingEvidence.issueNumber})
        .disableAuthz()
        .one()
    const links = Array.from(
        ec.entity
            .find(REQUEST_RECORD)
            .condition({recordEntityName: INCIDENT, recordId: incident.monitorIncidentId})
            .disableAuthz()
            .list()
    )
    let incRequest = null
    if (issue?.workEffortId) {
        for (const link of links) {
            const matchesWork = ec.entity
                .find(REQUEST_WORK)
                .condition({requestId: link.requestId, workEffortId: issue.workEffortId})
                .disableAuthz()
                .one()
            if (matchesWork) {
                incRequest = ec.entity.find(REQUEST).condition("requestId", link.requestId).disableAuthz().one()
                break
            }
        }
    }
    let reqStatus = incRequest?.statusId || null
    if (incRequest) {
        const targetReqStatus = requestStatusForIncident(incident.statusId, incRequest.statusId)
        if (targetReqStatus && targetReqStatus !== incRequest.statusId) {
            incRequest.set("statusId", targetReqStatus)
            incRequest.update()
            reqStatus = targetReqStatus
        }
        const primaryMetric = regressions[0]?.metric || null
        if (primaryMetric && incRequest.organizationPartyId) {
            tagRequest(incRequest.requestId, incRequest.organizationPartyId, ["auto", primaryMetric, productCodeOf(repo, incident.serviceName)])
        }
    }
    if (issue?.workEffortId) {
        const task = ec.entity
            .find("mantle.work.effort.WorkEffort")
            .condition("workEffortId", issue.workEffortId)
            .disableAuthz()
            .one()
        if (task) {
            const isClosed = CLOSED_WORK_STATUSES.includes(task.statusId)
            if (incident.statusId === "MicResolved" && !isClosed) {
                task.set("statusId", "WeComplete")
                task.update()
            } else if (incident.statusId !== "MicResolved" && isClosed) {
                task.set("statusId", "WeInProgress")
                task.update()
            }
        }
    }
    return {
        requestId: incRequest?.requestId || null,
        workEffortId: issue?.workEffortId || null,
        statusId: reqStatus
    }
}

function fileIncidentSystem(monitorIncidentId) {
    const empty = {
        filed: false,
        created: false,
        siteId: null,
        repositoryId: null,
        issueNumber: null,
        requestId: null,
        workEffortId: null,
        statusId: null
    }
    const incident = monitorIncidentId
        ? ec.entity.find(INCIDENT).condition("monitorIncidentId", monitorIncidentId).disableAuthz().one()
        : null
    if (!incident || incident.source !== "client") return empty
    const target = resolveRepositoryForIncident(incident)
    if (!target) return empty
    const {repo, git} = target
    const c = core()
    const {hash, now} = c.forum
    // Lock the repository row to serialize concurrent incident updates for the same repository.
    const lockedRepo = ec.entity
        .find("mantle.smithy.SmithyRepository")
        .condition("repositoryId", repo.repositoryId)
        .forUpdate(true)
        .disableAuthz()
        .one()
    if (!lockedRepo) return empty

    const regressions = Array.from(
        ec.entity
            .find(REGRESSION)
            .condition("monitorIncidentId", monitorIncidentId)
            .orderBy("monitorRegressionId")
            .disableAuthz()
            .list()
    )
    const primaryReg = regressions[0] || null
    const primarySubject = primaryReg ? regressionSubject(primaryReg) : ""
    const evidencePayload = {
        monitorIncidentId,
        serviceName: incident.serviceName || null,
        version: incident.version || null,
        severity: incident.severity || null,
        statusId: incident.statusId || null,
        regressions: regressions.map(reg => ({
            monitorRegressionId: reg.monitorRegressionId,
            metric: reg.metric || null,
            subject: regressionSubject(reg) || null,
            baselineVersion: reg.baselineVersion || null,
            candidateVersion: reg.candidateVersion || null,
            baselineValue: reg.baselineValue ?? null,
            candidateValue: reg.candidateValue ?? null,
            baselineSamples: reg.baselineSamples ?? null,
            candidateSamples: reg.candidateSamples ?? null,
            confidence: reg.confidence ?? null,
            magnitude: reg.magnitude ?? null,
            severity: reg.severity || null,
            statusId: reg.statusId || null
        }))
    }
    const key = {
        siteId: lockedRepo.siteId,
        repositoryId: lockedRepo.repositoryId,
        source: "monitor",
        operationId: monitorIncidentId
    }
    const existing = ec.entity.find(EVIDENCE).condition(key).disableAuthz().one()
    if (existing) {
        existing.setFields(
            {
                reasonCode: primaryReg?.metric || existing.reasonCode || null,
                groupCode: primarySubject || existing.groupCode || incident.serviceName || "monitor",
                evidenceJson: JSON.stringify(evidencePayload)
            },
            true,
            null,
            null
        )
        existing.update()
        const synced = syncExistingStatus(incident, existing, lockedRepo, regressions)
        return {
            filed: true,
            created: false,
            siteId: lockedRepo.siteId,
            repositoryId: lockedRepo.repositoryId,
            issueNumber: Number(existing.issueNumber),
            requestId: synced.requestId,
            workEffortId: synced.workEffortId,
            statusId: synced.statusId
        }
    }

    const partyId = "Monitor" + hash(lockedRepo.repositoryId).slice(0, 21)
    if (!ec.entity.find("mantle.party.Party").condition("partyId", partyId).disableAuthz().one()) {
        ec.entity
            .makeValue("mantle.party.Party")
            .setFields({partyId, partyTypeEnumId: "PtyOrganization"}, true, null, null)
            .create()
    }
    const title = text(
        incident.title ||
            "Client incident: " + (primarySubject || incident.serviceName || monitorIncidentId)
    )
        .replace(/[\r\n]+/g, " ")
        .trim()
        .slice(0, 200)
    const issues = ec.resource.script("component://mr-mantle/service/mantle/smithy/SmithyIssues.js")({
        core: c,
        methods: {},
        text,
        flag: x => x === true || x === "Y"
    })
    const filed = issues.fileIssue({
        r: {repo: lockedRepo, git},
        partyId,
        title,
        source: buildIncidentBody(incident, regressions),
        confidential: true,
        confirmed: true,
        canModerate: true
    })

    const workEffort = ec.entity
        .find("mantle.work.effort.WorkEffort")
        .condition("workEffortId", filed.workEffortId)
        .disableAuthz()
        .one()
    const organizationPartyId = resolveOrganizationPartyId(workEffort)
    const requestId = ec.entity.sequencedIdPrimary(REQUEST)
    const statusId = requestStatusForIncident(incident.statusId, null)
    ec.entity
        .makeValue(REQUEST)
        .setFields(
            {
                requestId,
                organizationPartyId,
                requestTypeEnumId: "RqtBugFix",
                statusId,
                requestName: title,
                requestDate: incident.detectedDate || now(),
                filedByPartyId: partyId
            },
            true,
            null,
            null
        )
        .create()
    ensureRequestRecord(requestId, INCIDENT, monitorIncidentId)
    ec.entity
        .makeValue(REQUEST_WORK)
        .setFields({requestId, workEffortId: filed.workEffortId}, true, null, null)
        .create()
    tagRequest(requestId, organizationPartyId, [
        "auto",
        primaryReg?.metric || null,
        productCodeOf(lockedRepo, incident.serviceName)
    ])

    const evRow = {
        ...key,
        issueNumber: filed.issueNumber,
        reasonCode: primaryReg?.metric || null,
        groupCode: primarySubject || incident.serviceName || "monitor",
        evidenceJson: JSON.stringify(evidencePayload),
        receivedAt: now()
    }
    ec.entity.makeValue(EVIDENCE).setFields(evRow, true, null, null).create()

    if (incident.statusId === "MicResolved" && workEffort && !CLOSED_WORK_STATUSES.includes(workEffort.statusId)) {
        workEffort.set("statusId", "WeComplete")
        workEffort.update()
    }

    return {
        filed: true,
        created: true,
        siteId: lockedRepo.siteId,
        repositoryId: lockedRepo.repositoryId,
        issueNumber: Number(filed.issueNumber),
        requestId,
        workEffortId: filed.workEffortId,
        statusId
    }
}

function fileIncident(monitorIncidentId) {
    return ec.artifactExecution.runAsSystem(() => fileIncidentSystem(monitorIncidentId))
}

;({recordManualReport, fileIncident, matchOpenIncident, requestTypeForReason})
