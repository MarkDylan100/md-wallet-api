import axios, { AxiosInstance } from 'axios'
import { createHmac, timingSafeEqual } from 'crypto'
import { Request } from 'express'
import { CheckoutInput, CheckoutSession, GatewayCredentials, PaymentGateway, PaymentMethodInfo, WebhookEvent } from '@/gateways/PaymentGateway'

/**
 * PayMongo (https://developers.paymongo.com): hosted checkout sessions and the
 * checkout_session.payment.paid webhook. Keys per project:
 *   secret_key      sk_test_... (sandbox) or sk_live_...
 *   webhook_secret  whsk_... of the webhook pointing at POST /webhooks/paymongo
 */

/**
 * Methods offered at checkout and PayMongo's standard fees (https://www.paymongo.com/pricing,
 * read 2026-12-28; VAT-exclusive, and 12% VAT is charged on the fee). Cards use the local-card
 * rate; international cards cost PayMongo 4.02% + ₱13.39, so the merchant absorbs the difference.
 * Update these when PayMongo changes its prices or gives the account custom rates.
 */
const METHODS: PaymentMethodInfo[] = [
    { id: 'qrph', label: 'QR Ph', fee: { percent: 1.34, fixed: 0 } },
    { id: 'gcash', label: 'GCash', fee: { percent: 2.23, fixed: 0 } },
    { id: 'paymaya', label: 'Maya', fee: { percent: 1.79, fixed: 0 } },
    { id: 'grab_pay', label: 'GrabPay', fee: { percent: 1.96, fixed: 0 } },
    { id: 'shopee_pay', label: 'ShopeePay', fee: { percent: 1.70, fixed: 0 } },
    { id: 'card', label: 'Card (Visa / Mastercard)', fee: { percent: 3.125, fixed: 13.39 } },
]
const VAT_ON_FEE = 0.12
/** PayMongo rejects checkout amounts below ₱20 */
const MIN_AMOUNT = 20
const SIGNATURE_TOLERANCE_SECONDS = 5 * 60

const toCentavos = (pesos: number) => Math.round(Number(pesos) * 100)
const fromCentavos = (centavos: number) => Math.round(Number(centavos)) / 100

/** One HTTP client per secret key (several projects can use PayMongo) */
const clients = new Map<string, AxiosInstance>()
const client = (credentials: GatewayCredentials) => {
    const secretKey = credentials.secret_key
    if (!secretKey) throw { status: 503, message: 'PayMongo is not configured for this project', error_code: 'E_GATEWAY_NOT_CONFIGURED' }
    let instance = clients.get(secretKey)
    if (!instance) {
        instance = axios.create({
            baseURL: 'https://api.paymongo.com/v1',
            timeout: 15000,
            headers: {
                Authorization: `Basic ${Buffer.from(secretKey + ':').toString('base64')}`,
                'Content-Type': 'application/json',
                accept: 'application/json',
            },
        })
        clients.set(secretKey, instance)
    }
    return instance
}

/** PayMongo errors become our { status, message, error_code } (never echoing the key) */
const gatewayError = (error: any) => {
    const upstream = error?.response
    if (!upstream) return { status: 503, message: 'PayMongo is unreachable. Please try again.', error_code: 'E_GATEWAY_UNAVAILABLE' }
    const detail = upstream.data?.errors?.[0]?.detail
    return {
        status: upstream.status >= 500 ? 502 : 422,
        message: detail ? `PayMongo: ${detail}` : 'PayMongo rejected the request',
        error_code: 'E_GATEWAY',
        details: { gateway_status: upstream.status },
    }
}

/** Sum of the session's paid payments, in pesos */
const paidAmountOf = (session: any) =>
    fromCentavos((session?.attributes?.payments ?? [])
        .filter((p: any) => p?.attributes?.status === 'paid')
        .reduce((total: number, p: any) => total + Number(p.attributes.amount || 0), 0))

const toSession = (session: any): CheckoutSession => {
    const amountPaid = paidAmountOf(session)
    return {
        id: session.id,
        checkoutUrl: session.attributes?.checkout_url,
        status: amountPaid > 0 ? 'paid' : session.attributes?.status === 'expired' ? 'expired' : 'open',
        amountPaid,
        method: session.attributes?.payment_method_used ?? null,
        livemode: !!session.attributes?.livemode,
    }
}

const safeEqualHex = (a: string, b: string) => {
    const bufA = Buffer.from(a, 'hex'), bufB = Buffer.from(b, 'hex')
    return bufA.length > 0 && bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

/**
 * `Paymongo-Signature: t=<unix>,te=<test sig>,li=<live sig>`; the signature is
 * HMAC-SHA256(`${t}.${rawBody}`) with the webhook's secret.
 */
export const verifyPaymongoSignature = (header: string | undefined, rawBody: Buffer | undefined, secret: string, livemode: boolean) => {
    if (!header || !rawBody) return false
    const parts = Object.fromEntries(header.split(',').map(part => {
        const index = part.indexOf('=')
        return [part.slice(0, index).trim(), part.slice(index + 1).trim()]
    }))
    const timestamp = Number(parts.t)
    const signature = livemode ? parts.li : parts.te
    if (!timestamp || !signature) return false
    if (Math.abs(Date.now() / 1000 - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false
    const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody.toString('utf8')}`).digest('hex')
    return safeEqualHex(expected, signature)
}

const PaymongoGateway: PaymentGateway = {
    name: 'paymongo',
    label: 'PayMongo',
    credentialFields: [
        { key: 'secret_key', label: 'Secret key (sk_test_... or sk_live_...)', required: true },
        { key: 'webhook_secret', label: 'Webhook secret (whsk_...)', required: true },
    ],
    minAmount: MIN_AMOUNT,
    currencies: ['PHP'],
    methods: METHODS,
    feeTaxRate: VAT_ON_FEE,

    modeOf: (credentials) => String(credentials.secret_key ?? '').startsWith('sk_live_') ? 'live' : 'test',

    validateCredentials: (credentials) => {
        if (!/^sk_(test|live)_\w+$/.test(credentials.secret_key ?? '')) throw new Error('secret_key must start with sk_test_ or sk_live_')
        if (!/^whsk_\w+$/.test(credentials.webhook_secret ?? '')) throw new Error('webhook_secret must start with whsk_')
    },

    createCheckout: async (credentials, input: CheckoutInput) => {
        if (input.amount < MIN_AMOUNT) {
            throw { status: 422, message: `Online payments must be at least ₱${MIN_AMOUNT}`, error_code: 'E_AMOUNT_TOO_LOW' }
        }
        const response = await client(credentials).post('/checkout_sessions', {
            data: {
                attributes: {
                    send_email_receipt: false,
                    show_description: true,
                    show_line_items: true,
                    line_items: [{ amount: toCentavos(input.amount), name: input.name, currency: input.currency, quantity: 1 }],
                    cancel_url: input.cancelUrl,
                    success_url: input.successUrl,
                    description: input.description,
                    payment_method_types: input.methods?.length ? input.methods : METHODS.map(m => m.id),
                    reference_number: input.reference,
                    metadata: { reference: input.reference, ...input.metadata },
                },
            },
        }).catch((error) => { throw gatewayError(error) })
        return toSession(response.data.data)
    },

    getCheckout: async (credentials, checkoutId) => {
        const response = await client(credentials).get(`/checkout_sessions/${encodeURIComponent(checkoutId)}`)
            .catch((error) => { throw gatewayError(error) })
        return toSession(response.data.data)
    },

    webhookCheckoutId: (body) => {
        const attributes = body?.data?.attributes
        if (!String(attributes?.type ?? '').startsWith('checkout_session.')) return null
        return typeof attributes?.data?.id === 'string' ? attributes.data.id : null
    },

    verifyWebhook: (credentials, req: Request) => {
        if (!credentials.webhook_secret) return false
        return verifyPaymongoSignature(req.header('paymongo-signature'), req.rawBody, credentials.webhook_secret, !!req.body?.data?.attributes?.livemode)
    },

    parseWebhook: (body): WebhookEvent => {
        const attributes = body?.data?.attributes
        if (attributes?.type !== 'checkout_session.payment.paid') return { kind: 'ignored', reason: `event ${attributes?.type ?? 'unknown'}` }
        const session = toSession(attributes.data)
        return { kind: 'paid', checkoutId: session.id, amountPaid: session.amountPaid, method: session.method }
    },
}

export default PaymongoGateway
