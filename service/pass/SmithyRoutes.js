/* Smithy's URL grammar (plan/design-smithy.md §4.4), the smithy branch of pass.RouteServices.resolve#Route: the path after
 * the mount's base to a screen path and its screen parameters. parse() is the grammar alone, with the name path's lookup
 * given as a function; route() asks the authority (resolveSmithyPath, which applies the view check, so what the caller may
 * not see is Not Found exactly as a path with no row) and answers Not Found for a screen, or a settings tab, a later phase
 * builds. A redirect
 * (a path not in its stored case, a .git suffix, a renamed path, a compatibility form) is the Smithy/redirect transition
 * with its location. CC0 plus patent grant. */
function fail() {
    const error = new Error("Page not found")
    error.moquiErrorKind = "NotFound"
    throw error
}
const ID = /^[A-Za-z0-9_-]{1,40}$/
const NUM = /^[1-9][0-9]{0,8}$/
const COMMIT = /^[0-9a-fA-F]{7,40}$/
const DO_NAME = /^[a-z][A-Za-z]{1,60}$/
const ISLAND = /^([A-Z][A-Za-z0-9]{0,60})\.(qvue|qvt|qjs)$/
/* A held report's or a held list message's token (design §12.4, Dogfood §6.3), as a link in mail carries it. */
const TOKEN = /^[A-Za-z0-9._~-]{8,200}$/
/* §4.2: a group's or subgroup's segment (a handle is always one), and a repository's slug. */
const GROUP_SEGMENT = /^[a-z0-9][a-z0-9_-]{1,38}$/
const SLUG = /^[a-z0-9_][a-z0-9_.-]{0,99}$/
const slugValid = slug => SLUG.test(slug) && !slug.includes("..") && !/(?:\.|\.git|\.lock|\.atom)$/.test(slug)
const SITE_TABS = ["settings", "requests", "quotas", "redirects"]
const GROUP_TABS = ["general", "agreement", "forum", "pipelines", "quota", "import", "delete"]
const REPOSITORY_TABS = [
    "general",
    "members",
    "branch-rules",
    "webhooks",
    "mirrors",
    "pipelines",
    "agreement",
    "forum",
    "archive"
]
/* The screens built so far (DG1 to DG8, DG10); a path of the grammar that names another screen is Not Found until its phase. A
 * form's path (-/do/<name>) is a transition of Smithy/Do, which has the ones that are built. */
const BUILT = [
    "/Smithy/Home",
    "/Smithy/Explore",
    "/Smithy/Usage",
    "/Smithy/GroupDetail/MergeRequests",
    "/Smithy/New/Group",
    "/Smithy/New/Repository",
    "/Smithy/Site",
    "/Smithy/AccountDetail",
    "/Smithy/GroupDetail/Overview",
    "/Smithy/GroupDetail/Repositories",
    "/Smithy/GroupDetail/Issues",
    "/Smithy/GroupDetail/Members",
    "/Smithy/GroupDetail/Releases",
    "/Smithy/GroupDetail/Settings",
    "/Smithy/RepositoryDetail/Files",
    "/Smithy/RepositoryDetail/Blob",
    "/Smithy/RepositoryDetail/raw",
    // DG12: a post's file (a transition of RepositoryDetail)
    "/Smithy/RepositoryDetail/attachment",
    "/Smithy/RepositoryDetail/Blame",
    "/Smithy/RepositoryDetail/archive",
    "/Smithy/RepositoryDetail/Commits",
    "/Smithy/RepositoryDetail/Branches",
    "/Smithy/RepositoryDetail/Tags",
    "/Smithy/RepositoryDetail/Issues",
    "/Smithy/RepositoryDetail/Labels",
    "/Smithy/RepositoryDetail/Milestones",
    "/Smithy/RepositoryDetail/Settings",
    "/Smithy/NewIssue",
    "/Smithy/IssueDetail",
    // DG4: merge requests, forks and editing a file on its page
    "/Smithy/RepositoryDetail/MergeRequests",
    "/Smithy/NewMergeRequest",
    "/Smithy/MergeRequestDetail/Overview",
    "/Smithy/MergeRequestDetail/Commits",
    "/Smithy/MergeRequestDetail/Changes",
    "/Smithy/MergeRequestDetail/Checks",
    "/Smithy/RepositoryDetail/Fork",
    "/Smithy/RepositoryDetail/Edit",
    // the composer's island (DG3), in each form the client asks a screen's component by
    "/Smithy/Islands/Composer.qvue",
    "/Smithy/Islands/Composer.qvt",
    "/Smithy/Islands/Composer.qjs",
    // the diff's and the editor's islands (DG4)
    "/Smithy/Islands/DiffReview.qvue",
    "/Smithy/Islands/DiffReview.qvt",
    "/Smithy/Islands/DiffReview.qjs",
    "/Smithy/Islands/Editor.qvue",
    "/Smithy/Islands/Editor.qvt",
    "/Smithy/Islands/Editor.qjs",
    // DG5: pipelines (design §10): the list, a run and its jobs, an upload's download, a job's log as JSON for the log's
    // island, and the island
    "/Smithy/RepositoryDetail/Pipelines",
    "/Smithy/PipelineDetail",
    "/Smithy/PipelineDetail/artifact",
    "/Smithy/PipelineDetail/log",
    "/Smithy/Islands/JobLog.qvue",
    "/Smithy/Islands/JobLog.qvt",
    "/Smithy/Islands/JobLog.qjs",
    // DG10: a repository's deployments and a deployment (design §10 Deploy environments)
    "/Smithy/RepositoryDetail/Deployments",
    "/Smithy/DeploymentDetail",
    // DG7: the site (design §13): search, a repository's Docs and Releases, a release with its files' download, and a
    // group's addons.xml (a transition of GroupDetail)
    "/Smithy/Search",
    "/Smithy/RepositoryDetail/Docs",
    "/Smithy/RepositoryDetail/Releases",
    "/Smithy/ReleaseDetail",
    "/Smithy/ReleaseDetail/asset",
    "/Smithy/GroupDetail/addons",
    // DG12: a group's avatar (a transition of GroupDetail)
    "/Smithy/GroupDetail/avatar",
    "/Smithy/CommitDetail",
    "/Smithy/Compare",
    "/Smithy/redirect",
    // DG8: a GitHub import's page and the site's imports (design §11 Import)
    "/Smithy/Import"
]
/* Built screens that have screens and transitions under them: Do's transitions, and (DG6) the forum's own screens mounted
 * under a group and a repository and the scope's moderation pages, whose paths forumSection and moderationSection check. */
const BUILT_UNDER = ["/Smithy/Do", "/Smithy/GroupDetail/Forum", "/Smithy/RepositoryDetail/Forum", "/Smithy/Moderation"]
const built = screenPath =>
    BUILT.includes(screenPath) || BUILT_UNDER.some(root => screenPath === root || screenPath.startsWith(root + "/"))
/* The tabs built so far of each settings screen; another tab of the grammar is Not Found until its phase. */
const BUILT_TABS = {
    "/Smithy/Site": ["settings", "requests", "quotas", "redirects"],
    "/Smithy/GroupDetail/Settings": ["general", "agreement", "forum", "pipelines", "quota", "import", "delete"],
    "/Smithy/RepositoryDetail/Settings": [
        "general",
        "members",
        "branch-rules",
        "webhooks",
        "mirrors",
        "pipelines",
        "agreement",
        "forum",
        "archive"
    ]
}
const bytes = text => encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, "x").length
/* Step 1: the segments of a path, each percent-decoded once. A segment that is . or .., holds a slash or a control
 * character, or is over 255 bytes, and a path of over 40 segments, are Not Found. */
function segments(path) {
    const parts = String(path || "")
        .split("/")
        .filter(Boolean)
        .map(part => {
            try {
                return decodeURIComponent(part)
            } catch (error) {
                return fail()
            }
        })
    if (parts.length > 40) fail()
    if (parts.some(p => p === "." || p === ".." || p.includes("/") || /[\u0000-\u001f\u007f]/.test(p) || bytes(p) > 255)) fail()
    return parts
}
const one = (rest, pattern) => (rest.length === 1 && pattern.test(rest[0]) ? rest[0] : fail())
const tabOf = (rest, tabs) => (rest.length === 0 ? null : rest.length === 1 && tabs.includes(rest[0]) ? rest[0] : fail())
const page = (screenPath, screenParameters) => ({screenPath, screenParameters: screenParameters || {}})
/* Step 2: the fixed forms, by the first segment; null when the first segment is a name. */
function fixed(parts) {
    const [first, second] = parts
    const exact = (count, screenPath, parameters) => (parts.length === count ? page(screenPath, parameters) : fail())
    if (!parts.length) return page("/Smithy/Home")
    if (first === "explore") return exact(1, "/Smithy/Explore")
    if (first === "new")
        return second === "group"
            ? exact(2, "/Smithy/New/Group")
            : second === "repository"
              ? exact(2, "/Smithy/New/Repository")
              : fail()
    if (first === "import")
        return parts.length === 1 ? page("/Smithy/Import") : page("/Smithy/Import", {importId: one(parts.slice(1), ID)})
    if (first === "robots.txt") return exact(1, "/Smithy/robots")
    if (first === "sitemap.xml") return exact(1, "/Smithy/sitemap")
    if (first !== "-") return null
    const rest = parts.slice(2)
    if (second === "site") {
        const tab = tabOf(rest, SITE_TABS)
        return page("/Smithy/Site", tab ? {tab} : {})
    }
    // the Search page is under -/ (the user's call): the framework's /search proxy takes /search on every host
    if (second === "usage") return exact(2, "/Smithy/Usage")
    if (second === "search") return exact(2, "/Smithy/Search")
    if (second === "do") return page("/Smithy/Do/" + one(rest, DO_NAME))
    // DG6: the link of a held report's reply (design §12.4), a page of Do that writes nothing
    if (second === "held-report") return page("/Smithy/Do/heldReport", {token: one(rest, TOKEN)})
    if (second === "island") {
        const found = rest.length === 1 ? ISLAND.exec(rest[0]) : null
        return found ? page("/Smithy/Islands/" + found[1] + "." + found[2]) : fail()
    }
    return fail()
}
/* compare/<spec>: the segments joined and split at the first "...", the head perhaps <repositoryPath>:<ref> (a fork's ref);
 * with no "..." the spec is the head and the base is the default branch. Neither side is split into a path. */
function compareSpec(rest) {
    const spec = rest.join("/")
    const at = spec.indexOf("...")
    const base = at < 0 ? "" : spec.slice(0, at)
    let head = at < 0 ? spec : spec.slice(at + 3)
    const out = {base, head}
    if (at >= 0 && (!base || !head)) fail()
    const colon = head.indexOf(":")
    if (colon >= 0) {
        out.headRepositoryPath = head.slice(0, colon)
        head = head.slice(colon + 1)
        if (!out.headRepositoryPath || !head) fail()
        out.head = head
    }
    return out
}
/* The forum inside a group's or a repository's shell (design §12.5, Dogfood §6.1): the rest of the path after -/forum is
 * mapped as the forum's own resolver maps a path after its mount (pass.RouteServices): t/<id>/<slug> is a topic (the slug
 * may end in a render mode, and a transition's name may follow), p/<id> a post's permalink, held-mail/<token>[/claim] a
 * held list message's page (a list bound to the scope links there), else a screen of the forum that
 * has a scope, then at most a transition's name. The forum's screens are mounted under the shell (screen), so the
 * page is the forum's own. topicId, topicSlug and postId are the resolver's own outputs, as the forum's are. */
const FORUM_SCREENS = [
    "Topics",
    "Topics/List",
    "Topics/TopicDetail",
    "Topics/PostHistory",
    "Categories",
    "Categories/List",
    "Categories/CategoryDetail",
    "Tags",
    "Search",
    "Compose"
]
const WORD = /^[A-Za-z][A-Za-z0-9]{0,40}$/
const MODE = /\.(qvue|qvt|qjs)$/
function forumSection(screen, rest, parameters) {
    const to = (tail, more) => ({...page(screen + tail, {...parameters, forumPath: rest.join("/")}), ...(more || {})})
    if (!rest.length) return to("")
    if (rest[0] === "t") {
        if (!ID.test(rest[1] || "") || rest.length > 4 || (rest[3] != null && !WORD.test(rest[3]))) fail()
        const slug = rest[2] || ""
        const mode = MODE.exec(slug)
        return to("/Topics/TopicDetail" + (mode ? "." + mode[1] : "") + (rest[3] ? "/" + rest[3] : ""), {
            topicId: rest[1],
            topicSlug: slug.replace(MODE, "")
        })
    }
    if (rest[0] === "p") return rest.length === 2 && ID.test(rest[1]) ? to("/Post", {postId: rest[1]}) : fail()
    // the link a list in this scope answers held mail with (Forum/HeldMail), held-mail/<token>, and its claim
    if (rest[0] === "held-mail") {
        if (!TOKEN.test(rest[1] || "") || rest.length > 3 || (rest.length === 3 && rest[2] !== "claim")) fail()
        return page(screen + "/HeldMail" + (rest[2] ? "/claim" : ""), {...parameters, forumPath: rest.join("/"), token: rest[1]})
    }
    if (rest[0] === "feed") return rest.length === 1 ? to("/feed") : fail()
    return to(screenTail(rest, FORUM_SCREENS))
}
/* A screen of a list, perhaps with a render mode, then at most a transition's name: its path under the mount, or Not
 * Found. */
function screenTail(rest, screens) {
    for (const count of [2, 1]) {
        if (rest.length < count || rest.length > count + 1) continue
        const names = rest.slice(0, count)
        const mode = MODE.exec(names[count - 1])
        names[count - 1] = names[count - 1].replace(MODE, "")
        const after = rest.slice(count)
        if (screens.includes(names.join("/")) && after.every(word => WORD.test(word)))
            return "/" + names.join("/") + (mode ? "." + mode[1] : "") + (after.length ? "/" + after[0] : "")
    }
    return fail()
}
/* Moderation in a scope (design §12.3): the forum's review queue, a review, a member and the log for the scope's Owners,
 * and Smithy's own two pages, report (a confirmed viewer reports the group or the repository) and hide (who may hide it is
 * asked again). */
const MODERATION_SCREENS = ["ReviewQueue", "ReviewDetail", "MemberDetail", "Log"]
function moderationSection(rest, parameters) {
    const to = tail => page("/Smithy/Moderation" + tail, {...parameters, moderationPath: rest.join("/")})
    if (!rest.length) return to("")
    if (rest.length === 1 && rest[0] === "report") return to("/Report")
    if (rest.length === 1 && rest[0] === "hide") return to("/Hide")
    return to(screenTail(rest, MODERATION_SCREENS))
}
/* Step 5 for a group. */
function groupSection(section, parameters) {
    const [word, ...rest] = section
    const exact = screenPath => (rest.length ? fail() : page(screenPath, parameters))
    if (!section.length) return page("/Smithy/GroupDetail/Overview", parameters)
    if (word === "repositories") return exact("/Smithy/GroupDetail/Repositories")
    if (word === "issues") return exact("/Smithy/GroupDetail/Issues")
    if (word === "merge-requests") return exact("/Smithy/GroupDetail/MergeRequests")
    if (word === "members") return exact("/Smithy/GroupDetail/Members")
    if (word === "releases") return exact("/Smithy/GroupDetail/Releases")
    if (word === "addons.xml") return exact("/Smithy/GroupDetail/addons")
    if (word === "avatar") return exact("/Smithy/GroupDetail/avatar")
    if (word === "settings") {
        const tab = tabOf(rest, GROUP_TABS)
        return page("/Smithy/GroupDetail/Settings", tab ? {...parameters, tab} : parameters)
    }
    if (word === "forum") return forumSection("/Smithy/GroupDetail/Forum", rest, parameters)
    if (word === "moderation") return moderationSection(rest, parameters)
    return fail()
}
/* Step 5 for a repository. refPath is every segment after the section word, a ref name followed by a path in the tree, which
 * the authority's read splits (the resolver does not read git). */
function repositorySection(section, parameters) {
    const [word, ...rest] = section
    const refPath = rest.join("/")
    const R = "/Smithy/RepositoryDetail/"
    const with_ = (screenPath, more) => page(screenPath, {...parameters, ...(more || {})})
    const exact = screenPath => (rest.length ? fail() : with_(screenPath))
    const needRef = (screenPath, more) => (rest.length ? with_(screenPath, {refPath, ...(more || {})}) : fail())
    if (!section.length) return with_(R + "Files", {refPath: ""})
    switch (word) {
        case "tree":
            return with_(R + "Files", {refPath})
        case "blob":
            return needRef(R + "Blob")
        case "raw":
            return needRef(R + "raw")
        case "blame":
            return needRef(R + "Blame")
        case "edit":
        case "new":
        case "upload":
        case "delete":
            return needRef(R + "Edit", {editAction: word})
        case "commits":
            return with_(R + "Commits", {refPath})
        case "commit":
            return with_("/Smithy/CommitDetail", {commitId: one(rest, COMMIT).toLowerCase()})
        case "compare":
            return with_("/Smithy/Compare", rest.length ? compareSpec(rest) : {base: "", head: ""})
        case "branches":
            return exact(R + "Branches")
        case "tags":
            return exact(R + "Tags")
        case "archive": {
            // a transition of RepositoryDetail, as raw is; the part before the format is a ref only, never a path
            const found = /^(.+?)\.(zip|tar\.gz)$/.exec(refPath)
            return found ? with_(R + "archive", {ref: found[1], format: found[2]}) : fail()
        }
        case "issues":
            if (!rest.length) return with_(R + "Issues")
            if (rest.length === 1 && ["new", "report"].includes(rest[0])) return with_("/Smithy/NewIssue")
            return with_("/Smithy/IssueDetail", {issueNumber: one(rest, NUM)})
        case "labels":
            return exact(R + "Labels")
        case "milestones":
            return rest.length ? with_(R + "Milestones", {milestoneId: one(rest, ID)}) : with_(R + "Milestones")
        case "merge-requests": {
            if (!rest.length) return with_(R + "MergeRequests")
            if (rest.length === 1 && rest[0] === "new") return with_("/Smithy/NewMergeRequest")
            if (!NUM.test(rest[0]) || rest.length > 2) fail()
            const tab = rest.length === 1 ? "Overview" : {commits: "Commits", changes: "Changes", checks: "Checks"}[rest[1]]
            return tab ? with_("/Smithy/MergeRequestDetail/" + tab, {mergeRequestNum: rest[0]}) : fail()
        }
        case "fork":
        case "forks":
            return exact(R + "Fork")
        case "pipelines":
            if (!rest.length) return with_(R + "Pipelines")
            // DG10: the repository's deployments and one deployment
            if (rest[0] === "deployments") {
                if (rest.length === 1) return with_(R + "Deployments")
                return with_("/Smithy/DeploymentDetail", {deploymentId: one(rest.slice(1), ID)})
            }
            if (!NUM.test(rest[0])) fail()
            if (rest.length === 1) return with_("/Smithy/PipelineDetail", {runNum: rest[0]})
            if (rest[1] !== "jobs" || !ID.test(rest[2] || "")) fail()
            if (rest.length === 3) return with_("/Smithy/PipelineDetail", {runNum: rest[0], jobRunId: rest[2]})
            // DG5: a job's log as JSON for the log's island (a transition of PipelineDetail, as artifact is)
            return rest.length === 4 && rest[3] === "log"
                ? with_("/Smithy/PipelineDetail/log", {runNum: rest[0], jobRunId: rest[2]})
                : fail()
        case "releases":
            return rest.length ? with_("/Smithy/ReleaseDetail", {tag: refPath}) : with_(R + "Releases")
        case "attachments":
            // DG12: a file of an issue's or a merge request's post, by its id and its name
            return rest.length === 2 && ID.test(rest[0]) ? with_(R + "attachment", {attachmentId: rest[0]}) : fail()
        case "release-assets":
            return rest.length === 2 && ID.test(rest[0]) ? with_("/Smithy/ReleaseDetail/asset", {assetId: rest[0]}) : fail()
        case "artifacts":
            return rest.length === 2 && ID.test(rest[0])
                ? with_("/Smithy/PipelineDetail/artifact", {artifactId: rest[0]})
                : fail()
        case "docs":
            return with_(R + "Docs", {refPath})
        case "forum":
            return forumSection(R + "Forum", rest, parameters)
        case "moderation":
            return moderationSection(rest, parameters)
        case "settings": {
            const tab = tabOf(rest, REPOSITORY_TABS)
            return with_(R + "Settings", tab ? {tab} : {})
        }
        default:
            return fail()
    }
}
const encodePath = path =>
    String(path || "")
        .split("/")
        .map(encodeURIComponent)
        .join("/")
/* The grammar: suffix is the path after the mount's base, base the mount's base path ("" at /), resolve(namePath) the
 * authority's answer for a name path as typed ({kind, groupId, repositoryId, handle, canonicalPath, redirectPath}, or null). */
function parse(suffix, base, resolve) {
    const parts = segments(suffix)
    // one address a page: an empty segment (//group, a trailing slash) redirects to the path without it, so no page is
    // served at an address whose links would read as another host's
    const given = String(suffix || "").split("/")
    if (given.length > 2 && given.slice(1).some(part => part === ""))
        return page("/Smithy/redirect", {location: (base || "") + "/" + given.filter(Boolean).join("/")})
    const fixedForm = fixed(parts)
    if (fixedForm) return fixedForm
    // Step 3: the name segments before the first segment that is exactly "-", the section segments after it. Only the name
    // prefix is validated and lowered; what follows it is kept as it came (a file's path, a ref)
    const dash = parts.indexOf("-")
    const names = dash < 0 ? parts.slice() : parts.slice(0, dash)
    const section = dash < 0 ? [] : parts.slice(dash + 1)
    if (dash >= 0 && !section.length) fail()
    if (!names.length) fail()
    const nameValid = (name, i, count) => GROUP_SEGMENT.test(name) || (i === count - 1 && i > 0 && slugValid(name))
    const allNames = list => list.length <= 5 && list.every((name, i) => nameValid(name.toLowerCase(), i, list.length))
    // Step 4: the authority tells a repository, a group and an account apart, and names a redirect; it has checked that the
    // caller may view the target before it answers anything, so a redirect never tells of what the caller may not see. The
    // path goes as typed: the authority lowers the name prefix itself and keeps the case of what follows it
    const tail = section.length ? "/-/" + encodePath(section.join("/")) : ""
    const redirect = path => page("/Smithy/redirect", {location: (base || "") + "/" + encodePath(path) + tail})
    // a clone address typed as a page's (<group>/<repository>.git): when the names without the suffix are a repository or a
    // group the page redirects there; else the path is read as it came (a file x.git of a form GitHub has)
    const last = names[names.length - 1]
    if (/\.git$/i.test(last) && last.length > 4) {
        const stripped = names.slice(0, -1).concat(last.slice(0, -4))
        const bare = allNames(stripped) ? resolve(stripped.join("/")) : null
        if (bare && ["repository", "group"].includes(bare.kind) && bare.canonicalPath) return redirect(bare.canonicalPath)
    }
    const named = allNames(names)
    // with no section a path may be a form GitHub has (<group>/<repository>/blob/main/docs/README.md), which the authority
    // finds (the longest prefix that is a repository) and only a redirect answers; a path that is not all names can be
    // nothing else, and its group and repository at least are names
    if (!named) {
        const lowered = names.map(name => name.toLowerCase())
        if (
            dash >= 0 ||
            names.length < 3 ||
            !GROUP_SEGMENT.test(lowered[0]) ||
            !(GROUP_SEGMENT.test(lowered[1]) || slugValid(lowered[1]))
        )
            fail()
    }
    const found = resolve(names.join("/"))
    if (!found || !found.kind) fail()
    if (found.kind === "redirect") return found.redirectPath ? redirect(found.redirectPath) : fail()
    if (!named) fail()
    const canonical = String(found.canonicalPath || names.join("/").toLowerCase())
    if (names.join("/") !== canonical) return redirect(canonical)
    if (found.kind === "group") return groupSection(section, {groupId: found.groupId, namePath: canonical})
    if (found.kind === "account")
        return section.length ? fail() : page("/Smithy/AccountDetail", {handle: found.handle || canonical})
    if (found.kind === "repository") return repositorySection(section, {repositoryId: found.repositoryId, namePath: canonical})
    return fail()
}
/* The route of a request in a Smithy mount: the grammar with the authority's lookup through the facade. */
function route(siteId, suffix, base) {
    // Require a session before resolving any report target, including unknown repositories.
    // A signed-in request still goes through normal repository and issue access checks.
    if (!ec.user.userId && String(suffix).endsWith("/-/issues/report")) {
        const parts = segments(suffix)
        const names = parts.slice(0, -3)
        if (parts.slice(-3).join("/") === "-/issues/report" && names.length >= 2 && names.length <= 5 &&
            names.every((name, i) => GROUP_SEGMENT.test(name.toLowerCase()) ||
                (i === names.length - 1 && slugValid(name.toLowerCase()))))
            return page("/Smithy/reportLogin", {reportPath: (base || "") + "/" + names.join("/") + "/-/issues/report"})
        fail()
    }
    // in a transaction of its own: a name that is not found marks only its own for rollback, so the request's can still
    // read the site's old paths (RouteServices.xml, movedPath) before it answers Not Found
    const resolve = path => {
        try {
            return ec.service
                .sync()
                .throwOnError(true)
                .requireNewTransaction(true)
                .name("pass.Facade.call#Operation")
                .parameters({operation: "resolveSmithyPath", input: {siteId, path}})
                .call().result
        } catch (error) {
            if (error.moquiErrorKind !== "NotFound") throw error
            ec.message.clearErrors()
            return null
        }
    }
    const out = parse(suffix, base, resolve)
    if (!built(out.screenPath)) fail()
    const tab = out.screenParameters.tab
    if (tab && BUILT_TABS[out.screenPath] && !BUILT_TABS[out.screenPath].includes(tab)) fail()
    return out
}
;({parse, route, segments, BUILT, BUILT_TABS})
