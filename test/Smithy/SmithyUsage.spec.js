const fixtures = () => ec.resource.script("component://mr-pass/test/Smithy/SmithyFixtures.js")
const site = "PASS_USAGE"
const host = "usage.smithy.test"
const state = {}
const render = (path, screen, parameters) => fixtures().render(site, host, "/code/" + path, "Smithy/" + screen, parameters)
spec({
    requires: ["git"],
    setupSpec() {
        login("john.doe")
        const f = fixtures()
        f.site(site, host)
        const group = f.group(site, "usage", "public")
        state.group = group
        state.repo = f.repository(site, group, "alpha", "public", {
            "README.md": "Alpha",
            "archive.zip": "version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 4096\n"
        })
        f.repository(site, group, "bravo", "public", {"README.md": "Bravo"})
    }
})
feature("personal and group usage use separate quota owners and uncached pages", {
    when() {
        const personal = render("-/usage", "Usage", {})
        const group = render("usage/-/settings/quota", "GroupDetail/Settings", {groupId: state.group, namePath: "usage", tab: "quota"})
        return {personal, group, cache: personal.header("Cache-Control")}
    },
    then({personal, group, cache}) {
        personal.errors.length == 0
        personal.html.includes("Personal usage")
        !personal.html.includes("usage/alpha")
        cache == "no-store"
        group.errors.length == 0
        group.html.includes("usage/alpha")
        group.html.includes("Largest repository")
        group.html.includes("usage/bravo")
    }
})
feature("usage preserves zero, missing readings and the limit warning", {
    when() {
        const forms = ec.resource.script("component://mr-pass/screen/Smithy/SmithyForms.js")
        return {html: forms.quotaTable({
            limits: {repositories: 4, lfsBytes: 100, runnerMinutes: 10},
            usage: {repositories: 0, lfsBytes: 80, runnerMinutes: 10}
        }).html}
    },
    then({html}) {
        html.includes("Unavailable")
        html.includes("value=\"0\"")
        html.includes("Near limit")
        html.includes("Limit reached")
    }
})
feature("usage and reviews resolve under the mount and a warning budget stays personal", {
    when() {
        const f = fixtures()
        const usage = f.route(site, host, "/code/-/usage")
        const reviews = f.route(site, host, "/code/usage/-/merge-requests")
        const save = fields => f.post(site, host, "saveBudget", fields)
        const saved = save({minutes: "125", warning: "73"})
        const page = render("-/usage", "Usage", {})
        const group = render("usage/-/settings/quota", "GroupDetail/Settings", {groupId: state.group, namePath: "usage", tab: "quota"})
        const cleared = save({minutes: "", warning: "80"})
        return {usage, reviews, saved, page, group, cleared, after: render("-/usage", "Usage", {})}
    },
    then({usage, reviews, saved, page, group, cleared, after}) {
        usage.screenPath.endsWith("/Smithy/Usage")
        reviews.screenPath.endsWith("/Smithy/GroupDetail/MergeRequests")
        saved.status == 303
        saved.location == "/code/-/usage"
        page.html.includes('name="minutes" value="125"')
        page.html.includes('name="warning" value="73"')
        group.html.includes('id="SmithyBudget"')
        !group.html.includes('name="minutes" value="125"')
        cleared.status == 303
        !after.html.includes('name="minutes" value="125"')
    }
})

feature("a missing LFS object shows its digest and no broken raw link", {
    when() {
        const refPath = state.repo.commitId + "/archive.zip"
        return render("usage/alpha/-/blob/" + refPath, "RepositoryDetail/Blob", {
            repositoryId: state.repo.repositoryId, namePath: "usage/alpha", refPath
        })
    },
    then({html, errors}) {
        errors.length == 0
        html.includes("a".repeat(64))
        html.includes("has not been uploaded")
        !html.includes(">Raw</a>")
    }
})
