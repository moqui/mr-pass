/* Optional Git import worker. Only the site's operators may read its inventory or change the switch.
 * Never accept a URL, a file path or a credential from the browser. CC0 plus patent grant. */
const smithy = ec.resource.script("component://mr-pass/screen/Smithy/Smithy.js")
const {fail, portal, param, enc} = smithy
const {h, hidden} = ec.resource.script("component://mr-pass/screen/Smithy/SmithyForms.js")
function inventory(ref) {
    if (!ref.getExists()) return {}
    try {
        const status = JSON.parse(ref.getText())
        const rows = status.rows ?? {}
        if (typeof status !== "object" || Array.isArray(status) || typeof rows !== "object" || Array.isArray(rows) ||
            Object.entries(rows).some(([name, row]) => !/^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(name) ||
                [".", ".."].includes(name.split("/")[1]) || !row || typeof row !== "object" ||
                (row.conflicts != null && !Array.isArray(row.conflicts)))) return {unavailable: true}
        return status
    } catch {
        return {unavailable: true}
    }
}
function files(siteId) {
    if (!/^[A-Za-z0-9_-]+$/.test(siteId)) return null
    const dir = "runtime://smithy-sync/" + siteId + "/"
    const ref = name => ec.resource.getLocationReference(dir + name)
    const mode = ref("enabled")
    if (!mode.getExists()) return null
    const status = ref("status.json")
    return {mode, value: mode.getText().trim(), status: inventory(status)}
}
function change(siteId, bases) {
    if (!ec.user.userId || smithy.portal.attempt("findGitHubImports", {siteId, limit: 1}).error) fail()
    const data = files(siteId)
    const action = param("mode")
    if (!data || !["on", "off", "once"].includes(action)) fail()
    if (data.value !== param("previous")) fail("Conflict", "The setting changed. Refresh Imports and try again.")
    const pending = data.value.startsWith("once:") && data.value !== data.status.completedRequest
    if (pending && action !== "off") fail("Conflict", "Cancel the queued import before starting another.")
    let value = action
    if (action === "once") {
        const name = param("repository")
        if (data.value === "on" || !Object.hasOwn(data.status.rows || {}, name)) fail()
        value = "once:" + String(portal.operationId()).replace(/[^a-zA-Z0-9_-]/g, "") + ":" + name
    }
    data.mode.putText(value)
    smithy.seeOther((bases.smithy || "") + "/import")
}
/* siteImports has already checked the operator role through findGitHubImports. */
function panel(siteId, base) {
    const data = files(siteId)
    if (!data) return ""
    return render(data, base)
}
function render({status, value}, base, account = param("owner"), search = param("q")) {
    const on = value === "on"
    const queued = value.startsWith("once:") && value !== status.completedRequest
    const rows = status.rows || {}
    const names = Object.keys(rows).sort()
    const owners = [...new Set(names.map(n => n.split("/")[0]))]
    const owner = owners.includes(account) ? account : ""
    const term = String(search || "").trim()
    const q = term.replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/i, "").toLowerCase()
    const needsReview = n => ["review", "error"].includes(rows[n].state)
    const matches = names.filter(n => (!owner || n.startsWith(owner + "/")) &&
        (q.includes("/") ? n.toLowerCase() === q : n.toLowerCase().includes(q)))
        .sort((a, b) => Number(needsReview(b)) - Number(needsReview(a)))
    const done = names.filter(n => rows[n].state === "synced").length
    const issue = names.filter(needsReview).length
    const button = (mode, text, name = "") => h`<form class="smithy-inline" method="post" action="${base}/-/do/setGitHubSync">${hidden("moquiSessionToken", ec.web.sessionToken)}${hidden("previous", value)}${hidden("mode", mode)}${name ? hidden("repository", name) : ""}<button type="submit">${text}</button></form>`
    return h`<section class="card" id="SmithyGitHubSync"><h2>GitHub sync</h2>
    <p><strong>Automatic sync is ${on ? "on" : "off"}.</strong> ${on ? "Import new repositories and update branches and tags every 15 minutes." : "Existing repositories stay in Smithy."}</p>
    ${queued ? h`<p role="status">Queued ${value.split(":").pop()} for the next run.</p>${button("off", "Cancel import")}` : button(on ? "off" : "on", on ? "Turn off automatic sync" : "Turn on automatic sync")}
    <p><small>GitHub → Smithy only. New repositories are private. An active push can finish after you turn sync off.</small></p>
    ${status.unavailable ? h`<p role="alert">Sync status is unavailable. You can still turn off sync.</p>` : h`<p role="status"><strong>${done} of ${status.total || names.length} synced</strong> · ${issue} need review · <a href="${base}/import">Refresh</a></p>`}
    ${status.unavailable ? "" : h`<small>${status.finished ? "Last run ended " + status.finished : status.started ? "Started " + status.started : "Waiting for the first run"}</small>`}
    ${status.checking && !status.finished ? h`<p>Checking ${status.checking} remaining repositories. Totals include previous results.</p>` : ""}
    ${status.problems?.length ? h`<p role="alert">Some sources could not be checked. The totals may be incomplete.</p>` : ""}</section>
    <h2>Import from GitHub</h2>
    <form method="get" action="${base}/import" role="search" class="card"><label>Account<select name="owner"><option value="">All accounts</option>${owners.map(o => h`<option value="${o}"${o === owner ? h` selected` : ""}>${o}</option>`)}</select></label>
    <label>Repository<input type="search" name="q" value="${term}" placeholder="Name or GitHub URL"></label><button>Search</button></form>
    <p>${matches.length} repositories · <a href="${base}/import">Clear filters</a></p>
    ${matches.map(n => {
        const row = rows[n]
        const group = enc(n.split("/")[0])
        const path = base + "/" + group + "/" + enc(n.split("/")[1].toLowerCase())
        const label = {synced: "Synced", review: "Needs review", error: "Import failed", paused: "Paused"}[row.state] || "Waiting"
        return h`<article class="card smithy-row"><h3 class="wrap"><a href="${path}">${n}</a></h3><p>${label}${row.refs != null ? " · " + row.refs + " branches and tags" : ""}</p>
        ${row.conflicts?.length ? h`<p class="wrap">Preserved local history on ${row.conflicts.join(", ")}</p>` : ""}
        ${!on && !queued ? button("once", "Import once", n) : ""}
        <a href="${base}/${group}/-/settings/import?source=${encodeURIComponent(n)}">Import issues and pull requests</a></article>`
    })}
    <h2>Issue and pull request imports</h2>`
}
;({panel, change, render})
