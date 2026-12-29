import axios, { AxiosInstance } from 'axios'
import { createHmac, timingSafeEqual } from 'crypto'
import { Request } from 'express'
import { CheckoutInput, CheckoutSession, GatewayCredentials, PaymentGateway, PaymentMethodInfo, WebhookEvent } from '@/gateways/PaymentGateway'

/**
 * HitPay (https://docs.hitpayapp.com): hosted checkouts are "payment requests"; a webhook set up in
 * the dashboard (Developers → Webhooks, event payment_request.completed) reports them paid. Keys per project:
 *   api_key        the business API key
 *   webhook_salt   the salt of the webhook endpoint pointing at POST /webhooks/hitpay (not the API-key salt)
 *   environment    sandbox or live (HitPay's keys do not say which)
 *
 * Note: HitPay's sandbox does not offer the Philippine methods (GCash, QR Ph, ...): test those live.
 * After paying, HitPay sends the payer to the one redirect_url (our success_url) with
 * ?reference=<payment request id>&status=<completed|canceled|...>: success pages should show the
 * failed page when status is not "completed".
 */

/**
 * Philippine methods and HitPay's fees (https://www.hitpayapp.com/ph/pricing, rates checked
 * 1 Dec 2026; they exclude 12% VAT, which HitPay adds on top from 1 Jan 2027). Cards use the
 * local-card rate; international cards are 4% + ₱15, so the merchant absorbs the difference.
 * Update these when HitPay changes its prices or gives the account custom rates.
 */
const METHODS: PaymentMethodInfo[] = [
    { id: 'qrph_netbank', label: 'QR Ph', fee: { percent: 1, fixed: 0, min: 20 } },
    { id: 'gcash', label: 'GCash', fee: { percent: 2.3, fixed: 0 } },
    { id: 'grabpay_direct', label: 'GrabPay', fee: { percent: 2.2, fixed: 0 } },
    { id: 'shopee_pay', label: 'ShopeePay', fee: { percent: 2.5, fixed: 0 } },
    // BillEase (1.5%) is left out: HitPay refuses it until it is activated on the account
    // ("payment method (billease) is unavailable for your account"). Add it back once it is:
    // { id: 'billease', label: 'BillEase', fee: { percent: 1.5, fixed: 0 } },
    { id: 'card_cybersource', label: 'Card (Visa / Mastercard)', fee: { percent: 3, fixed: 15 } },
]
const VAT_ON_FEE = 0.12
const MIN_AMOUNT = 1

const BASE_URL = { sandbox: 'https://api.sandbox.hit-pay.com/v1', live: 'https://api.hit-pay.com/v1' }
const environmentOf = (credentials: GatewayCredentials) => credentials.environment === 'live' ? 'live' : 'sandbox'

/** One HTTP client per API key */
const clients = new Map<string, AxiosInstance>()
const client = (credentials: GatewayCredentials) => {
    const apiKey = credentials.api_key
    if (!apiKey) throw { status: 503, message: 'HitPay is not configured for this project', error_code: 'E_GATEWAY_NOT_CONFIGURED' }
    const environment = environmentOf(credentials)
    const cacheKey = `${environment}:${apiKey}`
    let instance = clients.get(cacheKey)
    if (!instance) {
        instance = axios.create({
            baseURL: BASE_URL[environment],
            timeout: 15000,
            headers: { 'X-BUSINESS-API-KEY': apiKey, 'X-Requested-With': 'XMLHttpRequest', accept: 'application/json' },
        })
        clients.set(cacheKey, instance)
    }
    return instance
}

/** HitPay errors become our { status, message, error_code } (never echoing the key) */
const gatewayError = (error: any) => {
    const upstream = error?.response
    if (!upstream) return { status: 503, message: 'HitPay is unreachable. Please try again.', error_code: 'E_GATEWAY_UNAVAILABLE' }
    const errors = upstream.data?.errors
    const detail = upstream.data?.message ?? (errors && typeof errors === 'object' ? Object.values(errors).flat()[0] : undefined)
    return {
        status: upstream.status >= 500 ? 502 : 422,
        message: detail ? `HitPay: ${detail}` : 'HitPay rejected the request',
        error_code: 'E_GATEWAY',
        details: { gateway_status: upstream.status },
    }
}

const money = (value: unknown) => Math.round(Number(value || 0) * 100) / 100

const toSession = (request: any): CheckoutSession => {
    const payments: any[] = Array.isArray(request?.payments) ? request.payments : []
    const succeeded = payments.filter(p => p?.status === 'succeeded')
    const status = String(request?.status ?? '')
    const amountPaid = succeeded.length
        ? money(succeeded.reduce((total, p) => total + Number(p.amount || 0), 0))
        : status === 'completed' ? money(request.amount) : 0
    return {
        id: request.id,
        checkoutUrl: request.url,
        status: amountPaid > 0 ? 'paid' : status === 'expired' ? 'expired' : ['canceled', 'failed', 'inactive'].includes(status) ? 'cancelled' : 'open',
        amountPaid,
        method: succeeded[0]?.payment_type ?? null,
        livemode: false,
    }
}

/** `Hitpay-Signature`: hex HMAC-SHA256 of the raw body with the webhook endpoint's salt */
export const verifyHitpaySignature = (signature: string | undefined, rawBody: Buffer | undefined, salt: string) => {
    if (!signature || !rawBody || !salt) return false
    const expected = Buffer.from(createHmac('sha256', salt).update(rawBody).digest('hex'), 'hex')
    const given = Buffer.from(signature.trim(), 'hex')
    return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected)
}

const HitpayGateway: PaymentGateway = {
    name: 'hitpay',
    label: 'HitPay',
    credentialFields: [
        { key: 'api_key', label: 'Business API key', required: true },
        { key: 'webhook_salt', label: 'Webhook salt (Developers → Webhooks → your endpoint)', required: true },
        { key: 'environment', label: 'Environment (sandbox or live)', required: true },
    ],
    minAmount: MIN_AMOUNT,
    currencies: ['PHP'],
    methods: METHODS,
    feeTaxRate: VAT_ON_FEE,

    modeOf: (credentials) => environmentOf(credentials) === 'live' ? 'live' : 'test',

    validateCredentials: (credentials) => {
        // Accept Sandbox / test / production as well (stored as sandbox or live)
        const environment = String(credentials.environment ?? '').trim().toLowerCase()
        credentials.environment = ({ test: 'sandbox', testing: 'sandbox', staging: 'sandbox', production: 'live', prod: 'live' } as Record<string, string>)[environment] ?? environment
        if (!String(credentials.api_key ?? '').trim()) throw new Error('api_key is required')
        if (!String(credentials.webhook_salt ?? '').trim()) throw new Error('webhook_salt is required')
        if (!['sandbox', 'live'].includes(String(credentials.environment ?? ''))) throw new Error('environment must be sandbox or live')
    },

    createCheckout: async (credentials, input: CheckoutInput) => {
        if (input.amount < MIN_AMOUNT) {
            throw { status: 422, message: `Online payments must be at least ₱${MIN_AMOUNT}`, error_code: 'E_AMOUNT_TOO_LOW' }
        }
        const form = new URLSearchParams()
        form.append('amount', input.amount.toFixed(2))
        form.append('currency', input.currency)
        form.append('purpose', input.name.slice(0, 255))
        form.append('reference_number', input.reference)
        form.append('redirect_url', input.successUrl)
        for (const method of input.methods?.length ? input.methods : METHODS.map(m => m.id)) form.append('payment_methods[]', method)
        const response = await client(credentials).post('/payment-requests', form.toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }).catch((error) => { throw gatewayError(error) })
        return { ...toSession(response.data), livemode: environmentOf(credentials) === 'live' }
    },

    getCheckout: async (credentials, checkoutId) => {
        const response = await client(credentials).get(`/payment-requests/${encodeURIComponent(checkoutId)}`)
            .catch((error) => { throw gatewayError(error) })
        return { ...toSession(response.data), livemode: environmentOf(credentials) === 'live' }
    },

    /** Payment request events carry the payment request itself: its id is our payment_reference */
    webhookCheckoutId: (body) => (typeof body?.id === 'string' && Array.isArray(body?.payment_methods) ? body.id : null),

    verifyWebhook: (credentials, req: Request) =>
        verifyHitpaySignature(req.header('hitpay-signature'), req.rawBody, credentials.webhook_salt ?? ''),

    parseWebhook: (body): WebhookEvent => {
        const session = toSession(body)
        if (session.status !== 'paid') return { kind: 'ignored', reason: `payment request ${body?.status ?? 'unknown'}` }
        return { kind: 'paid', checkoutId: session.id, amountPaid: session.amountPaid, method: session.method }
    },
}

export default HitpayGateway
