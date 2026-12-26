const A = 'org.moqui.public.AccountServices.'
const account = (op, input) => call(A + op, { input }).result
const registered = {
    siteId: 'PASS_AUTH',
    clientId: 'test',
    clientSecret: 'test-deployment-secret',
}
const verifier = 'v'.repeat(64),
    state = 's'.repeat(32)
let handoffId, code
function fails(work) {
    try {
        work()
        return ''
    } catch (error) {
        ec.message.clearErrors()
        return String(error.message)
    }
}
spec({
    stepwise: true,
    setupSpec() {
        login('john.doe')
        const old = ec.artifactExecution.disableAuthz()
        try {
            call('create#moqui.security.sso.AuthFlow', {
                authFlowId: 'PASS_TEST_OIDC',
                authFlowTypeEnumId: 'AftOidc',
                disabled: 'N',
            })
        } finally {
            if (!old) ec.artifactExecution.enableAuthz()
        }
    },
    cleanupSpec() {
        login('john.doe')
    },
})
feature(
    'SSO handoff uses the registered callback and stores only challenge digests',
    {
        when() {
            const prepared = account('prepare#Sso', {
                ...registered,
                authFlowId: 'PASS_TEST_OIDC',
                state,
                verifier,
            })
            handoffId = prepared.handoffId
            const row = ec.entity
                .find('moqui.security.public.SsoHandoff')
                .disableAuthz()
                .condition('ssoHandoffId', handoffId)
                .one()
            return {
                callback: row.callbackUri,
                hash: row.verifierHash,
                refused: fails(() =>
                    account('prepare#Sso', {
                        ...registered,
                        clientSecret: 'wrong',
                        authFlowId: 'PASS_TEST_OIDC',
                        state,
                        verifier,
                    }),
                ),
            }
        },
        then({ callback, hash, refused }) {
            callback === 'https://frontend.example.test/account/Sso'
            hash !== verifier
            refused.includes('Unregistered')
        },
    },
)
feature(
    'SSO callback is browser-bound and exchanges a single-use site-scoped code',
    {
        when() {
            const missingState = fails(() =>
                account('complete#Sso', { siteId: 'PASS_AUTH', handoffId }),
            )
            ec.web.sessionAttributes.passSsoHandoffId = handoffId
            const callback = account('complete#Sso', {
                siteId: 'PASS_AUTH',
                handoffId,
            })
            code = callback.redirectUrl.match(/[?&]code=([^&]+)/)[1]
            const wrongVerifier = fails(() =>
                account('exchange#Sso', {
                    ...registered,
                    handoffId,
                    code,
                    verifier: 'x'.repeat(64),
                }),
            )
            const exchanged = account('exchange#Sso', {
                ...registered,
                handoffId,
                code,
                verifier,
            })
            const replay = fails(() =>
                account('exchange#Sso', {
                    ...registered,
                    handoffId,
                    code,
                    verifier,
                }),
            )
            return { missingState, wrongVerifier, exchanged, replay }
        },
        then({ missingState, wrongVerifier, exchanged, replay }) {
            missingState.includes('expired')
            wrongVerifier.includes('expired')
            exchanged.authenticated === true
            exchanged.credential.length === 64
            replay.includes('expired')
        },
    },
)
feature("a local site's sign-in page starts a provider sign-in that comes back to where the visitor was, else to the site's landing", {
    when() {
        login('john.doe')
        const wasDisabled = ec.artifactExecution.disableAuthz()
        let siteId
        try {
            const once = (entity, values) =>
                ec.entity.find(entity).condition({ authFlowId: 'PASS_TEST_SSO' }).one() ||
                call('create#' + entity, { authFlowId: 'PASS_TEST_SSO', ...values })
            // ClientFixtures' provider, whose start asks it nothing
            once('moqui.security.sso.AuthFlow', { authFlowTypeEnumId: 'AftOauth', description: 'Proof provider', disabled: 'N' })
            once('moqui.security.sso.OauthFlow', {
                clientTypeEnumId: 'OctOauth20',
                clientId: 'pass-proof',
                secret: 'pass-proof-secret',
                authorizeUrl: 'https://idp.example.test/authorize',
                tokenUrl: 'https://idp.example.test/token',
                userInfoUrl: 'https://idp.example.test/user',
                scope: 'email',
            })
            const site = (operation, input) => call('mantle.public.SiteServices.' + operation, { input }).result
            siteId = site('create#Site', {
                name: 'PASS provider sign-in',
                ownerOrganizationId: 'ORG_ZIZI_SERVICES',
                ownerPartyId: ec.user.userAccount.partyId,
            }).siteId
            site('store#Mounts', {
                siteId,
                expectedRevision: 1,
                mounts: [
                    { app: 'forum', pathPrefix: '/talk' },
                    { app: 'account', pathPrefix: '/account' },
                ],
                hosts: [{ hostname: 'provider.example.test', canonical: true }],
            })
            site('update#Site', { siteId, state: 'published', name: 'PASS provider sign-in', expectedRevision: 2 })
        } finally {
            if (!wasDisabled) ec.artifactExecution.enableAuthz()
        }
        logout()
        const start = (parameters) => {
            const out = ec.screen
                .makeTest()
                .rootScreen('component://mr-pass/screen/Pass.xml')
                .render(
                    'Account/Login/save',
                    {
                        resolvedSiteId: siteId,
                        publicHost: 'provider.example.test',
                        publicPath: '/account/Login/save',
                        moquiSessionToken: ec.web.sessionToken,
                        formAction: 'startSso',
                        authFlowId: 'PASS_TEST_SSO',
                        ...parameters,
                    },
                    'post',
                )
            // a test's request does not say which site it comes from, so the page that asks first answers, with the way back
            const page = String(out.output)
            return {
                errors: out.errorMessages.join(' '),
                asks: page.includes('action="/sso/login"') && page.includes('PASS_TEST_SSO'),
                returnTo: (/name="returnTo" value="([^"]*)"/.exec(page) || [])[1],
                left: ec.web.sessionAttributes.passReturnTo ?? null,
            }
        }
        const outcome = {
            topic: start({ returnTo: '/talk/t/12/a-topic' }),
            plain: start({}),
            elsewhere: start({ returnTo: 'https://other.example.test/' }),
        }
        login('john.doe')
        return outcome
    },
    then({ topic, plain, elsewhere }) {
        topic == { errors: '', asks: true, returnTo: '/talk/t/12/a-topic', left: null }
        plain == { errors: '', asks: true, returnTo: '/talk', left: null }
        elsewhere == { errors: '', asks: true, returnTo: '/talk', left: null }
    },
})
