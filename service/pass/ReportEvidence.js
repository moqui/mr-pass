// CC0 1.0 Universal plus Grant of Patent License. See LICENSE.md.
const ENTITY = "pass.smithy.ReportEvidence"
const cutoff = () => new Date(ec.user.timestampMillis(ec.user.nowTimestamp) - 7 * 86400000)

// Local only. Never join client evidence to a user, infer impact from reporters, or dispatch repairs.
function review(siteId, repositoryId) {
    if (!ec.user.isInGroup("ADMIN") || !siteId || !repositoryId) throw new Error("Review denied")
    const repo = ec.entity.find("mantle.smithy.SmithyRepository").condition({siteId, repositoryId}).one()
    if (repo?.visibilityEnumId !== "SmvPrivate") throw new Error("Review denied")
    const groups = new Map()
    const truncated = []
    for (const source of ["manual", "shared"]) {
        const rows = Array.from(ec.entity.find(ENTITY).condition({siteId, repositoryId, source})
            .condition("receivedAt", "greater", cutoff()).orderBy("-receivedAt").limit(251).list())
        if (rows.length > 250) truncated.push(source)
        for (const row of rows.slice(0, 250)) {
            const key = row.groupCode
            if (!groups.has(key)) groups.set(key, {groupCode: key, reports: [], batches: 0, examples: []})
            const group = groups.get(key)
            if (source === "manual") group.reports.push({issueNumber: row.issueNumber, reason: row.reasonCode || null})
            else group.batches++
            if (group.examples.length < 2 && row.evidenceJson)
                group.examples.push({source, issueNumber: row.issueNumber || null, events: JSON.parse(row.evidenceJson).events})
        }
    }
    return {groups: Array.from(groups.values()), truncated}
}

function expire() {
    return ec.entity.find(ENTITY).condition("receivedAt", "less-equals", cutoff()).deleteAll()
}
;({review, expire})
