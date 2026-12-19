const fixtures = ec.resource.script("component://mr-pass/test/Smithy/SmithyFixtures.js")
const sync = ec.resource.script("component://mr-pass/screen/Smithy/GitHubSync.js")
const site = "PASS_SYNC_TEST", host = "sync.example.test"
const file = name => ec.resource.getLocationReference("runtime://smithy-sync/" + site + "/" + name)
const change = (previous, mode, repository) => fixtures.post(site, host, "setGitHubSync", {previous, mode, repository})
const rows = {"team/code": {state: "synced"}, "team/code-old": {state: "review", conflicts: ["main"]}}
spec({
    setupSpec() {
        login("john.doe")
        fixtures.site(site, host)
    }
})
feature("turning off sync works while the worker status is incomplete and preserves its data", {
    when() {
        file("enabled").putText("on")
        file("status.json").putText('{"rows":')
        const html = sync.panel(site, "/code").html
        const stopped = change("on", "off", "")
        return {html, stopped, mode: file("enabled").getText(), status: file("status.json").getText()}
    },
    then({html, stopped, mode, status}) {
        html.includes("Sync status is unavailable")
        html.includes("Turn off automatic sync")
        stopped.status == 303
        mode == "off"
        status == '{"rows":'
    }
})
feature("a stale form or second import cannot replace a pending request", {
    when() {
        file("enabled").putText("off")
        file("status.json").putText(JSON.stringify({rows}))
        change("off", "once", "team/code")
        const queued = file("enabled").getText()
        change("off", "on", "")
        change(queued, "once", "team/code-old")
        const current = file("enabled").getText()
        change(queued, "off", "")
        return {queued, current, mode: file("enabled").getText()}
    },
    then({queued, current, mode}) {
        queued.startsWith("once:")
        queued.endsWith(":team/code")
        current == queued
        mode == "off"
    }
})
feature("a GitHub URL selects only that repository and a completed one-time import can run again", {
    when() {
        const value = "once:operation:team/code"
        const status = {rows, completedRequest: value}
        return {html: sync.render({status, value}, "/code", "", "https://github.com/TEAM/Code.git/").html}
    },
    then({html}) {
        html.includes(">team/code</a>")
        !html.includes("team/code-old")
        html.includes("Import once")
    }
})
