import { PoolConnection } from 'mysql2'
import { poolConnection, query as runQuery, QueryFn } from '@/libs/mysql/db'
import InsertData from '@/libs/mysql/queryBuilder/InsertData'
import { publicBase } from '@/config'
import PaymentModel from '@/model/PaymentModel'
import ProjectModel from '@/model/ProjectModel'
import { CheckoutSession } from '@/gateways/PaymentGateway'
import { findGateway } from '@/gateways'
import { gatewayForCheckout, gatewayOfProject } from '@/services/ProjectService'
import { applyLedger, assertAmount, assertOwner } from '@/services/WalletService'
import { notifyProject } from '@/services/CallbackService'
import { grossUp, methodOf } from '@/services/FeeService'

const q = (conn: PoolConnection): QueryFn => (sql, values) => runQuery(sql, { conn, values })
const invalid = (message: string) => ({ status: 422, message, error_code: 'E_VALIDATION' })

export const assertReference = (reference: unknown) => {
    if (typeof reference !== 'string' || !/^[A-Za-z0-9_:.@-]{3,255}$/.test(reference.trim())) {
        throw invalid('reference must be 3-255 letters, numbers or _ : . @ -')
    }
    return reference.trim()
}

const assertPurpose = (purpose: unknown) => {
    const value = purpose === undefined || purpose === null || purpose === '' ? 'payment' : String(purpose)
    if (!/^[a-z][a-z0-9_-]{1,29}$/.test(value)) throw invalid('purpose must be 2-30 lower-case letters, numbers, _ or -')
    return value
}

/** metadata: a flat-ish JSON object of at most 4 KB, handed back in the callback */
const assertMetadata = (metadata: unknown) => {
    if (metadata === undefined || metadata === null) return null
    if (typeof metadata !== 'object' || Array.isArray(metadata)) throw invalid('metadata must be an object')
    if (JSON.stringify(metadata).length > 4096) throw invalid('metadata is too large (max 4 KB)')
    return metadata as Record<string, any>
}

export const getPaymentByReference = async (query: QueryFn, projectId: number, reference: string): Promise<PaymentModel | undefined> =>
    (await query('SELECT * FROM payments WHERE project_id = ? AND reference = ? ORDER BY id DESC LIMIT 1', [projectId, reference]))[0]

export const getPaymentById = async (query: QueryFn, projectId: number, id: number): Promise<PaymentModel | undefined> =>
    (await query('SELECT * FROM payments WHERE project_id = ? AND id = ? LIMIT 1', [projectId, id]))[0]

/**
 * Marks a payment as paid (once). Top-ups are credited to the owner's wallet, then the project
 * is told (in the background). Repeated calls are no-ops. Returns the updated payment.
 */
export const settlePayment = async (conn: PoolConnection, payment: PaymentModel, params: { amountPaid: number, method?: string | null }): Promise<PaymentModel> => {
    const query = q(conn)
    const amountPaid = Math.round(Number(params.amountPaid) * 100) / 100

    if (amountPaid + 0.001 < Number(payment.amount)) {
        await query(`UPDATE payments SET amount_paid = ?, status = 'partial' WHERE id = ? AND status IN ('pending', 'partial')`, [amountPaid, payment.id])
        return (await getPaymentById(query, payment.project_id, payment.id))!
    }

    const result = await query(
        `UPDATE payments SET amount_paid = ?, status = 'success', paid_at = NOW(), payment_method = COALESCE(?, payment_method)
         WHERE id = ? AND status IN ('pending', 'partial', 'expired')`,
        [amountPaid, params.method ?? null, payment.id]
    )
    const updated = (await getPaymentById(query, payment.project_id, payment.id))!
    if (!Number(result.affectedRows)) return updated // already settled

    if (updated.purpose === 'topup' && updated.owner) {
        // The top-up itself: what was paid minus the gateway fee the payer covered
        await applyLedger(conn, {
            projectId: updated.project_id,
            owner: updated.owner,
            type: 'credit',
            amount: Math.round((Number(updated.amount) - Number(updated.process_fee || 0)) * 100) / 100,
            reference: `TOPUP-${updated.reference}`,
            note: 'Wallet top-up',
            source: 'topup',
            createIfMissing: true,
        })
    }

    // Do not block the caller (e.g. the gateway's webhook) on the project's callback
    notifyProject(updated).catch(() => undefined)
    return updated
}

/**
 * For a pending online payment, asks the gateway whether it was paid (covers missed or
 * delayed webhooks). Never throws. → the payment (settled if it was paid) and the session.
 */
export const reconcilePayment = async (conn: PoolConnection, payment: PaymentModel): Promise<{ payment: PaymentModel, session: CheckoutSession | null }> => {
    if (!['pending', 'partial'].includes(payment.status) || !findGateway(payment.source)) return { payment, session: null }
    try {
        const configured = await gatewayOfProject(payment.project_id, payment.source)
        if (!configured) return { payment, session: null }
        const session = await configured.gateway.getCheckout(configured.credentials, payment.payment_reference)
        if (session.amountPaid > 0) return { payment: await settlePayment(conn, payment, { amountPaid: session.amountPaid, method: session.method }), session }
        if (session.status === 'expired' && payment.status === 'pending') {
            await q(conn)("UPDATE payments SET status = 'expired' WHERE id = ? AND status = 'pending'", [payment.id])
            return { payment: (await getPaymentById(q(conn), payment.project_id, payment.id))!, session }
        }
        return { payment, session }
    } catch (error: any) {
        console.warn(`Could not reconcile payment ${payment.reference}:`, error?.message ?? error)
        return { payment, session: null }
    }
}

export interface CheckoutParams {
    reference: string
    amount: number
    /** Line item name on the gateway's page */
    name: string
    description?: string
    owner?: string | null
    /** topup credits the owner's wallet when paid; anything else is only recorded */
    purpose?: string
    /** Where the gateway sends the payer afterwards (https); this service's own pages otherwise */
    success_url?: string
    cancel_url?: string
    /**
     * The payer covers the gateway's fee: they are charged amount + fee for payment_method, the
     * checkout offers only that method, and amount is what is left after the fee (top-ups credit it).
     */
    pass_fee?: boolean
    /** Required with pass_fee: one of the gateway's methods (GET /v1/payments/fees) */
    payment_method?: string
    metadata?: Record<string, any> | null
    /** Gateway to use (default: the project's default) */
    gateway?: string
    /** An unpaid reference gets a fresh checkout (or its still-open one back); otherwise 409 */
    allow_retry?: boolean
}

/** https pages only (gateways refuse others): this service's generic pages when none is given */
const returnPage = (given: string | undefined, kind: 'success' | 'failed', reference: string) => {
    if (given?.startsWith('https://')) return given.slice(0, 1000)
    const own = `${publicBase()}/public/payment/${kind}.html?reference=${encodeURIComponent(reference)}`
    if (!own.startsWith('https://')) {
        throw { status: 422, message: 'Payment gateways need https return pages: send https success_url and cancel_url, or set APP_URL (https) on md-wallet-api', error_code: 'E_RETURN_URL' }
    }
    return own
}

/**
 * Starts an online payment. → { payment, checkout_url }. payment.amount is what the payer is
 * charged; with pass_fee, payment.process_fee is the fee in it and amount − process_fee is the
 * amount asked for. Throws 409 E_ALREADY_PAID, or 409 E_DUPLICATE_REFERENCE without allow_retry.
 */
export const createCheckout = async (conn: PoolConnection, project: ProjectModel, params: CheckoutParams) => {
    const query = q(conn)
    const reference = assertReference(params.reference)
    const amount = assertAmount(params.amount)
    const name = String(params.name ?? '').trim().slice(0, 255)
    if (!name) throw invalid('name is required')
    const description = (params.description ? String(params.description) : name).slice(0, 255)
    const purpose = assertPurpose(params.purpose)
    const owner = params.owner ? assertOwner(params.owner) : null
    const metadata = assertMetadata(params.metadata)

    const configured = await gatewayForCheckout(project.id, params.gateway)
    const passFee = params.pass_fee === true
    const method = passFee ? methodOf(configured.gateway, params.payment_method) : null
    const charge = method ? grossUp(amount, method.fee, configured.gateway.feeTaxRate) : { total: amount, fee: 0 }
    const checkoutMethod = method?.id ?? null

    const existing = await getPaymentByReference(query, project.id, reference)
    if (existing) {
        if (existing.status === 'success') throw { status: 409, message: 'This payment was already completed.', error_code: 'E_ALREADY_PAID' }
        if (!params.allow_retry) throw { status: 409, message: 'This reference is already used.', error_code: 'E_DUPLICATE_REFERENCE' }
        // Hand back the open checkout if the gateway still accepts it and it is for the same charge
        const sameCharge = Number(existing.amount) === charge.total && (existing.checkout_method ?? null) === checkoutMethod
        if (findGateway(existing.source) && existing.source === configured.gateway.name) {
            const configured = await gatewayOfProject(project.id, existing.source)
            const session = configured ? await configured.gateway.getCheckout(configured.credentials, existing.payment_reference).catch(() => null) : null
            if (session?.status === 'paid') {
                const settled = await settlePayment(conn, existing, { amountPaid: session.amountPaid, method: session.method })
                if (settled.status === 'success') throw { status: 409, message: 'This payment was already completed.', error_code: 'E_ALREADY_PAID' }
            }
            if (session?.status === 'open' && sameCharge) return { payment: existing, checkout_url: session.checkoutUrl }
        }
    }

    const successUrl = returnPage(params.success_url, 'success', reference)
    const cancelUrl = returnPage(params.cancel_url, 'failed', reference)
    const session = await configured.gateway.createCheckout(configured.credentials, {
        reference, amount: charge.total, currency: project.currency, name, description, successUrl, cancelUrl,
        metadata: { project: project.slug, purpose, ...(owner ? { owner } : {}) },
        methods: checkoutMethod ? [checkoutMethod] : undefined,
    })

    // amount: charged; process_fee: the fee the payer covers; gross_amount: what is left (the amount asked for)
    const fields = {
        amount: charge.total, process_fee: charge.fee, gross_amount: amount, checkout_method: checkoutMethod, currency: project.currency,
        payment_reference: session.id, checkout_url: session.checkoutUrl, source: configured.gateway.name,
        success_url: successUrl, cancel_url: cancelUrl,
    }
    let id: number
    if (existing) {
        await query(
            `UPDATE payments SET amount = ?, process_fee = ?, gross_amount = ?, checkout_method = ?, currency = ?, payment_reference = ?, checkout_url = ?, source = ?,
                success_url = ?, cancel_url = ?, metadata = COALESCE(?, metadata), status = 'pending' WHERE id = ?`,
            [fields.amount, fields.process_fee, fields.gross_amount, fields.checkout_method, fields.currency, fields.payment_reference, fields.checkout_url, fields.source,
                fields.success_url, fields.cancel_url, metadata ? JSON.stringify(metadata) : null, existing.id]
        )
        id = existing.id
    } else {
        id = (await query(InsertData('payments', {
            project_id: project.id, reference, owner, purpose, description, ...fields,
            metadata: metadata ? JSON.stringify(metadata) : null,
        }))).insertId
    }
    return { payment: (await getPaymentById(query, project.id, id))!, checkout_url: session.checkoutUrl }
}

/**
 * Pays from the owner's wallet balance and records a successful payment (source wallet).
 * Idempotent per reference. Throws 400 E_INSUFFICIENT_BALANCE, or 404 when there is no wallet.
 * The project is not called back: it gets the result in the response.
 */
export const payFromWallet = async (conn: PoolConnection, project: ProjectModel, params: { reference: string, amount: number, owner: string, description?: string, purpose?: string, metadata?: Record<string, any> | null }) => {
    const query = q(conn)
    const reference = assertReference(params.reference)
    const amount = assertAmount(params.amount)
    const owner = assertOwner(params.owner)
    const purpose = assertPurpose(params.purpose)
    const metadata = assertMetadata(params.metadata)
    const description = params.description ? String(params.description).slice(0, 255) : null

    const existing = await getPaymentByReference(query, project.id, reference)
    if (existing?.status === 'success') return existing

    const ledger = await applyLedger(conn, {
        projectId: project.id, owner, type: 'debit', amount,
        reference: `PAY-${reference}`, note: description || `Payment ${reference}`, source: 'payment',
    })

    let id: number
    if (existing) {
        await query(
            `UPDATE payments SET status = 'success', amount = ?, amount_paid = ?, process_fee = 0, gross_amount = ?, payment_method = 'wallet', source = 'wallet',
                payment_reference = ?, paid_at = NOW() WHERE id = ?`,
            [amount, amount, amount, `WALLET-${ledger.transaction.id}`, existing.id]
        )
        id = existing.id
    } else {
        id = (await query(InsertData('payments', {
            project_id: project.id, reference, owner, purpose, description,
            amount, amount_paid: amount, process_fee: 0, gross_amount: amount, currency: project.currency,
            payment_reference: `WALLET-${ledger.transaction.id}`, status: 'success', payment_method: 'wallet', source: 'wallet',
            metadata: metadata ? JSON.stringify(metadata) : null, paid_at: new Date(),
        }))).insertId
    }
    return (await getPaymentById(query, project.id, id))!
}

/** Runs `fn` on one pooled connection (background work outside a request) */
export const withConnection = async <T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> => {
    const [conn] = await poolConnection()
    try {
        return await fn(conn)
    } finally {
        conn.release()
    }
}
