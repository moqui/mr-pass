const S = 'mantle.public.SiteServices.',
    F = 'mantle.forum.ForumServices.',
    D = 'mantle.forum.DeliveryServices.'
const run = (service, input) =>
    call(service, {
        input: service.endsWith('store#Category')
            ? { operationId: ec.user.randomString(32), ...input }
            : input,
    }).result
const capture = ec.factory.getTool('MailCapture'),
    baseTime = Date.now()
let siteId, categoryId, rootId, recipient, badRecipient
const worker = () => ec.resource.script('component://mr-mantle/service/mantle/forum/DeliveryWorker.js')
function sys(work) {
    const old = ec.artifactExecution.disableAuthz()
    try {
        return work()
    } finally {
        if (!old) ec.artifactExecution.enableAuthz()
    }
}
// The forum's deliveries in its terms: the in-app notices (ForumDelivery) and the email and digests, which are the delivery
// ledger's MessageDelivery rows of the forum's sources (decision R11).
const MAIL_STATES = {
    MdsQueued: 'pending',
    MdsRetry: 'retry',
    MdsSending: 'sending',
    MdsSent: 'sent',
    MdsFailed: 'failed',
    MdsSuppressed: 'suppressed',
    MdsUncertain: 'uncertain',
}
const mailFind = (where) => {
    const fields = {}
    if (where.siteId) fields.siteId = where.siteId
    if (where.partyId) fields.recipientPartyId = where.partyId
    if (where.outboxId)
        Object.assign(fields, { recordEntityName: 'mantle.forum.ForumOutbox', recordId: where.outboxId })
    return ec.entity
        .find('mantle.party.MessageDelivery')
        .condition(fields)
        .condition('sourceEnumId', 'in', ['MdsrcForumNotice', 'MdsrcForumDigest'])
}
// a ForumDelivery's condition: its outbox is forumOutboxId (K3)
const forumWhere = ({ outboxId, ...rest }) => (outboxId ? { ...rest, forumOutboxId: outboxId } : rest)
function forumDeliveries(where) {
    return sys(() =>
        Array.from(ec.entity.find('mantle.forum.ForumDelivery').condition(forumWhere(where)).list())
            .map((v) => ({
                deliveryId: v.forumDeliveryId,
                partyId: v.partyId,
                channel: v.channelCode,
                // the in-app notice's status as the mail's word (FdlSent: sent)
                state: v.statusId ? v.statusId.slice(3).toLowerCase() : null,
                reason: v.reasonCode,
            }))
            .concat(
                Array.from(mailFind(where).list()).map((v) => ({
                    deliveryId: v.messageDeliveryId,
                    partyId: v.recipientPartyId,
                    channel: v.sourceEnumId === 'MdsrcForumDigest' ? 'digest' : 'email',
                    state: MAIL_STATES[v.statusId] || v.statusId,
                    reason: JSON.parse(v.parametersJson || '{}').reason,
                })),
            ),
    )
}
spec({
    stepwise: true,
    setupSpec() {
        login('john.doe')
        ec.user.setEffectiveTime(baseTime)
        capture.enable()
        capture.clear()
    },
    cleanupSpec() {
        capture.reset()
        login('john.doe')
    },
})
feature('prepare a registered sender and independent recipients', {
    when() {
        siteId = run(S + 'create#Site', {
            name: 'Delivery community',
            ownerOrganizationId: 'ORG_ZIZI_SERVICES',
            ownerPartyId: ec.user.userAccount.partyId,
        }).siteId
        run(S + 'store#Mounts', {
            siteId,
            expectedRevision: 1,
            mounts: [
                { app: 'forum', pathPrefix: '/forum' },
                { app: 'account', pathPrefix: '/account' },
            ],
            hosts: [{ hostname: 'outbox.example.test', canonical: true }],
        })
        run(S + 'update#Site', {
            siteId,
            state: 'published',
            expectedRevision: 2,
        })
        categoryId = run(F + 'store#Category', {
            siteId,
            name: 'Mail',
        }).contactListId
        run(F + 'set#CategoryAccess', {
            siteId,
            contactListId: categoryId,
            visibility: 'public',
            publicationState: 'published',
            expectedRevision: 1,
            confirm: true,
        })
        sys(() => {
            call('create#moqui.basic.email.EmailServer', {
                emailServerId: 'PASS_NOTICE_MAIL',
                smtpHost: 'smtp.example.test',
                smtpPort: 25,
            })
            call('create#moqui.basic.email.EmailTemplate', {
                emailTemplateId: 'PASS_TEST_NOTICE',
                emailServerId: 'PASS_NOTICE_MAIL',
                fromAddress: 'community@example.test',
                subject: 'Forum notice',
                bodyScreenLocation: 'component://mr-pass/test/Forum/NoticeEmail.xml',
            })
            recipient = call('mantle.party.PartyServices.create#Person', {
                firstName: 'Notice',
                lastName: 'Recipient',
            }).partyId
            badRecipient = call('mantle.party.PartyServices.create#Person', {
                firstName: 'No',
                lastName: 'Mailbox',
            }).partyId
            const ua = call(
                'mantle.party.PartyServices.create#PartyUserAccount',
                {
                    partyId: recipient,
                    username: 'pass.notice',
                    emailAddress: 'notice@example.test',
                    newPassword: 'Lantern-quartz-41!',
                    newPasswordVerify: 'Lantern-quartz-41!',
                },
            )
            const account = ec.entity
                .find('moqui.security.UserAccount')
                .condition('username', 'pass.notice')
                .one()
            call('create#moqui.security.public.VerifiedAddress', {
                userId: account.userId,
                emailAddress: account.emailAddress,
                verifiedDate: baseTime,
            })
            for (const partyId of [recipient, badRecipient]) {
                call('create#mantle.public.PublicSiteParty', {
                    siteId,
                    partyId,
                    statusId: 'PspActive',
                    roleEnumId: 'PsroMember',
                    revision: 1,
                    joinedDate: baseTime,
                })
                call('create#mantle.marketing.contact.ContactListParty', {
                    contactListId: categoryId,
                    partyId,
                    fromDate: baseTime - 60000,
                    statusId: 'CLPT_ACCEPTED',
                })
                call('create#mantle.forum.ForumPreference', {
                    siteId,
                    partyId,
                    scopeTypeCode: 'category',
                    scopeId: categoryId,
                    watchLevelEnumId: 'FwlWatching',
                    revision: 1,
                })
            }
        })
        // the operator registers the deployment's sender for this site (mantle@forum-sender-sites, SEC-PFS-99)
        setConf('mantle@forum-sender-sites', 'community@example.test=' + siteId)
        run(D + 'store#MailSettings', {
            siteId,
            senderAddress: 'community@example.test',
            senderName: 'Community',
            templateId: 'PASS_TEST_NOTICE',
            expectedRevision: 0,
        })
        return run(F + 'publish#Post', {
            siteId,
            contactListId: categoryId,
            title: 'A visible notice',
            body: 'An approved post',
            operationId: 'outbox-post-001',
        })
    },
    then(post) {
        post.state === 'published'
        rootId = post.rootCommEventId
    },
})
feature(
    'one failed delivery does not stop another recipient or duplicate a send',
    {
        when() {
            capture.clear()
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            return {
                sent: capture.count(),
                deliveries: forumDeliveries({ siteId }),
                publicRows: ec.entity
                    .find('mantle.party.communication.CommunicationEventParty')
                    .disableAuthz()
                    .condition('communicationEventId', rootId)
                    .condition('partyId', recipient)
                    .count(),
            }
        },
        then({ sent, deliveries, publicRows }) {
            sent === 1
            deliveries.some(
                (v) =>
                    v.partyId === badRecipient &&
                    v.channel === 'email' &&
                    v.state === 'failed',
            )
            deliveries.some(
                (v) =>
                    v.partyId === recipient &&
                    v.channel === 'email' &&
                    v.state === 'sent',
            )
            deliveries.some(
                (v) =>
                    v.partyId === recipient &&
                    v.channel === 'in-app' &&
                    v.state === 'sent',
            )
            publicRows === 0
        },
    },
)
feature(
    'email opt-out is idempotent and preserves membership and in-app delivery',
    {
        when() {
            const sent = capture.last(),
                headers = sent.headers
            const header = Object.entries(headers).find(
                ([key]) => key.toLowerCase() === 'list-unsubscribe',
            )[1]
            const token = String(header).match(/token=([A-Za-z0-9_-]+)/)[1]
            // the link is under the account app's mount, not under the forum's (the mount found by its appCode)
            const unsubscribePath = String(header).match(/https:\/\/[^/]+(\/[^/?]+)\/Unsubscribe/)?.[1] || null
            run(D + 'apply#OptOut', { siteId, token })
            run(D + 'apply#OptOut', { siteId, token })
            ec.user.setEffectiveTime(baseTime + 20000)
            const published = run(F + 'publish#Post', {
                siteId,
                rootCommEventId: rootId,
                body: 'A later reply',
                operationId: 'outbox-post-002',
            })
            capture.clear()
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            const outbox = ec.entity
                .find('mantle.forum.ForumOutbox')
                .disableAuthz()
                .condition('communicationEventId', published.postId)
                .one()
            const inApp = ec.entity
                .find('mantle.forum.ForumDelivery')
                .disableAuthz()
                .condition({
                    forumOutboxId: outbox.forumOutboxId,
                    partyId: recipient,
                    channelCode: 'in-app',
                    statusId: 'FdlSent',
                })
                .count()
            const membership = ec.entity
                .find('mantle.public.PublicSiteParty')
                .disableAuthz()
                .condition({ siteId, partyId: recipient })
                .one()
            return {
                emailCount: capture.count(),
                inApp,
                state: membership.statusId,
                unsubscribePath,
            }
        },
        then({ emailCount, inApp, state, unsubscribePath }) {
            unsubscribePath === '/account'
            emailCount === 0
            inApp === 1
            state === 'PspActive'
        },
    },
)
feature(
    'interrupted sends become uncertain and require revision-bound provider reconciliation',
    {
        when() {
            // a send whose worker stopped after the hand-off began: the delivery still sending past its lease, its attempt's
            // stored message ready with no outcome (the ledger's reconcile keeps it for review, decision R11)
            let deliveryId
            sys(() => {
                const delivery = mailFind({ siteId, partyId: recipient }).list()[0]
                deliveryId = delivery.messageDeliveryId
                const key = 'outboxlost' + ec.user.randomString(8).replace(/[^A-Za-z0-9]/g, '')
                // written directly: a worker that stopped, which no service makes of a sent delivery
                delivery.setAll({
                    statusId: 'MdsSending',
                    leaseOwner: key,
                    leaseExpireDate: new Date(ec.user.timestampMillis(ec.user.nowTimestamp) - 60000),
                }).update()
                call('update#mantle.party.MessageDeliveryAttempt', {
                    messageDeliveryId: deliveryId,
                    attemptSeqId: String(Number(delivery.attemptCount || 1)).padStart(3, '0'),
                    attemptKey: key,
                    outcome: 'pending',
                })
                call('create#moqui.basic.email.EmailMessage', {
                    statusId: 'ES_READY',
                    emailTemplateId: delivery.templateKey,
                    headersString: 'X-Mantle-Delivery: ' + key + '\r\n',
                })
                call('mantle.party.MessageServices.run#Deliveries', {})
            })
            const before = run(D + 'find#Deliveries', { siteId }).deliveryList.find(
                (row) => row.deliveryId === deliveryId,
            )
            const state = before.state,
                rev = Number(before.revision)
            const result = run(D + 'resolve#Delivery', {
                siteId,
                deliveryId,
                expectedRevision: rev,
                decision: 'confirmed-sent',
                reason: 'Provider test ledger confirms acceptance',
            })
            let stale = ''
            try {
                run(D + 'resolve#Delivery', {
                    siteId,
                    deliveryId,
                    expectedRevision: rev,
                    decision: 'confirmed-not-sent',
                    reason: 'Stale operator form',
                })
            } catch (error) {
                ec.message.clearErrors()
                stale = String(error.message)
            }
            return { state, result, stale }
        },
        then({ state, result, stale }) {
            state === 'uncertain'
            result.state === 'sent'
            stale.includes('reload')
        },
    },
)
feature(
    'an interrupted in-app notice retries instead of waiting for an operator',
    {
        when() {
            let deliveryId
            sys(() => {
                const delivery = ec.entity
                    .find('mantle.forum.ForumDelivery')
                    .condition({
                        siteId,
                        partyId: recipient,
                        channelCode: 'in-app',
                    })
                    .list()[0]
                deliveryId = delivery.forumDeliveryId
                delivery.set('statusId', 'FdlSending')
                delivery.set('startedDate', baseTime - 600000)
                delivery.update()
            })
            call('mantle.forum.DeliveryWorkerServices.reconcile#Delivery', {
                deliveryId,
            })
            return {
                state: ec.entity
                    .find('mantle.forum.ForumDelivery')
                    .disableAuthz()
                    .condition('forumDeliveryId', deliveryId)
                    .one().statusId,
            }
        },
        then({ state }) {
            state === 'FdlRetry'
        },
    },
)
const member = {}
let clock = baseTime + 60000,
    secondRoot
/* Each post moves the effective clock past the posting interval. */
function post(input) {
    clock += 20000
    ec.user.setEffectiveTime(clock)
    return run(F + 'publish#Post', {
        siteId,
        operationId: ec.user.randomString(32),
        ...input,
    })
}
function deliveries(postId) {
    const outbox = sys(() =>
        ec.entity
            .find('mantle.forum.ForumOutbox')
            .condition({ communicationEventId: postId, eventTypeCode: 'post' })
            .one(),
    )
    return outbox ? forumDeliveries({ outboxId: outbox.forumOutboxId }) : []
}
const of = (list, partyId, channel) =>
    list.find((v) => v.partyId === partyId && v.channel === channel)
const setPreferences = (user, input) => {
    login(user, 'Lantern-quartz-41!')
    const current = run(D + 'get#Preferences', {
        siteId,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
    })
    run(D + 'set#Preferences', {
        siteId,
        expectedRevision: current.revision,
        ...input,
    })
    login('john.doe')
}
feature('members with verified addresses and handles for preference checks', {
    when() {
        sys(() => {
            for (const name of ['first', 'mention', 'thread']) {
                const partyId = call(
                    'mantle.party.PartyServices.create#Person',
                    {
                        firstName: name,
                        lastName: 'Member',
                    },
                ).partyId
                call('mantle.party.PartyServices.create#PartyUserAccount', {
                    partyId,
                    username: 'pass.notice.' + name,
                    emailAddress: name + '.notice@example.test',
                    newPassword: 'Lantern-quartz-41!',
                    newPasswordVerify: 'Lantern-quartz-41!',
                })
                const account = ec.entity
                    .find('moqui.security.UserAccount')
                    .condition('username', 'pass.notice.' + name)
                    .one()
                call('create#moqui.security.public.VerifiedAddress', {
                    userId: account.userId,
                    emailAddress: account.emailAddress,
                    verifiedDate: baseTime,
                })
                call('create#mantle.public.PublicSiteParty', {
                    siteId,
                    partyId,
                    statusId: 'PspActive',
                    roleEnumId: 'PsroMember',
                    revision: 1,
                    joinedDate: baseTime,
                })
                call('create#mantle.public.PublicSiteProfile', {
                    siteId,
                    partyId,
                    handle: name,
                    displayName: name,
                    discoverabilityEnumId: 'PpdMembers',
                    revision: 1,
                })
                call('create#mantle.marketing.contact.ContactListParty', {
                    contactListId: categoryId,
                    partyId,
                    fromDate: baseTime - 60000,
                    statusId: 'CLPT_ACCEPTED',
                })
                member[name] = partyId
            }
        })
        setPreferences('pass.notice.first', {
            scopeType: 'site',
            scopeId: '_SITE_',
            watchLevel: 'WatchingFirstPost',
        })
        setPreferences('pass.notice.thread', {
            scopeType: 'topic',
            scopeId: rootId,
            watchLevel: 'Watching',
            emailMode: 'Notifications',
        })
        return {}
    },
    then() {
        Object.keys(member).length === 3
    },
})
feature(
    'first-post watching, mentions, muting and topic precedence decide each notice',
    {
        when() {
            capture.clear()
            secondRoot = post({
                contactListId: categoryId,
                title: 'Second topic',
                body: '<p>A new topic</p>',
            }).rootCommEventId
            const reply = post({
                rootCommEventId: secondRoot,
                body: '<p>Thanks @mention for the idea</p>',
            }).postId
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            setPreferences('pass.notice.mention', {
                scopeType: 'topic',
                scopeId: secondRoot,
                watchLevel: 'Muted',
            })
            const muted = post({
                rootCommEventId: secondRoot,
                body: '<p>Again @mention</p>',
            }).postId
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            return {
                root: deliveries(secondRoot),
                reply: deliveries(reply),
                muted: deliveries(muted),
            }
        },
        then({ root, reply, muted }) {
            of(root, member.first, 'in-app').reason === 'first-post'
            !of(reply, member.first, 'in-app')
            of(reply, member.mention, 'in-app').reason === 'mention'
            !of(muted, member.mention, 'in-app')
        },
    },
)
feature(
    'mailing-list mode emails every post; digest mode waits for the digest',
    {
        when() {
            setPreferences('pass.notice.first', {
                scopeType: 'category',
                scopeId: categoryId,
                emailMode: 'EveryPost',
            })
            setPreferences('pass.notice.mention', {
                scopeType: 'site',
                scopeId: '_SITE_',
                emailMode: 'Digest',
                digestPeriod: 'daily',
            })
            const reply = post({
                rootCommEventId: rootId,
                body: '<p>A reply for @mention</p>',
            }).postId
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            const list = deliveries(reply)
            const topicOverride = (() => {
                try {
                    setPreferences('pass.notice.first', {
                        scopeType: 'topic',
                        scopeId: rootId,
                        emailMode: 'EveryPost',
                    })
                    return ''
                } catch (e) {
                    ec.message.clearErrors()
                    login('john.doe')
                    return String(e.message)
                }
            })()
            return { list, topicOverride }
        },
        then({ list, topicOverride }) {
            of(list, member.first, 'email').reason === 'every-post'
            !of(list, member.first, 'in-app')
            of(list, member.mention, 'in-app').reason === 'mention'
            !of(list, member.mention, 'email')
            topicOverride.includes('mailing-list')
        },
    },
)
// an address the ledger blocks for every organization (a hard bounce of another sender's mail) gets no forum email either
// (plans/archive/Data-Model-Review.md, fault S5)
feature('a member whose address the ledger blocks gets no forum email', {
    when() {
        const suppressions = ec.resource.script('component://mr-mantle/service/mantle/party/MessageSuppressions.js')
        const block = sys(() =>
            suppressions.addFromIntake({
                destination: 'first.notice@example.test',
                reasonEnumId: 'MsrHardBounce',
                sourceRef: 'spec',
            }),
        )
        capture.clear()
        const reply = post({
            rootCommEventId: rootId,
            body: '<p>A reply to a blocked address</p>',
        }).postId
        sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
        const email = of(deliveries(reply), member.first, 'email')
        const sent = capture
            .getMessages()
            .filter((m) => m.toList.includes('first.notice@example.test')).length
        // ended, so the later features mail the member again
        sys(() =>
            call('update#mantle.party.MessageSuppression', {
                messageSuppressionId: block.suppressionId,
                thruDate: ec.user.nowTimestamp,
            }),
        )
        return { email, sent }
    },
    then({ email, sent }) {
        email.state === 'suppressed'
        sent === 0
    },
})
feature('a digest names accessible topics once per period', {
    when() {
        capture.clear()
        sys(() => call('mantle.forum.DeliveryWorkerServices.send#Digests', {}))
        sys(() => call('mantle.forum.DeliveryWorkerServices.send#Digests', {}))
        const prepared = forumDeliveries({ siteId, partyId: member.mention }).filter((v) => v.channel === 'digest')
        sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
        const digest = capture
            .getMessages()
            .filter((m) => m.toList.includes('mention.notice@example.test'))
        return { prepared: prepared.length, digest }
    },
    then({ prepared, digest }) {
        prepared === 1
        digest.length === 1
        digest[0].body.includes('Your forum digest')
    },
})
feature('replies thread under the mail the member already received', {
    when() {
        capture.clear()
        const reply = post({
            rootCommEventId: rootId,
            body: '<p>Threaded reply</p>',
        })
        sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
        const first = capture
            .getMessages()
            .find((m) => m.toList.includes('thread.notice@example.test'))
        capture.clear()
        post({
            rootCommEventId: rootId,
            parentCommEventId: reply.postId,
            body: '<p>A reply to the reply</p>',
        })
        sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
        const second = capture
            .getMessages()
            .find((m) => m.toList.includes('thread.notice@example.test'))
        return { first, second }
    },
    then({ first, second }) {
        first.messageId.length > 0
        second.inReplyTo === first.messageId
        second.references.includes(first.messageId)
        second.headers['List-Id'].startsWith(siteId)
    },
})
feature(
    'own posts reach mailing-list mode only when asked; an opt-out may stop the whole site',
    {
        when() {
            setPreferences('pass.notice.first', {
                scopeType: 'category',
                scopeId: categoryId,
                includeOwn: true,
            })
            login('pass.notice.first', 'Lantern-quartz-41!')
            // Past first-post review, so the post is delivered at once.
            sys(() =>
                call('create#mantle.forum.ForumMemberState', {
                    siteId,
                    partyId: member.first,
                    trustLevelEnumId: 'FtlBasic',
                    approvedContributions: 10,
                    dailyTopics: 0,
                    dailyReplies: 0,
                    revision: 1,
                }),
            )
            let own
            try {
                own = post({
                    rootCommEventId: rootId,
                    body: '<p>My own post</p>',
                })
            } catch (e) {
                ec.message.clearErrors()
                own = { error: String(e.message) }
            }
            login('john.doe')
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            const ownMail = own.postId
                ? of(deliveries(own.postId), member.first, 'email')
                : null
            capture.clear()
            post({ rootCommEventId: rootId, body: '<p>One more</p>' })
            sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
            const mail = capture
                .getMessages()
                .find((m) => m.toList.includes('first.notice@example.test'))
            const header = Object.entries(mail.headers).find(
                ([key]) => key.toLowerCase() === 'list-unsubscribe',
            )[1]
            const token = String(header).match(/token=([A-Za-z0-9_-]+)/)[1]
            const choices = run(D + 'inspect#OptOut', { siteId, token })
            run(D + 'apply#OptOut', { siteId, token, scopeType: 'site' })
            login('pass.notice.first', 'Lantern-quartz-41!')
            const site = run(D + 'get#Preferences', {
                siteId,
                scopeType: 'site',
                scopeId: '_SITE_',
            }).delivery
            login('john.doe')
            return { own, ownMail, choices, site }
        },
        then({ own, ownMail, choices, site }) {
            ownMail?.reason === 'every-post'
            choices.optOut['Or choose'].includes('all forum email')
            site.suppressed === 'Y'
            site.emailMode === 'None'
        },
    },
)
feature(
    'account, category and unsubscribe screens offer every delivery choice',
    {
        when() {
            const render = (path, params) => {
                const out = ec.screen
                    .makeTest()
                    .rootScreen('component://mr-pass/screen/Pass.xml')
                    .render(
                        path,
                        {
                            resolvedSiteId: siteId,
                            publicHost: 'outbox.example.test',
                            publicPath: '/forum',
                            ...params,
                        },
                        null,
                    )
                return { html: out.output, errors: out.errorMessages }
            }
            login('pass.notice.thread', 'Lantern-quartz-41!')
            const settings = render('Account/Settings', {}),
                category = render('Forum/Categories/CategoryDetail', {
                    contactListId: categoryId,
                }),
                notices = render('Account/Notifications', {})
            login('john.doe')
            return { settings, category, notices }
        },
        then({ settings, category, notices }) {
            settings.errors.length === 0
            settings.html.includes('value="EveryPost"')
            settings.html.includes('name="digestPeriod"')
            // a password change offers, ticked, to end the account's other sign-ins, and says what stays
            /<input[^>]*name="endCredentials"[^>]*checked/.test(settings.html)
            settings.html.includes('My SSH keys and desk phones stay.')
            category.errors.length === 0
            category.html.includes('PassCategoryDetailSetPreferences')
            notices.errors.length === 0
            notices.html.includes('Unread · watching')
            // an unread notice is chosen by its id
            /name="deliveryIds" value="\d+"/.test(notices.html)
        },
    },
)
feature('a site-wide stop wins over a narrower mailing-list mode', {
    when() {
        // 'first' chose Every post on the category and then stopped all forum email for the site.
        capture.clear()
        post({
            rootCommEventId: rootId,
            body: '<p>After the site-wide stop</p>',
        })
        sys(() => call('mantle.forum.DeliveryWorkerServices.dispatch#Outbox', {}))
        return {
            mailed: capture
                .getMessages()
                .some((m) => m.toList.includes('first.notice@example.test')),
        }
    },
    then({ mailed }) {
        mailed === false
    },
})
// Decision R11: a member's stop of a site's forum mail is their PartyConsent of the site's forum notices (PcpForumNotice): it
// stops this site's forum mail at the ledger's attempt and not another site's, and Marketing's purposes are another consent.
// 'first' stopped the whole site by the unsubscribe link above.
feature("a member's site stop is a consent of the site: it stops this site's forum mail only, never another site's or Marketing's", {
    when() {
        const M = 'mantle.party.MessageServices.'
        return sys(() => {
            call('create#moqui.basic.Enumeration', {
                enumId: 'MdsrcSpecOutbox',
                enumTypeId: 'MessageDeliverySource',
                description: 'Outbox spec source',
            })
            call('create#mantle.public.PublicSite', {
                siteId: 'OUTBOX_OTHER_SITE',
                ownerPartyId: 'ORG_ZIZI_SERVICES',
            })
            const consents = Array.from(
                ec.entity
                    .find('mantle.party.PartyConsent')
                    .condition({ partyId: member.first, purposeEnumId: 'PcpForumNotice' })
                    .list(),
            )
            const forumMail = (eventKey, site) =>
                call(M + 'queue#Delivery', {
                    eventKey,
                    sourceEnumId: 'MdsrcSpecOutbox',
                    recipientPartyId: member.first,
                    toAddress: 'first.notice@example.test',
                    templateKey: 'PASS_TEST_NOTICE',
                    siteId: site,
                    transactional: false,
                    marketingPurposeEnumId: 'PcpForumNotice',
                    consentOptOut: true,
                    bodyParameters: { title: 'Spec' },
                    sendNow: true,
                }).statusId
            call('mantle.party.ConsentServices.record#PartyConsent', {
                partyId: member.first,
                purposeEnumId: 'PcpMarketingEmail',
                statusId: 'PconGranted',
            })
            const marketing = call(M + 'queue#Delivery', {
                eventKey: 'spec:outbox-marketing',
                sourceEnumId: 'MdsrcSpecOutbox',
                recipientPartyId: member.first,
                toAddress: 'first.notice@example.test',
                templateKey: 'PASS_TEST_NOTICE',
                transactional: false,
                marketingPurposeEnumId: 'PcpMarketingEmail',
                bodyParameters: { title: 'Spec' },
                sendNow: true,
            }).statusId
            const state = (site) =>
                Array.from(
                    call('mantle.party.ConsentServices.get#PartyConsentState', {
                        partyId: member.first,
                        ...(site ? { siteId: site } : {}),
                    }).consentList,
                ).find((c) => c.purposeEnumId === 'PcpForumNotice')?.statusId || null
            return {
                consents,
                here: forumMail('spec:outbox-here', siteId),
                there: forumMail('spec:outbox-there', 'OUTBOX_OTHER_SITE'),
                marketing,
                stateHere: state(siteId),
                stateThere: state('OUTBOX_OTHER_SITE'),
                stateGlobal: state(null),
            }
        })
    },
    then(r) {
        r.consents.length === 1
        r.consents[0].siteId === siteId
        r.consents[0].statusId === 'PconWithdrawn'
        r.consents[0].sourceEnumId === 'PcsEmailLink'
        r.here === 'MdsSuppressed'
        r.there === 'MdsSent'
        r.marketing === 'MdsSent'
        r.stateHere === 'PconWithdrawn'
        r.stateThere === null
        r.stateGlobal === null
    },
})
feature('a narrower mode never lifts the site stop; choosing a mode for the site grants it again', {
    when() {
        setPreferences('pass.notice.first', {
            scopeType: 'category',
            scopeId: categoryId,
            emailMode: 'Notifications',
        })
        const stillStopped = sys(() => worker().forumStopped(siteId, member.first))
        setPreferences('pass.notice.first', {
            scopeType: 'site',
            scopeId: '_SITE_',
            emailMode: 'Notifications',
        })
        return {
            stillStopped,
            lifted: sys(() => worker().forumStopped(siteId, member.first)),
            rows: sys(() =>
                Array.from(
                    ec.entity
                        .find('mantle.party.PartyConsent')
                        .condition({ partyId: member.first, purposeEnumId: 'PcpForumNotice', siteId })
                        .orderBy('consentDate,partyConsentId')
                        .list(),
                ).map((v) => v.statusId),
            ),
        }
    },
    then({ stillStopped, lifted, rows }) {
        stillStopped === true
        lifted === false
        rows.join() === 'PconWithdrawn,PconGranted'
    },
})
// Marketing-Public §2 (forum preferences): one row a scope with a watch group and an email group, each resolved on its own from
// topic to category to site, an unset group inheriting; saving or clearing one group keeps the other.
feature('the watch and email settings inherit independently, and each is cleared on its own', {
    when() {
        const scopes = [
            ['topic', secondRoot],
            ['category', categoryId],
            ['site', '_SITE_'],
        ]
        const now = () => {
            const e = sys(() => worker().effective(siteId, member.thread, scopes))
            return {
                watch: e.watch,
                watchAt: e.watchScope?.scopeType || null,
                email: e.email,
                emailAt: e.emailScope?.scopeType || null,
                period: e.digestPeriod,
            }
        }
        setPreferences('pass.notice.thread', {
            scopeType: 'category',
            scopeId: categoryId,
            emailMode: 'Digest',
            digestPeriod: 'weekly',
        })
        setPreferences('pass.notice.thread', {
            scopeType: 'topic',
            scopeId: secondRoot,
            watchLevel: 'Watching',
        })
        const watchedTopic = now()
        setPreferences('pass.notice.thread', {
            scopeType: 'topic',
            scopeId: secondRoot,
            emailMode: 'None',
        })
        const topicNone = now()
        setPreferences('pass.notice.thread', {
            scopeType: 'topic',
            scopeId: secondRoot,
            clearEmail: true,
        })
        const emailReset = now()
        setPreferences('pass.notice.thread', {
            scopeType: 'topic',
            scopeId: secondRoot,
            clearWatch: true,
        })
        const watchReset = now()
        return { watchedTopic, topicNone, emailReset, watchReset }
    },
    then({ watchedTopic, topicNone, emailReset, watchReset }) {
        watchedTopic.watch === 'Watching' && watchedTopic.watchAt === 'topic'
        watchedTopic.email === 'Digest' && watchedTopic.emailAt === 'category' && watchedTopic.period === 'weekly'
        topicNone.email === 'None' && topicNone.emailAt === 'topic' && topicNone.watch === 'Watching'
        emailReset.email === 'Digest' && emailReset.emailAt === 'category' && emailReset.watch === 'Watching'
        watchReset.watch === 'Normal' && watchReset.watchAt === null
        watchReset.email === 'Digest' && watchReset.emailAt === 'category'
    },
})
