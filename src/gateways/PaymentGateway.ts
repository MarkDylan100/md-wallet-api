/**
 * What every payment gateway implements. PayMongo is the only one today (gateways/paymongo);
 * to add another (e.g. Xendit, Maya, Stripe):
 *
 *   1. src/gateways/<name>/<Name>Gateway.ts implementing PaymentGateway
 *   2. register it in src/gateways/index.ts
 *   3. npm run project -- gateway <project> <name>   (stores the project's keys, encrypted)
 *   4. point the gateway's webhook at POST /webhooks/<name>
 *
 * Amounts here are in major units (pesos); converting to the gateway's units (e.g. centavos)
 * is the gateway's job.
 */
import { Request } from 'express'

/** A project's stored keys for one gateway (decrypted JSON) */
export type GatewayCredentials = Record<string, string>

export interface CredentialField {
    key: string
    label: string
    required: boolean
}

/**
 * What the gateway charges the merchant for one payment by a method, before tax:
 * percent of the amount paid plus a fixed amount, e.g. { percent: 3.125, fixed: 13.39 }, and at
 * least `min` when the gateway has a minimum fee ("1% or ₱20, whichever is higher").
 */
export interface FeeRate {
    percent: number
    fixed: number
    min?: number
}

export interface PaymentMethodInfo {
    /** The gateway's id for the method, e.g. gcash */
    id: string
    /** Shown to payers, e.g. GCash */
    label: string
    /** The gateway's standard fee for this method */
    fee: FeeRate
}

export interface CheckoutInput {
    /** Our payment reference (unique per project), shown on the gateway's receipt when supported */
    reference: string
    amount: number
    currency: string
    /** Line item name */
    name: string
    description: string
    successUrl: string
    cancelUrl: string
    metadata: Record<string, string>
    /** Methods the checkout page offers (ids from `methods`); all of them when not given */
    methods?: string[]
}

export interface CheckoutSession {
    /** The gateway's id for the checkout; stored as payments.payment_reference */
    id: string
    checkoutUrl: string
    /** open: can still be paid; paid; expired / cancelled: cannot be paid any more */
    status: 'open' | 'paid' | 'expired' | 'cancelled'
    /** Sum actually paid so far, in major units */
    amountPaid: number
    /** e.g. gcash, card */
    method: string | null
    livemode: boolean
}

export type WebhookEvent =
    | { kind: 'paid', checkoutId: string, amountPaid: number, method: string | null }
    | { kind: 'ignored', reason: string }

export interface PaymentGateway {
    /** Name used in URLs, the database (payments.source) and the API, e.g. paymongo */
    name: string
    /** Shown to staff */
    label: string
    /** Keys a project must store for this gateway */
    credentialFields: CredentialField[]
    /** Smallest checkout amount the gateway accepts */
    minAmount: number
    /** Currencies the gateway accepts */
    currencies: string[]
    /** Methods the checkout can offer, with the gateway's fee for each */
    methods: PaymentMethodInfo[]
    /** Tax charged on the gateway's fee, e.g. 0.12 for 12% VAT (0 when none) */
    feeTaxRate: number

    /** test (sandbox) or live, worked out from the keys */
    modeOf(credentials: GatewayCredentials): 'test' | 'live'
    /** Throws a readable error when the keys are malformed (called before they are saved) */
    validateCredentials(credentials: GatewayCredentials): void

    createCheckout(credentials: GatewayCredentials, input: CheckoutInput): Promise<CheckoutSession>
    getCheckout(credentials: GatewayCredentials, checkoutId: string): Promise<CheckoutSession>

    /**
     * The checkout id a webhook is about, read before its signature is checked: it tells us
     * which payment (and so which project's webhook secret) the event belongs to. null when
     * the event is not about a checkout.
     */
    webhookCheckoutId(body: any): string | null
    /** Whether the webhook really comes from the gateway (signature with the project's secret) */
    verifyWebhook(credentials: GatewayCredentials, req: Request): boolean
    /** What happened, once verified */
    parseWebhook(body: any): WebhookEvent
}
