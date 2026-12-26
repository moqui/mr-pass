// S1 authority contract; actual service checks run with artifact authorization enabled.
let siteId, categoryId, rootId
const S = 'mantle.public.SiteServices.',
    F = 'mantle.forum.ForumServices.'
const run = (service, input) =>
    call(service, {
        input: service.endsWith('store#Category')
            ? { operationId: ec.user.randomString(32), ...input }
            : input,
    }).result
const errors = (service, input) => {
    try {
        run(service, input)
        return ''
    } catch (e) {
        ec.message.clearErrors()
        return String(e.message || e)
    }
}
spec({
    stepwise: true,
    setupSpec() {
        login('john.doe')
    },
    cleanup() {
        login('john.doe')
    },
})
feature('provision disabled site and refuse anonymous publication', {
    when() {
        siteId = run(S + 'create#Site', {
            name: 'PASS test',
            ownerOrganizationId: 'ORG_ZIZI_SERVICES',
            ownerPartyId: ec.user.userAccount.partyId,
        }).siteId
        // the site asked for by its id: the list pages 30 sites by id, and a full run's other specs (Commerce's) make more
        return run(S + 'find#Sites', { siteId })
    },
    then(result) {
        result.siteList.some(
            (s) => s.siteId === siteId && s.state === 'disabled',
        )
    },
})
feature('category creation remains private until explicitly published', {
    when() {
        categoryId = run(F + 'store#Category', {
            siteId,
            name: 'Community',
        }).contactListId
        return run(F + 'get#Category', { siteId, contactListId: categoryId })
    },
    then(result) {
        result.category.publicationState === 'disabled'
        result.category.visibility === 'members'
    },
})
feature('publish explicit site and category; reject stale policy revisions', {
    when() {
        run(S + 'update#Site', {
            siteId,
            state: 'published',
            name: 'PASS test',
            expectedRevision: 1,
        })
        run(F + 'set#CategoryAccess', {
            siteId,
            contactListId: categoryId,
            visibility: 'public',
            publicationState: 'published',
            confirm: true,
            expectedRevision: 1,
        })
        return {
            error: errors(F + 'set#CategoryAccess', {
                siteId,
                contactListId: categoryId,
                visibility: 'public',
                publicationState: 'published',
                confirm: true,
                expectedRevision: 1,
            }),
        }
    },
    then({ error }) {
        error.includes('reload')
    },
})
feature('write is idempotent and body is sanitized', {
    when() {
        const input = {
            siteId,
            contactListId: categoryId,
            title: 'Hello forum',
            body: '<p>Hello</p><script>alert(1)</script>',
            operationId: 'forum-test-001',
        }
        const first = run(F + 'publish#Post', input)
        rootId = first.rootCommEventId
        const retry = run(F + 'publish#Post', input)
        const posts = run(F + 'get#Posts', { siteId, rootCommEventId: rootId })
        return {
            first,
            retry,
            posts,
            conflict: errors(F + 'publish#Post', {
                ...input,
                body: 'Different',
            }),
        }
    },
    then({ first, retry, posts, conflict }) {
        first.postId === retry.postId
        posts.postList.length === 1
        !posts.postList[0].body.includes('<script')
        conflict.includes('different input')
    },
})
feature('facades refuse actor overrides and cross-site identifiers', {
    when() {
        return {
            unsafe: errors(F + 'find#Topics', { siteId, fromPartyId: 'OTHER' }),
            wrong: errors(F + 'get#Topic', {
                siteId: 'OTHER',
                rootCommEventId: rootId,
            }),
        }
    },
    then({ unsafe, wrong }) {
        unsafe.includes('Unsupported field')
        wrong.includes('not found')
    },
})
feature('GET does not mark read; explicit marker uses revision checks', {
    when() {
        run(F + 'get#Posts', { siteId, rootCommEventId: rootId })
        const before = ec.entity
            .find('mantle.forum.ForumTopicUser')
            .disableAuthz()
            .condition({
                rootCommEventId: rootId,
                partyId: ec.user.userAccount.partyId,
            })
            .count()
        const marker = run(F + 'mark#Read', {
            siteId,
            rootCommEventId: rootId,
            ordinal: 1,
            expectedRevision: 0,
            renderedPostIds: [rootId],
        })
        const stale = errors(F + 'mark#Read', {
            siteId,
            rootCommEventId: rootId,
            ordinal: 1,
            expectedRevision: 0,
            renderedPostIds: [rootId],
        })
        return { before, marker, stale }
    },
    then({ before, marker, stale }) {
        before === 0
        marker.marker.markerRevision === 1
        stale.includes('reload')
    },
})
feature('server HTML reading renders the shared authorized projection', {
    when() {
        run(S + 'store#Mounts', {
            siteId,
            expectedRevision: 2,
            mounts: [
                { app: 'forum', pathPrefix: '/forum' },
                { app: 'account', pathPrefix: '/account' },
                { app: 'members', pathPrefix: '/members' },
                { app: 'sites', pathPrefix: '/sites' },
            ],
            hosts: [{ hostname: 'forum.example.test', canonical: true }],
        })
        const rendered = ec.screen
            .makeTest()
            .rootScreen('component://mr-pass/screen/Pass.xml')
            .render(
                'Forum/Topics/List',
                {
                    resolvedSiteId: siteId,
                    publicHost: 'forum.example.test',
                    publicPath: '/forum',
                },
                null,
            )
        const settings = screenTest('')
            .rootScreen('component://mr-pass/screen/Pass.xml')
            .render('Sites/SiteDetail', {
                resolvedSiteId: siteId,
                publicHost: 'forum.example.test',
                publicPath: '/sites/SiteDetail',
                saved: 'true',
                endedRouteCount: '2',
            })
        return {
            html: rendered.output,
            errors: rendered.errorMessages,
            settings: settings.output,
            settingsErrors: settings.errorMessages,
        }
    },
    then({ html, errors, settings, settingsErrors }) {
        errors.length === 0
        html.includes('Hello forum')
        html.includes('Skip to discussion')
        html.includes('/forum/t/')
        // a site's settings show the organization it is of, by name
        settingsErrors.length === 0
        settings.includes('support queues that ended: 2')
        /<option value="ORG_ZIZI_SERVICES" selected>Biziwork Services/.test(settings)
        // and its forms open on the paths and the registration policy it has
        /name="membersMount"[^>]*value="\/members"|value="\/members"[^>]*name="membersMount"/.test(settings)
        settings.includes('A new member waits for approval')
    },
})
feature(
    'anonymous reading exposes approved public posts and no raw account fields',
    {
        when() {
            logout()
            const result = run(F + 'get#Posts', {
                siteId,
                rootCommEventId: rootId,
            })
            login('john.doe')
            return { result }
        },
        then({ result }) {
            result.postList.length === 1
            result.postList[0].author.emailAddress === undefined
            result.postList[0].fromPartyId === undefined
        },
    },
)
feature(
    'public authors are queued before delivery and receive no per-post recipient rows',
    {
        when() {
            const was = ec.artifactExecution.disableAuthz()
            let partyId
            try {
                partyId = call('mantle.party.PartyServices.create#Person', {
                    firstName: 'Public',
                    lastName: 'Forum',
                }).partyId
                call('mantle.party.PartyServices.create#PartyUserAccount', {
                    partyId,
                    username: 'pass.public',
                    emailAddress: 'pass.public@example.test',
                    newPassword: 'Lantern-quartz-41!',
                    newPasswordVerify: 'Lantern-quartz-41!',
                })
                call('create#mantle.public.PublicSiteParty', {
                    siteId,
                    partyId,
                    statusId: 'PspActive',
                    roleEnumId: 'PsroMember',
                    revision: 1,
                })
                call('create#mantle.marketing.contact.ContactListParty', {
                    contactListId: categoryId,
                    partyId,
                    fromDate: Date.now() - 60000,
                    statusId: 'CLPT_ACCEPTED',
                })
            } finally {
                if (!was) ec.artifactExecution.enableAuthz()
            }
            login('pass.public', 'Lantern-quartz-41!')
            const published = run(F + 'publish#Post', {
                siteId,
                contactListId: categoryId,
                title: 'First contribution',
                body: 'Held for review',
                operationId: 'public-post-001',
            })
            const recipientRows = ec.entity
                .find('mantle.party.communication.CommunicationEventParty')
                .disableAuthz()
                .condition({ communicationEventId: published.postId, partyId })
                .count()
            const outbox = ec.entity
                .find('mantle.forum.ForumOutbox')
                .disableAuthz()
                .condition('communicationEventId', published.postId)
                .count()
            logout()
            const concealed = errors(F + 'get#Topic', {
                siteId,
                rootCommEventId: published.rootCommEventId,
            })
            login('john.doe')
            return { published, recipientRows, outbox, concealed }
        },
        then({ published, recipientRows, outbox, concealed }) {
            published.state === 'pending'
            recipientRows === 0
            outbox === 0
            concealed.includes('not found')
        },
    },
)
feature(
    'opaque continuation tokens conceal identity and enforce actor, scope and expiry',
    {
        when() {
            const old = ec.artifactExecution.disableAuthz()
            try {
                for (let ordinal = 2; ordinal <= 31; ordinal++) {
                    const communicationEventId = ec.user.randomString(32)
                    call(
                        'create#mantle.party.communication.CommunicationEvent',
                        {
                            communicationEventId,
                            communicationEventTypeId: 'Message',
                            contactListId: categoryId,
                            rootCommEventId: rootId,
                            fromPartyId: ec.user.userAccount.partyId,
                            subject: 'Cursor fixture',
                            body: 'Visible page ' + ordinal,
                            statusId: 'CeReceived',
                            entryDate: ec.user.nowTimestamp,
                        },
                    )
                    call('create#mantle.forum.ForumPostState', {
                        communicationEventId,
                        rootCommEventId: rootId,
                        ordinal,
                        revision: 1,
                        statusId: 'FpsApproved',
                        approvedRevision: 1,
                    })
                }
            } finally {
                if (!old) ec.artifactExecution.enableAuthz()
            }
            const first = run(F + 'get#Posts', {
                    siteId,
                    rootCommEventId: rootId,
                }),
                next = run(F + 'get#Posts', {
                    siteId,
                    rootCommEventId: rootId,
                    cursor: first.nextCursor,
                })
            const scope = errors(F + 'get#Posts', {
                siteId,
                rootCommEventId: rootId,
                around: rootId,
                cursor: first.nextCursor,
            })
            login('pass.public', 'Lantern-quartz-41!')
            const actor = errors(F + 'get#Posts', {
                siteId,
                rootCommEventId: rootId,
                cursor: first.nextCursor,
            })
            login('john.doe')
            ec.user.setEffectiveTime(Date.now() + 16 * 60000)
            const expired = errors(F + 'get#Posts', {
                siteId,
                rootCommEventId: rootId,
                cursor: first.nextCursor,
            })
            ec.user.setEffectiveTime(null)
            return {
                cursor: first.nextCursor,
                first: first.postList.length,
                last: next.postList[0].ordinal,
                scope,
                actor,
                expired,
            }
        },
        then({ cursor, first, last, scope, actor, expired }) {
            ;/^[A-Za-z0-9_-]{32}$/.test(cursor)
            first === 30
            last === 31
            scope.includes('Invalid cursor')
            actor.includes('Invalid cursor')
            expired.includes('Invalid cursor')
        },
        cleanup() {
            ec.user.setEffectiveTime(null)
        },
    },
)
feature('the PASS and Mantle copies of the operation schema and routes stay identical', {
    when() {
        const text = (location) =>
            String(ec.resource.getLocationText(location) || '')
        const pass = text('component://mr-pass/service/pass/Schema.js')
        return {
            schema:
                pass.length > 0 &&
                pass ===
                    text(
                        'component://mr-mantle/service/mantle/forum/ForumSchema.js',
                    ),
            routes:
                text('component://mr-pass/service/pass/Routes.js') ===
                text('component://mr-mantle/script/PassRoutes.js'),
        }
    },
    then({ schema, routes }) {
        // A remote PASS host has no Mantle and the authority has no PASS, so each keeps a copy; change both together.
        schema === true
        routes === true
    },
})
feature('only a plain local path is kept as a sign-in return path', {
    when() {
        const safe = ec.resource.script(
            'component://mr-pass/service/pass/Account.js',
        ).safeReturnPath
        return {
            local: safe('/forum/t/abc/topic?around=x'),
            tab: safe('/\t/evil.example'),
            protocolRelative: safe('//evil.example'),
            backslash: safe('/\\evil.example'),
            absolute: safe('https://evil.example/'),
            newline: safe('/forum\r\nSet-Cookie: x'),
        }
    },
    then({ local, tab, protocolRelative, backslash, absolute, newline }) {
        local === '/forum/t/abc/topic?around=x'
        tab === null
        protocolRelative === null
        backslash === null
        absolute === null
        newline === null
    },
})
feature(
    "the composer's Markdown mode: a post published as Markdown keeps its source and is rendered and cleaned",
    {
        when() {
            login('john.doe')
            // the spec's earlier post was a moment ago: past the wait between two posts
            const wasDisabled = ec.artifactExecution.disableAuthz()
            try {
                const state = ec.entity
                    .find('mantle.forum.ForumMemberState')
                    .condition({ siteId, partyId: ec.user.userAccount.partyId })
                    .one()
                if (state) {
                    state.set('lastPostedDate', null)
                    state.update()
                }
            } finally {
                if (!wasDisabled) ec.artifactExecution.enableAuthz()
            }
            // Compose's publish transition, as the composer posts it with "Write in: Markdown" (sourceFormat)
            const rendered = ec.screen
                .makeTest()
                .rootScreen('component://mr-pass/screen/Pass.xml')
                .render(
                    'Forum/Compose/publish',
                    {
                        resolvedSiteId: siteId,
                        publicHost: 'forum.example.test',
                        publicPath: '/forum/Compose/publish',
                        moquiSessionToken: ec.web.sessionToken,
                        contactListId: categoryId,
                        title: 'Written in Markdown',
                        body: 'A **bold** start\n\n<script>alert(1)</script>\n',
                        sourceFormat: 'markdown',
                        operationId: 'forum-test-markdown-1',
                    },
                    'post',
                )
            const published = JSON.parse(String(rendered.output || '{}'))
            return {
                errors: rendered.errorMessages,
                post: run(F + 'get#Posts', {
                    siteId,
                    rootCommEventId: published.rootCommEventId,
                }).postList[0],
                editable: run(F + 'get#EditablePost', {
                    siteId,
                    postId: published.postId,
                }).draft,
            }
        },
        then({ errors, post, editable }) {
            errors.length === 0
            // stored as it was written, shown as the authority renders and cleans it
            post.body.includes('<strong>bold</strong>')
            !post.body.includes('<script')
            editable.sourceFormat === 'markdown'
            editable.body.includes('**bold**')
        },
    },
)
feature("a site's settings page changes the path and the policy it is given, and keeps the site's other mounts and answers", {
    when() {
        const current = () => run(S + 'find#Sites', { siteId }).siteList[0]
        const mounts = () =>
            Object.fromEntries(current().mounts.map((m) => [m.app, m.pathPrefix + (m.enabled ? '' : ' off')]))
        const post = (formAction, parameters) => {
            const out = ec.screen
                .makeTest()
                .rootScreen('component://mr-pass/screen/Pass.xml')
                .render(
                    'Sites/SiteDetail/save',
                    {
                        resolvedSiteId: siteId,
                        publicHost: 'forum.example.test',
                        publicPath: '/sites/SiteDetail/save',
                        moquiSessionToken: ec.web.sessionToken,
                        formAction,
                        expectedRevision: String(current().policyRevision),
                        ...parameters,
                    },
                    'post',
                )
            return out.errorMessages.join(' ')
        }
        run(S + 'store#Mounts', {
            siteId,
            expectedRevision: current().policyRevision,
            mounts: [
                { app: 'forum', pathPrefix: '/forum' },
                { app: 'account', pathPrefix: '/account' },
                { app: 'members', pathPrefix: '/members', enabled: false },
                { app: 'smithy', pathPrefix: '/code' },
            ],
        })
        run(S + 'update#MembershipPolicy', {
            siteId,
            expectedRevision: current().policyRevision,
            registrationMode: 'open',
            approvalRequired: true,
        })
        const saved = post('storeMounts', { forumMount: '/talk', accountMount: '', membersMount: '/members', sitesMount: '' })
        const after = mounts()
        // a request that does not say keeps the approval; the page's box says it each time
        run(S + 'update#MembershipPolicy', {
            siteId,
            expectedRevision: current().policyRevision,
            registrationMode: 'invitation',
        })
        const kept = current().approvalRequired
        const ticked = post('updateMembershipPolicy', { registrationMode: 'open', approvalRequired: 'true' })
        const stillTicked = current().approvalRequired
        const cleared = post('updateMembershipPolicy', { registrationMode: 'open' })
        return { saved, after, kept, ticked, stillTicked, cleared, clearedTo: current().approvalRequired }
    },
    then({ saved, after, kept, ticked, stillTicked, cleared, clearedTo }) {
        saved == ''
        after == { forum: '/talk', account: '/account', members: '/members off', smithy: '/code' }
        kept == true
        ticked == '' && stillTicked == true
        cleared == '' && clearedTo == false
    },
})
