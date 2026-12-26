/* Authentication stays at the configured authority; the browser sees only its local session. */
// hemp: mr-pass:process/SignInAtAuthority
const verbs = {
    startSession: ['start', 'Session', 'session'],
    completeSession: ['complete', 'Session', 'challenge'],
    sendSessionCode: ['send', 'SessionCode', 'code'],
    beginRegistration: ['begin', 'Registration', 'registration'],
    verifyRegistration: ['verify', 'Registration', 'verification'],
    requestRecovery: ['request', 'Recovery', 'recovery'],
    endSession: ['end', 'Session', 'logout'],
    manageAccount: ['manage', 'Account', 'security'],
    manageFactorRecovery: ['manage', 'FactorRecovery', 'factorrecovery'],
}
const fail = (kind, text) => {
    const e = new Error(text)
    e.moquiErrorKind = kind
    throw e
}
/* The remote transport, REST or gRPC (Transport.js). */
const transport = () =>
    ec.resource.script('component://mr-pass/service/pass/Transport.js')
function remoteAccount(action, input, siteId) {
    return transport().ssoAccount(action, input, siteId)
}
function startSso(parameters, siteId) {
    if (transport().isLocal(siteId)) {
        if (
            !String(ec.factory.getConfValue('pass-authority@sso-flows') || '')
                .split(',')
                .includes(parameters.authFlowId)
        )
            fail('Unauthorized', 'Sign-in provider is unavailable')
        const info = ec.service
            .sync()
            .throwOnError(true)
            .name('pass.Facade.call#Operation')
            .parameters({ operation: 'getSiteInfo', input: { siteId } })
            .call().result
        // the framework's callback signs in and goes there itself: where the visitor came from, else where any sign-in lands,
        // and nothing is left in the session for a later one
        const returnTo =
            safeReturnPath(parameters.returnTo) ||
            safeReturnPath(ec.web.sessionAttributes.passReturnTo) ||
            landing(info)
        ec.web.sessionAttributes.remove('passReturnTo')
        // an account already signed in that starts a provider sign-in is signing in again (Smithy's "Sign in again" before
        // a git credential, SEC-PFS-63): asked as a re-authentication, an OpenID provider signs the user in afresh
        // (prompt=login) and an OAuth provider's sign-in counts as recent (check#RecentAuth)
        ec.service
            .sync()
            .throwOnError(true)
            .name('org.moqui.sso.AuthServices.login#User')
            .parameters({
                authFlowId: parameters.authFlowId,
                returnTo,
                askFirst: true,
                ...(ec.user.userId ? { reauth: true } : {}),
            })
            .call()
        return { externalRedirect: true }
    }
    const state = ec.user.randomString(32),
        verifier = ec.user.randomString(64)
    const result = remoteAccount(
        'sso-prepare',
        { authFlowId: parameters.authFlowId, state, verifier },
        siteId,
    )
    ec.web.sessionAttributes.passSsoState = state
    ec.web.sessionAttributes.passSsoVerifier = verifier
    ec.web.sessionAttributes.passSsoHandoffId = result.handoffId
    // the browser's front channel goes to the authority's web address, on either transport
    return {
        redirectUrl:
            transport().webBase() +
            '/rest/s1/pass/v1/sites/' +
            encodeURIComponent(siteId) +
            '/account/sso?handoffId=' +
            encodeURIComponent(result.handoffId),
    }
}
function finishSso(parameters, siteId) {
    const attrs = ec.web.sessionAttributes
    if (
        !attrs.passSsoState ||
        parameters.state !== attrs.passSsoState ||
        parameters.handoffId !== attrs.passSsoHandoffId
    )
        fail('Unauthorized', 'Sign-in state changed; start again')
    const result = remoteAccount(
        'sso-exchange',
        {
            handoffId: parameters.handoffId,
            code: parameters.code,
            verifier: attrs.passSsoVerifier,
        },
        siteId,
    )
    ec.web.rotateSession()
    keepDelegation(result)
    for (const key of ['passSsoState', 'passSsoVerifier', 'passSsoHandoffId'])
        attrs.remove(key)
    // Shop P4: the session's cart attached to the account
    shopCart().signedIn(
        siteId,
        shopCart().tokenOf(siteId),
        ec.context.get('siteInfo'),
    )
    return { authenticated: true }
}
/* A local path only: one leading slash, no backslash, whitespace or control character
   (browsers drop tabs, so "/\t/host" would otherwise be read as "//host"). */
function safeReturnPath(value) {
    const path = String(value || '')
    return /^\/(?![\/\\])[^\s\\\u0000-\u001f\u007f]*$/.test(path) ? path : null
}
function rememberReturn(parameters) {
    const destination = safeReturnPath(parameters.returnTo)
    if (destination) ec.web.sessionAttributes.passReturnTo = destination
}
/* The visitor's sign-in at the authority, in this server's own session: the delegation, whose they are, and since when,
   which this server's absolute session limit counts from (session-config absolute-hours; moqui-core user/session.rs
   SIGNED_IN) as the authority's ends the delegation. */
function keepDelegation({ credential, subject }) {
    const attrs = ec.web.sessionAttributes
    attrs.passDelegation = credential
    attrs.passSubject = JSON.stringify(subject)
    attrs.moquiSignedInAt = String(ec.user.timestampMillis(ec.user.nowTimestamp))
}
function clearRemoteSession() {
    for (const key of [
        'passDelegation',
        'passSubject',
        'moquiSignedInAt',
        'passAuthorityCookie',
        'passAuthoritySession',
    ])
        ec.web.sessionAttributes.remove(key)
}
/* Shop P4: the session's Shop cart at sign-in and sign-out (Shop/ShopCart.js; never fails either). */
const shopCart = () =>
    ec.resource.script('component://mr-pass/screen/Shop/ShopCart.js')
const signedIn = () =>
    !!ec.user.userId || !!ec.web.sessionAttributes.passDelegation
function call(op, parameters, siteId) {
    if (op === 'endSession')
        shopCart().signingOut(siteId, ec.context.get('siteInfo'))
    if (['startSession', 'completeSession'].includes(op)) {
        const token = siteId ? shopCart().tokenOf(siteId) : null
        const result = callAuthority(op, parameters, siteId)
        rememberReturn(parameters)
        // what the second factor's page offers to send a code to (waitingFactors below), until the sign-in is done
        if (result?.secondFactorRequired)
            ec.web.sessionAttributes.passSendableFactors = JSON.stringify(
                result.sendableFactors || [],
            )
        else ec.web.sessionAttributes.remove('passSendableFactors')
        if (result?.authenticated && signedIn())
            shopCart().signedIn(siteId, token, ec.context.get('siteInfo'))
        return result
    }
    if (op === 'startSso') {
        const result = startSso(parameters, siteId)
        // another server's sign-in comes back by Account/Sso, which reads it
        if (!result.externalRedirect) rememberReturn(parameters)
        return result
    }
    if (op === 'endSession' && !transport().isLocal(siteId)) {
        // Sign-out always ends the local session; revoking the remote credential is best effort.
        try {
            return callAuthority(op, parameters, siteId)
        } catch (error) {
            ec.logger.warn(
                'Remote sign-out revocation failed: ' + error.message,
            )
            return {}
        } finally {
            clearRemoteSession()
            // the browser starts over, as a local sign-out does: nothing the session held stays for the next person
            ec.web.renewSession()
        }
    }
    const result = callAuthority(op, parameters, siteId)
    rememberReturn(parameters)
    return result
}
function callAuthority(op, parameters, siteId) {
    const spec = verbs[op]
    if (!spec) fail('NotFound', 'Account action not found')
    const allowed = {
        startSession: ['username', 'password'],
        completeSession: ['code'],
        sendSessionCode: ['factorId'],
        beginRegistration: ['emailAddress', 'invitationToken'],
        verifyRegistration: ['token', 'newPassword'],
        requestRecovery: ['emailAddress'],
        endSession: [],
        manageAccount: [
            'action',
            'oldPassword',
            'newPassword',
            'newPasswordVerify',
            'code',
            'endCredentials',
            'visitId',
        ],
        manageFactorRecovery: ['action', 'token', 'code'],
    }[op]
    const input = Object.fromEntries(
        allowed
            .filter((k) => parameters[k] != null)
            .map((k) => [k, parameters[k]]),
    )
    let result
    if (transport().isLocal(siteId)) {
        if (op === 'beginRegistration') {
            const s = ec.service
                .sync()
                .throwOnError(true)
                .name('pass.Facade.call#Operation')
                .parameters({ operation: 'getSiteInfo', input: { siteId } })
                .call().result.site
            // Same rule as the authority's registration route: an unpublished site takes no registrations.
            if (s.state !== 'published')
                fail('Unauthorized', ec.l10n.localize('Registration is closed'))
            if (s.registrationMode !== 'open') {
                if (
                    s.registrationMode !== 'invitation' ||
                    !input.invitationToken
                )
                    fail('Unauthorized', ec.l10n.localize('Registration is closed'))
                ec.service
                    .sync()
                    .throwOnError(true)
                    .name('pass.Facade.call#Operation')
                    .parameters({
                        operation: 'inspectInvitation',
                        input: {
                            siteId,
                            token: input.invitationToken,
                            emailAddress: input.emailAddress,
                        },
                    })
                    .call()
            }
        }
        result = ec.service
            .sync()
            .throwOnError(true)
            .name('org.moqui.public.AccountServices.' + spec[0] + '#' + spec[1])
            .parameters({
                input:
                    op === 'manageFactorRecovery'
                        ? ec.resource
                              .script('component://mr-mantle/script/PassAuthority.js')
                              .factorRecoveryInput(input, siteId)
                        : input,
            })
            .call().result
    } else {
        // the authority's session (a second factor in progress) rides along: REST's cookie, or gRPC's handle
        result = transport().account(spec[2], input, siteId)
        if (result.credential) {
            ec.web.rotateSession()
            keepDelegation(result)
            delete result.credential
        }
    }
    if (op === 'endSession') clearRemoteSession()
    return result
}
/* The addresses and phones the sign-in under way can have a code sent to, as the authority answered them to the right
   password: [{factorId, factorTypeEnumId, address}], the address masked. */
function waitingFactors() {
    return JSON.parse(ec.web.sessionAttributes.passSendableFactors || '[]')
}
/* The same for a signed-in visitor, whose account a form (the password change, Git access) asks for a code: none for an
   account with no second factor. The page goes without the button when the authority does not answer. */
function accountFactors(siteId) {
    if (!signedIn()) return []
    try {
        return Array.from(
            callAuthority('manageAccount', { action: 'factors' }, siteId)
                .sendableFactors || [],
        )
    } catch (error) {
        ec.message.clearErrors()
        ec.logger.warn(
            'The factors of an account were not read: ' + error.message,
        )
        return []
    }
}
/* The save of SendCode.html.fancy's form (sendSessionCode) on a page's screen: the code asked for, then back to `back` with
   what to say. Its own transaction, so a refusal rolls back only this. */
function sendCode(siteId, parameters, back) {
    let told = 'sent'
    try {
        ec.transaction.runRequireNew(null, 'Send a code', () =>
            callAuthority('sendSessionCode', parameters, siteId),
        )
    } catch (error) {
        if (error.moquiErrorKind !== 'Tarpit') throw error
        ec.message.clearErrors()
        told = 'limited'
    }
    ec.web.response.sendRedirect(back + '?' + told + '=true')
}
/* A lost second factor (Account/FactorRecovery.xml): one step of its recovery at the authority, by the form's action. Its
   answer, in a transaction of its own, or {limited} when asked too often. */
const RECOVERY_STEPS = ['request', 'start', 'cancel', 'use', 'confirm']
function recoverFactor(parameters, siteId) {
    const action = String(parameters.formAction || '')
    if (!RECOVERY_STEPS.includes(action))
        fail('Unprocessable', ec.l10n.localize('Unknown form action'))
    try {
        const result = ec.transaction.runRequireNew(null, 'Recover a second factor', () =>
            callAuthority(
                'manageFactorRecovery',
                { action, token: parameters.token, code: parameters.code },
                siteId,
            ),
        )
        if (result?.authenticated) ec.web.sessionAttributes.remove('passSendableFactors')
        return result || {}
    } catch (error) {
        if (error.moquiErrorKind !== 'Tarpit') throw error
        ec.message.clearErrors()
        return { limited: true }
    }
}
/* What the page shows of a new authenticator while this session sets one up: {open, username, qrSecret, qrUri}. */
function factorEnrolment(siteId) {
    if (signedIn()) return { open: false }
    return callAuthority('manageFactorRecovery', { action: 'enrolment' }, siteId) || { open: false }
}
/* Where a sign-in lands with no return path (Shop P5, F71): the site's root app (Forum or Shop at '/'), else its Forum
   mount, else the site's root. */
function landing(siteInfo) {
    const mounts = siteInfo?.mounts || []
    if (mounts.some((m) => m.pathPrefix === '/')) return '/'
    const forum = mounts.find((m) => m.app === 'forum')
    return forum ? forum.pathPrefix : '/'
}
;({
    call,
    finishSso,
    safeReturnPath,
    landing,
    waitingFactors,
    accountFactors,
    sendCode,
    recoverFactor,
    factorEnrolment,
})
