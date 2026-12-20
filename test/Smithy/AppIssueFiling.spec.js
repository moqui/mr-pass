// CC0 1.0 Universal plus Grant of Patent License. See LICENSE.md.
// Regression spec for confidential report Requests, client MonitorIncident EECA filing, and incident linking:
// - Manual reports create confidential SmithyIssue + CommunicationEvent + typed Request +
//   RequestCommEvent + RequestWorkEffort + RecordTag rows.
// - EECA on MonitorIncident (source='client') files one confidential SmithyIssue + Request +
//   RequestRecord + RequestWorkEffort + RecordTag rows + ReportEvidence (source='monitor');
//   subsequent updates sync status without duplicating; non-client incidents are ignored.
// - Manual reports match open client incidents by attached evidence first, else product+version,
//   and link via RequestRecord without merging or leaking confidential report text.
// Run: ./moq test mr-pass --spec AppIssueFiling
const SITE = "TEST_APP_ISSUES"
const projects = {}

spec({
    requires: ["git"],
    setupSpec() {
        login("john.doe")
        const fixture = ec.resource.script("component://mr-pass/test/Smithy/SmithyFixtures.js")
        fixture.site(SITE, "issues.example.test")
        const group = fixture.group(SITE, "demo-products", "private")
        for (const slug of ["demo-manual", "demo-auto", "demo-match"]) {
            const repo = fixture.repository(SITE, group, slug, "private")
            fixture.issuesOn(SITE, repo.repositoryId)
            projects[slug] = {id: repo.repositoryId, path: repo.repositoryPath, slug}
        }
    }
})

function sendManual(slug, packet) {
    const repo = projects[slug]
    // Clear the per-reporter forum post cooldown between back-to-back test reports (no sleeps).
    ec.entity
        .find("mantle.forum.ForumMemberState")
        .condition("siteId", SITE)
        .disableAuthz()
        .updateAll({lastPostedDate: null})
    const config = JSON.stringify({enabled: true, projects: {[repo.path]: {repositoryId: repo.id}}})
    const results = parallel(
        1,
        (_thread, input) => {
            let response = null
            const context = {
                user: ec.user,
                artifactExecution: ec.artifactExecution,
                logger: ec.logger,
                web: {
                    request: {getHeader: key => (key === "x-app-report" ? "1" : null)},
                    parameters: {packet: input.packet},
                    response: {setHeader: () => {}},
                    sendJsonResponse: data => {
                        response = data
                    }
                },
                resource: {
                    getLocationText: path => {
                        if (path !== "component://mr-pass/conf/anonymous-reports.json") {
                            throw new Error("Unexpected config path: " + path)
                        }
                        return input.config
                    },
                    script: path => ec.resource.script(path)
                }
            }
            const source = ec.resource.getLocationText("component://mr-pass/screen/Smithy/AnonymousReports.js")
            const submit = new Function("ec", source + "\nreturn submit")(context)
            submit(input.siteId)
            return response
        },
        {siteId: SITE, config, packet: JSON.stringify({project: repo.path, confidential: true, format: "local.issue.v1", ...packet})},
        {transaction: true, timeout: 30}
    )
    return results[0]
}

function tagCodesOf(requestId) {
    const tags = Array.from(
        ec.entity
            .find("mantle.record.RecordTag")
            .condition({recordEntityName: "mantle.request.Request", recordId: requestId, thruDate: null})
            .disableAuthz()
            .list()
    )
    return tags
        .map(tag => {
            const def = ec.entity
                .find("mantle.record.RecordTagDefinition")
                .condition("recordTagDefinitionId", tag.recordTagDefinitionId)
                .disableAuthz()
                .one()
            return def?.tagCode || null
        })
        .filter(Boolean)
        .sort()
}

function requestForIssue(repositoryId, issueNumber) {
    const issue = ec.entity
        .find("mantle.smithy.SmithyIssue")
        .condition({repositoryId, issueNumber})
        .disableAuthz()
        .one()
    if (!issue) return null
    const rw = ec.entity
        .find("mantle.request.RequestWorkEffort")
        .condition("workEffortId", issue.workEffortId)
        .disableAuthz()
        .one()
    const req = rw
        ? ec.entity.find("mantle.request.Request").condition("requestId", rw.requestId).disableAuthz().one()
        : null
    const rce = rw
        ? ec.entity
              .find("mantle.request.RequestCommEvent")
              .condition({requestId: rw.requestId, communicationEventId: issue.rootCommEventId})
              .disableAuthz()
              .one()
        : null
    return {issue, req, rw, rce, tags: req ? tagCodesOf(req.requestId) : []}
}

feature("P2: manual reports create a confidential issue, typed Request, comm/work links and tags", {
    when() {
        const repoId = projects["demo-manual"].id
        const cases = [
            {reason: "incorrect", expectedType: "RqtBugFix", op: "10000001-bbbb-4000-8000-eeeeeeeeeeee", title: "Wrong total"},
            {reason: "missing", expectedType: "RqtNewFeature", op: "10000002-bbbb-4000-8000-eeeeeeeeeeee", title: "Missing filter"},
            {reason: "other", expectedType: "RqtSupport", op: "10000003-bbbb-4000-8000-eeeeeeeeeeee", title: "Need guidance"}
        ]
        const results = cases.map((c, idx) => {
            const reply = sendManual("demo-manual", {
                operationId: c.op,
                reason: c.reason,
                title: c.title,
                body: "Private report body " + c.reason
            })
            const ev = ec.entity
                .find("pass.smithy.ReportEvidence")
                .condition({siteId: SITE, repositoryId: repoId, source: "manual", operationId: c.op})
                .disableAuthz()
                .one()
            const linked = ev ? requestForIssue(repoId, ev.issueNumber) : null
            return {
                expectedType: c.expectedType,
                reason: c.reason,
                reply,
                confidential: linked?.issue?.confidential || null,
                requestTypeEnumId: linked?.req?.requestTypeEnumId || null,
                requestStatusId: linked?.req?.statusId || null,
                requestDescription: linked?.req?.description || null,
                hasCommLink: !!linked?.rce,
                hasWorkLink: !!linked?.rw,
                tags: linked?.tags || []
            }
        })
        return {results}
    },
    then({results}) {
        results.length === 3
        results.every(r => r.reply?.accepted === true)
        results.every(r => r.confidential === "Y")
        results.every(r => r.requestTypeEnumId === r.expectedType)
        results.every(r => r.requestStatusId === "ReqSubmitted")
        results.every(r => r.requestDescription == null)
        results.every(r => r.hasCommLink === true)
        results.every(r => r.hasWorkLink === true)
        results.every(r => r.tags.includes("manual") && r.tags.includes(r.reason) && r.tags.includes("demo-manual"))
    }
})

feature("P3: client MonitorIncident triggers EECA filing, deduplicates on updates, and ignores non-client incidents", {
    when() {
        const repoId = projects["demo-auto"].id
        const serverIncId = "INC_SRV_" + ec.user.randomString(6)
        ec.service
            .sync()
            .name("create#moqui.monitor.MonitorIncident")
            .parameters({
                monitorIncidentId: serverIncId,
                title: "Server error spike",
                severity: "major",
                statusId: "MicOpen",
                source: "regression",
                serviceName: "demo-auto",
                version: "1.0.0",
                detectedDate: ec.user.nowTimestamp
            })
            .disableAuthz()
            .call()
        const afterServer = ec.entity
            .find("mantle.smithy.SmithyIssue")
            .condition({repositoryId: repoId})
            .disableAuthz()
            .list().length

        // Client incident + MonitorRegression opens one confidential issue + Request + RequestRecord + ReportEvidence + tags
        const clientIncId = "INC_CLI_" + ec.user.randomString(6)
        ec.service
            .sync()
            .name("create#moqui.monitor.MonitorIncident")
            .parameters({
                monitorIncidentId: clientIncId,
                title: "Completion drop in ExampleTask",
                severity: "major",
                statusId: "MicOpen",
                source: "client",
                serviceName: "demo-auto",
                version: "1.1.0",
                detectedDate: ec.user.nowTimestamp
            })
            .disableAuthz()
            .call()
        const regParams = {
            monitorRegressionId: "REG_CLI_" + ec.user.randomString(6),
            serviceName: "demo-auto",
            metric: "completion",
            baselineVersion: "1.0.0",
            candidateVersion: "1.1.0",
            baselineValue: 0.95,
            candidateValue: 0.62,
            statusId: "MrgOpen",
            monitorIncidentId: clientIncId
        }
        const regEntity = ec.entity.makeValue("moqui.monitor.MonitorRegression")
        if (regEntity.getEntityDefinition?.()?.isField?.("subject")) {
            regParams.subject = "demo-auto:ExampleTask/step1/timeout"
        }
        ec.service.sync().name("create#moqui.monitor.MonitorRegression").parameters(regParams).disableAuthz().call()
        // Trigger an update on the incident so the EECA refreshes evidence and signal-type tag from the regression
        ec.service
            .sync()
            .name("update#moqui.monitor.MonitorIncident")
            .parameters({monitorIncidentId: clientIncId, severity: "critical"})
            .disableAuthz()
            .call()

        const issuesAfterCreate = Array.from(
            ec.entity.find("mantle.smithy.SmithyIssue").condition({repositoryId: repoId}).disableAuthz().list()
        )
        const evAfterCreate = Array.from(
            ec.entity
                .find("pass.smithy.ReportEvidence")
                .condition({siteId: SITE, repositoryId: repoId, source: "monitor", operationId: clientIncId})
                .disableAuthz()
                .list()
        )
        const recLinks = Array.from(
            ec.entity
                .find("mantle.request.RequestRecord")
                .condition({recordEntityName: "moqui.monitor.MonitorIncident", recordId: clientIncId})
                .disableAuthz()
                .list()
        )
        const reqInitial = recLinks[0]
            ? ec.entity.find("mantle.request.Request").condition("requestId", recLinks[0].requestId).disableAuthz().one()
            : null
        const initialTags = reqInitial ? tagCodesOf(reqInitial.requestId) : []

        // Update incident to MicResolved -> updates Request & WorkEffort status, no duplicate issue
        ec.service
            .sync()
            .name("update#moqui.monitor.MonitorIncident")
            .parameters({monitorIncidentId: clientIncId, statusId: "MicResolved"})
            .disableAuthz()
            .call()
        const reqResolved = reqInitial
            ? ec.entity.find("mantle.request.Request").condition("requestId", reqInitial.requestId).disableAuthz().one()
            : null
        const taskResolved = issuesAfterCreate[0]
            ? ec.entity
                  .find("mantle.work.effort.WorkEffort")
                  .condition("workEffortId", issuesAfterCreate[0].workEffortId)
                  .disableAuthz()
                  .one()
            : null

        // Reopen incident -> Request and WorkEffort reopen, still only 1 issue and 1 ReportEvidence
        ec.service
            .sync()
            .name("update#moqui.monitor.MonitorIncident")
            .parameters({monitorIncidentId: clientIncId, statusId: "MicReopened"})
            .disableAuthz()
            .call()
        const issuesAfterUpdates = Array.from(
            ec.entity.find("mantle.smithy.SmithyIssue").condition({repositoryId: repoId}).disableAuthz().list()
        )
        const evAfterUpdates = Array.from(
            ec.entity
                .find("pass.smithy.ReportEvidence")
                .condition({siteId: SITE, repositoryId: repoId, source: "monitor", operationId: clientIncId})
                .disableAuthz()
                .list()
        )
        const reqReopened = reqInitial
            ? ec.entity.find("mantle.request.Request").condition("requestId", reqInitial.requestId).disableAuthz().one()
            : null
        const taskReopened = issuesAfterCreate[0]
            ? ec.entity
                  .find("mantle.work.effort.WorkEffort")
                  .condition("workEffortId", issuesAfterCreate[0].workEffortId)
                  .disableAuthz()
                  .one()
            : null

        return {
            afterServer,
            issueCountCreate: issuesAfterCreate.length,
            confidential: issuesAfterCreate[0]?.confidential || null,
            evCountCreate: evAfterCreate.length,
            evIssueMatch: evAfterCreate[0]?.issueNumber === issuesAfterCreate[0]?.issueNumber,
            recLinkCount: recLinks.length,
            reqType: reqInitial?.requestTypeEnumId || null,
            reqStatusInitial: reqInitial?.statusId || null,
            initialTags,
            reqStatusResolved: reqResolved?.statusId || null,
            taskStatusResolved: taskResolved?.statusId || null,
            issueCountFinal: issuesAfterUpdates.length,
            evCountFinal: evAfterUpdates.length,
            reqStatusReopened: reqReopened?.statusId || null,
            taskStatusReopened: taskReopened?.statusId || null
        }
    },
    then({
        afterServer,
        issueCountCreate,
        confidential,
        evCountCreate,
        evIssueMatch,
        recLinkCount,
        reqType,
        reqStatusInitial,
        initialTags,
        reqStatusResolved,
        taskStatusResolved,
        issueCountFinal,
        evCountFinal,
        reqStatusReopened,
        taskStatusReopened
    }) {
        afterServer === 0
        issueCountCreate === 1
        confidential === "Y"
        evCountCreate === 1
        evIssueMatch === true
        recLinkCount === 1
        reqType === "RqtBugFix"
        reqStatusInitial === "ReqSubmitted"
        initialTags.includes("auto")
        initialTags.includes("completion")
        initialTags.includes("demo-auto")
        reqStatusResolved === "ReqCompleted"
        taskStatusResolved === "WeComplete"
        issueCountFinal === 1
        evCountFinal === 1
        reqStatusReopened === "ReqInProgress"
        taskStatusReopened === "WeInProgress"
    }
})

feature("P4: manual reports link to open client incidents by evidence first, else product+version, without merging or leaking text", {
    when() {
        const repoId = projects["demo-match"].id
        const incA = "INC_MA_" + ec.user.randomString(6)
        const incB = "INC_MB_" + ec.user.randomString(6)

        // Incident A (version 2.0.0) has evidence matching ui.list.load / data / failed
        ec.service
            .sync()
            .name("create#moqui.monitor.MonitorIncident")
            .parameters({
                monitorIncidentId: incA,
                title: "List load failures in demo-match",
                severity: "major",
                statusId: "MicOpen",
                source: "client",
                serviceName: "demo-match",
                version: "2.0.0",
                detectedDate: new Date(Date.now() - 120000)
            })
            .disableAuthz()
            .call()
        ec.service
            .sync()
            .name("create#moqui.monitor.MonitorIncidentEvidence")
            .parameters({
                monitorIncidentId: incA,
                evidenceSeqId: "01",
                evidenceDate: ec.user.nowTimestamp,
                kind: "regression",
                refId: "demo-match:ui.list.load/data/failed",
                summary: "Completion drop on ui.list.load/data/failed"
            })
            .disableAuthz()
            .call()
        const regAParams = {
            monitorRegressionId: "REG_MA_" + ec.user.randomString(6),
            serviceName: "demo-match",
            metric: "completion",
            baselineVersion: "1.9.0",
            candidateVersion: "2.0.0",
            baselineValue: 0.96,
            candidateValue: 0.55,
            statusId: "MrgOpen",
            monitorIncidentId: incA
        }
        const regAVal = ec.entity.makeValue("moqui.monitor.MonitorRegression")
        if (regAVal.getEntityDefinition?.()?.isField?.("subject")) {
            regAParams.subject = "demo-match:ui.list.load/data/failed"
        }
        ec.service.sync().name("create#moqui.monitor.MonitorRegression").parameters(regAParams).disableAuthz().call()

        // Incident B (version 2.1.0) is for a different action
        ec.service
            .sync()
            .name("create#moqui.monitor.MonitorIncident")
            .parameters({
                monitorIncidentId: incB,
                title: "Media play stall in demo-match",
                severity: "major",
                statusId: "MicOpen",
                source: "client",
                serviceName: "demo-match",
                version: "2.1.0",
                detectedDate: ec.user.nowTimestamp
            })
            .disableAuthz()
            .call()
        ec.service
            .sync()
            .name("create#moqui.monitor.MonitorIncidentEvidence")
            .parameters({
                monitorIncidentId: incB,
                evidenceSeqId: "01",
                evidenceDate: ec.user.nowTimestamp,
                kind: "regression",
                refId: "demo-match:ui.media.play/ui/timeout",
                summary: "Timeout on ui.media.play"
            })
            .disableAuthz()
            .call()

        // Manual report 1: version 2.1.0 BUT attached evidence matches Incident A -> Priority 1 (evidence) wins!
        const canary1 = "CONFIDENTIAL_CANARY_EVIDENCE_TEXT"
        const op1 = "20000001-bbbb-4000-8000-eeeeeeeeeeee"
        const r1 = sendManual("demo-match", {
            operationId: op1,
            reason: "incorrect",
            version: "2.1.0",
            title: "List failed to load",
            body: canary1,
            evidence: {mode: "once", events: [{action: "ui.list.load", step: "data", outcome: "failed", ms: 85}]}
        })
        const ev1 = ec.entity
            .find("pass.smithy.ReportEvidence")
            .condition({siteId: SITE, repositoryId: repoId, source: "manual", operationId: op1})
            .disableAuthz()
            .one()
        const manual1 = requestForIssue(repoId, ev1.issueNumber)
        const linksA = Array.from(
            ec.entity
                .find("mantle.request.RequestRecord")
                .condition({recordEntityName: "moqui.monitor.MonitorIncident", recordId: incA})
                .disableAuthz()
                .list()
        ).map(l => l.requestId)

        // Check no confidential text leaked into Incident A's issue, task, or incident record
        const incAEv = ec.entity
            .find("pass.smithy.ReportEvidence")
            .condition({siteId: SITE, repositoryId: repoId, source: "monitor", operationId: incA})
            .disableAuthz()
            .one()
        const incAIssue = requestForIssue(repoId, incAEv.issueNumber)
        const incAComm = ec.entity
            .find("mantle.party.communication.CommunicationEvent")
            .condition("communicationEventId", incAIssue.issue.rootCommEventId)
            .disableAuthz()
            .one()
        const incARow = ec.entity
            .find("moqui.monitor.MonitorIncident")
            .condition("monitorIncidentId", incA)
            .disableAuthz()
            .one()

        // Manual report 2: no matching evidence, version 2.1.0 -> Priority 2 (product + version) matches Incident B
        const canary2 = "CONFIDENTIAL_CANARY_VERSION_TEXT"
        const op2 = "20000002-bbbb-4000-8000-eeeeeeeeeeee"
        const r2 = sendManual("demo-match", {
            operationId: op2,
            reason: "other",
            version: "2.1.0",
            title: "General note on 2.1.0",
            body: canary2
        })
        const ev2 = ec.entity
            .find("pass.smithy.ReportEvidence")
            .condition({siteId: SITE, repositoryId: repoId, source: "manual", operationId: op2})
            .disableAuthz()
            .one()
        const manual2 = requestForIssue(repoId, ev2.issueNumber)
        const linksB = Array.from(
            ec.entity
                .find("mantle.request.RequestRecord")
                .condition({recordEntityName: "moqui.monitor.MonitorIncident", recordId: incB})
                .disableAuthz()
                .list()
        ).map(l => l.requestId)

        // Resolve Incident B and verify a new manual report on 2.1.0 does NOT link to the resolved incident
        ec.service
            .sync()
            .name("update#moqui.monitor.MonitorIncident")
            .parameters({monitorIncidentId: incB, statusId: "MicResolved"})
            .disableAuthz()
            .call()
        const op3 = "20000003-bbbb-4000-8000-eeeeeeeeeeee"
        sendManual("demo-match", {
            operationId: op3,
            reason: "other",
            version: "2.1.0",
            title: "After resolve",
            body: "After resolve body"
        })
        const ev3 = ec.entity
            .find("pass.smithy.ReportEvidence")
            .condition({siteId: SITE, repositoryId: repoId, source: "manual", operationId: op3})
            .disableAuthz()
            .one()
        const manual3 = requestForIssue(repoId, ev3.issueNumber)
        const links3 = Array.from(
            ec.entity
                .find("mantle.request.RequestRecord")
                .condition({requestId: manual3.req.requestId, recordEntityName: "moqui.monitor.MonitorIncident"})
                .disableAuthz()
                .list()
        )

        return {
            r1,
            r2,
            manual1ReqId: manual1.req.requestId,
            incAReqId: incAIssue.req.requestId,
            manual1IssueNum: manual1.issue.issueNumber,
            incAIssueNum: incAIssue.issue.issueNumber,
            linksA,
            leaked1:
                String(incAComm?.body || "").includes(canary1) ||
                String(incARow?.summary || "").includes(canary1) ||
                String(incAEv?.evidenceJson || "").includes(canary1),
            manual2ReqId: manual2.req.requestId,
            linksB,
            links3Count: links3.length
        }
    },
    then({r1, r2, manual1ReqId, incAReqId, manual1IssueNum, incAIssueNum, linksA, leaked1, manual2ReqId, linksB, links3Count}) {
        r1.accepted === true
        r2.accepted === true
        // Linked via RequestRecord, NEVER merged into one Request or one Issue
        manual1ReqId !== incAReqId
        manual1IssueNum !== incAIssueNum
        linksA.includes(incAReqId)
        linksA.includes(manual1ReqId)
        !linksB.includes(manual1ReqId)
        leaked1 === false
        linksB.includes(manual2ReqId)
        links3Count === 0
    }
})
