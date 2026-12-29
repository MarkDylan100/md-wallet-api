import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'crypto'
import { decrypt, encrypt, newApiKey, sha256 } from '@/libs/secrets'
import { verifyPaymongoSignature } from '@/gateways/paymongo/PaymongoGateway'
import PaymongoGateway from '@/gateways/paymongo/PaymongoGateway'
import { signBody } from '@/services/CallbackService'
import { gateway, gatewayNames } from '@/gateways'

process.env.WALLET_ENCRYPTION_KEY = 'a'.repeat(64)

test('stored secrets round-trip and are not readable as stored', () => {
    const stored = encrypt('sk_test_abc')
    assert.notEqual(stored, 'sk_test_abc')
    assert.ok(!stored.includes('sk_test_abc'))
    assert.equal(decrypt(stored), 'sk_test_abc')
    assert.notEqual(encrypt('same'), encrypt('same'), 'a fresh IV every time')
})

test('a tampered secret is rejected', () => {
    const parts = encrypt('secret').split(':')
    parts[3] = Buffer.from('other').toString('base64url')
    assert.throws(() => decrypt(parts.join(':')))
})

test('a wrong encryption key cannot read stored secrets', () => {
    const stored = encrypt('secret')
    process.env.WALLET_ENCRYPTION_KEY = 'b'.repeat(64)
    assert.throws(() => decrypt(stored))
    process.env.WALLET_ENCRYPTION_KEY = 'a'.repeat(64)
})

test('API keys are random and only their hash is compared', () => {
    const a = newApiKey(), b = newApiKey()
    assert.match(a, /^mdw_[A-Za-z0-9_-]{43}$/)
    assert.notEqual(a, b)
    assert.equal(sha256(a).length, 64)
})

const paymongoHeader = (body: string, secret: string, live = false, t = Math.floor(Date.now() / 1000)) => {
    const sig = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
    return `t=${t},te=${live ? '' : sig},li=${live ? sig : ''}`
}

test('PayMongo signature: valid, wrong secret, tampered body, too old, live vs test', () => {
    const body = JSON.stringify({ data: { attributes: { type: 'checkout_session.payment.paid' } } })
    const raw = Buffer.from(body)
    assert.equal(verifyPaymongoSignature(paymongoHeader(body, 'whsk_1'), raw, 'whsk_1', false), true)
    assert.equal(verifyPaymongoSignature(paymongoHeader(body, 'whsk_2'), raw, 'whsk_1', false), false)
    assert.equal(verifyPaymongoSignature(paymongoHeader(body, 'whsk_1'), Buffer.from(body + ' '), 'whsk_1', false), false)
    assert.equal(verifyPaymongoSignature(paymongoHeader(body, 'whsk_1', false, Math.floor(Date.now() / 1000) - 600), raw, 'whsk_1', false), false)
    assert.equal(verifyPaymongoSignature(paymongoHeader(body, 'whsk_1', true), raw, 'whsk_1', true), true)
    assert.equal(verifyPaymongoSignature(paymongoHeader(body, 'whsk_1', true), raw, 'whsk_1', false), false)
    assert.equal(verifyPaymongoSignature(undefined, raw, 'whsk_1', false), false)
})

test('PayMongo webhook parsing and key checks', () => {
    const event = { data: { attributes: { type: 'checkout_session.payment.paid', data: { id: 'cs_1', attributes: { payment_method_used: 'gcash', payments: [{ attributes: { status: 'paid', amount: 12345 } }] } } } } }
    assert.equal(PaymongoGateway.webhookCheckoutId(event), 'cs_1')
    assert.deepEqual(PaymongoGateway.parseWebhook(event), { kind: 'paid', checkoutId: 'cs_1', amountPaid: 123.45, method: 'gcash' })
    assert.equal(PaymongoGateway.webhookCheckoutId({ data: { attributes: { type: 'payment.paid', data: { id: 'pay_1' } } } }), null)
    assert.equal(PaymongoGateway.parseWebhook({ data: { attributes: { type: 'checkout_session.expired', data: { id: 'cs_1' } } } }).kind, 'ignored')
    assert.equal(PaymongoGateway.modeOf({ secret_key: 'sk_live_x' }), 'live')
    assert.equal(PaymongoGateway.modeOf({ secret_key: 'sk_test_x' }), 'test')
    assert.throws(() => PaymongoGateway.validateCredentials({ secret_key: 'pk_test_x', webhook_secret: 'whsk_x' }))
    assert.throws(() => PaymongoGateway.validateCredentials({ secret_key: 'sk_test_x', webhook_secret: 'nope' }))
    assert.doesNotThrow(() => PaymongoGateway.validateCredentials({ secret_key: 'sk_test_x', webhook_secret: 'whsk_x' }))
})

test('gateway registry', () => {
    assert.deepEqual(gatewayNames(), ['paymongo', 'hitpay'])
    assert.throws(() => gateway('stripe'), (e: any) => e.error_code === 'E_UNKNOWN_GATEWAY')
})

test('callback signature is HMAC of t.body with the project secret', () => {
    const header = signBody('whsec_x', '{"a":1}', 1700000000)
    assert.equal(header, `t=1700000000,v1=${createHmac('sha256', 'whsec_x').update('1700000000.{"a":1}').digest('hex')}`)
})

test('HitPay webhook signature: HMAC-SHA256 of the raw body with the webhook salt', async () => {
    const { verifyHitpaySignature } = await import('@/gateways/hitpay/HitpayGateway')
    const body = Buffer.from(JSON.stringify({ id: 'abc', status: 'completed', payment_methods: ['gcash'] }))
    const good = createHmac('sha256', 'salt1').update(body).digest('hex')
    assert.equal(verifyHitpaySignature(good, body, 'salt1'), true)
    assert.equal(verifyHitpaySignature(good, body, 'salt2'), false)
    assert.equal(verifyHitpaySignature(good, Buffer.from(body.toString() + ' '), 'salt1'), false)
    assert.equal(verifyHitpaySignature(undefined, body, 'salt1'), false)
})

test('HitPay webhook: completed payment request is a paid event; others are ignored', () => {
    const hitpay = gateway('hitpay')
    const body = { id: 'req_1', status: 'completed', amount: '1025.61', payment_methods: ['gcash'], payments: [{ status: 'succeeded', amount: '1025.61', payment_type: 'gcash' }] }
    assert.equal(hitpay.webhookCheckoutId(body), 'req_1')
    assert.deepEqual(hitpay.parseWebhook(body), { kind: 'paid', checkoutId: 'req_1', amountPaid: 1025.61, method: 'gcash' })
    assert.equal(hitpay.parseWebhook({ ...body, status: 'pending', payments: [] }).kind, 'ignored')
    assert.deepEqual(gatewayNames(), ['paymongo', 'hitpay'])
})
