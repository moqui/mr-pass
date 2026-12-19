/* CC0 plus patent grant. Personal display preferences never change enforced quotas.
 * The authority determines whose usage the current user may see and which group the reading belongs to. */
const smithy = ec.resource.script("component://mr-pass/screen/Smithy/Smithy.js")
const {h, hidden} = ec.resource.script("component://mr-pass/screen/Smithy/SmithyForms.js")
const {param, need, enc, fail} = smithy
const key = (siteId, groupId) => "smithy.budget." + encodeURIComponent(siteId) + "/" + (groupId || "personal")
function settings(siteId, groupId) {
    const raw = ec.user.getPreference(key(siteId, groupId))
    let reading
    try { reading = JSON.parse(raw || "{}") } catch { reading = {} }
    const minutes = Number(reading?.minutes)
    const warning = Number(reading?.warning)
    return {
        minutes: Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 999999999 ? minutes : null,
        warning: Number.isInteger(warning) && warning >= 1 && warning <= 100 ? warning : 80
    }
}
function save(siteId, bases) {
    if (!ec.user.userId) fail()
    const groupId = param("groupId")
    const found = need("getQuotaUsage", {siteId, ...(groupId ? {groupId} : {})})
    const minutes = param("minutes") || ""
    const warning = param("warning") || ""
    if ((minutes && !/^[1-9][0-9]{0,8}$/.test(minutes)) || !/^(?:[1-9][0-9]?|100)$/.test(warning))
        fail("Unprocessable", "Use whole minutes and a warning from 1 to 100 percent.")
    const group = found.owner.kind === "group" ? found.owner : null
    ec.user.setPreference(key(siteId, group?.groupId), JSON.stringify({minutes: Number(minutes), warning: Number(warning)}))
    smithy.seeOther((bases.smithy || "") + (group ? "/" + enc(group.groupPath) + "/-/settings/quota" : "/-/usage"))
}
function panel(siteId, base, reading) {
    const groupId = reading.owner.groupId
    const {minutes, warning} = settings(siteId, groupId)
    const used = reading.usage.runnerMinutes
    const status = minutes == null ? "" : used == null ? "Runner usage unavailable"
        : used >= minutes ? "Budget reached" : used * 100 >= minutes * warning ? "Budget warning" : "Within budget"
    return h`<section class="card" id="SmithyBudget"><h3>Monthly runner budget</h3>
        ${minutes ? h`<p role="status"><strong>${status}</strong> · ${used == null ? "Unavailable" : used} of ${minutes} minutes${used != null ? " · " + Math.max(0, minutes - used) + " remaining" : ""}</p>` : ""}
        <p class="smithy-quiet">Only you see this warning on this page. It does not stop jobs or change limits. Clear minutes to remove the budget.</p>
        <form method="post" action="${base}/-/do/saveBudget" class="smithy-inline">
        ${hidden("moquiSessionToken", ec.web.sessionToken)}${groupId ? hidden("groupId", groupId) : ""}
        <label>Minutes <input type="number" min="1" max="999999999" name="minutes" value="${minutes ?? ""}"></label>
        <label>Warn at (%) <input type="number" min="1" max="100" required name="warning" value="${warning}"></label>
        <button>Save budget</button></form></section>`
}
;({panel, save})
