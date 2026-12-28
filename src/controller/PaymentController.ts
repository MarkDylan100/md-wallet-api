import { Router, Request, Response } from 'express'
import { body, param } from 'express-validator'
import { validate } from '@/middleware/validatorMiddleware'
import paginationMiddleware from '@/middleware/paginationMiddleware'
import PaginationQuery from '@/libs/mysql/queryBuilder/PaginationQuery'
import { dateRange, paged, str } from '@/libs/listQuery'
import PaymentModel from '@/model/PaymentModel'
import { createCheckout, getPaymentById, getPaymentByReference, payFromWallet, reconcilePayment } from '@/services/PaymentService'

const LIST_COLUMNS = [
    'id', 'reference', 'owner', 'purpose', 'description', 'payment_reference', 'amount', 'process_fee', 'amount_paid', 'currency',
    'status', 'payment_method', 'source', 'callback_status', 'paid_at', 'created_at',
]

const publicPayment = ({ project_id, ...payment }: PaymentModel) => payment

/** Online checkouts, wallet payments and payment lookups of the calling project */
export default () => {
    const api = Router()

    /**
     * POST /v1/payments/checkout
     * { reference, amount, name, description?, owner?, purpose?, success_url?, cancel_url?, metadata?, gateway?, process_fee?, allow_retry? }
     * → { payment, checkout_url }. purpose topup credits the owner's wallet when paid.
     */
    api.post('/checkout', [
        body('reference').isString(),
        body('amount').isFloat({ gt: 0 }).toFloat(),
        body('name').isString().trim().notEmpty(),
        body('description').optional({ nullable: true }).isString(),
        body('owner').optional({ nullable: true }).isString(),
        body('purpose').optional().isString(),
        body('success_url').optional({ nullable: true }).isURL({ require_protocol: true, require_tld: false }),
        body('cancel_url').optional({ nullable: true }).isURL({ require_protocol: true, require_tld: false }),
        body('metadata').optional({ nullable: true }).isObject(),
        body('gateway').optional().isString(),
        body('process_fee').optional().isFloat({ min: 0 }).toFloat(),
        body('allow_retry').optional().isBoolean().toBoolean(),
        validate,
    ], async (req: Request, res: Response) => {
        const result = await createCheckout(req.sql!.conn, req.project!, req.body)
        res.responser(201, { data: { payment: publicPayment(result.payment), checkout_url: result.checkout_url } })
    })

    /** POST /v1/payments/wallet { reference, amount, owner, description?, purpose?, metadata? } → { payment } paid from the owner's balance */
    api.post('/wallet', [
        body('reference').isString(),
        body('amount').isFloat({ gt: 0 }).toFloat(),
        body('owner').isString(),
        body('description').optional({ nullable: true }).isString(),
        body('purpose').optional().isString(),
        body('metadata').optional({ nullable: true }).isObject(),
        validate,
    ], async (req: Request, res: Response) => {
        const payment = await payFromWallet(req.sql!.conn, req.project!, req.body)
        res.responser(200, { data: { payment: publicPayment(payment) } })
    })

    /** GET /v1/payments?status&purpose&source&owner&search&from&to */
    api.get('/', paginationMiddleware, async (req: Request, res: Response) => {
        const pq = PaginationQuery(req.pagination, 'payments', LIST_COLUMNS, {
            where: {
                project_id: req.project!.id,
                status: str(req.query.status), purpose: str(req.query.purpose), source: str(req.query.source), owner: str(req.query.owner),
            },
            conditions: dateRange(req),
            searchableColumns: ['reference', 'owner', 'payment_reference', 'description'],
        })
        const { rows, pagination } = await paged(req.sql!.query, pq)
        res.responser(200, { data: rows, pagination })
    })

    /** GET /v1/payments/id/:id → payment (refreshed from the gateway when pending), its wallet movements and the gateway session */
    api.get('/id/:id', [param('id').isInt({ min: 1 }).toInt(), validate], async (req: Request, res: Response) => {
        const { query, conn } = req.sql!
        const payment = await getPaymentById(query, req.project!.id, Number(req.params.id))
        if (!payment) throw { status: 404, message: 'Payment not found', error_code: 'E_NOT_FOUND' }
        const { payment: fresh, session } = await reconcilePayment(conn, payment)
        const transactions = await query(
            'SELECT t.id, t.transaction_type, t.amount, t.reference, t.balance_before, t.balance_after, t.wallet_id, t.note, t.source, t.created_at, w.owner FROM transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.project_id = ? AND t.reference IN (?) ORDER BY t.id',
            [req.project!.id, [`PAY-${payment.reference}`, `TOPUP-${payment.reference}`, `REFUND-${payment.reference}`]]
        )
        res.responser(200, {
            data: {
                ...publicPayment(fresh),
                transactions,
                gateway_session: session ? { id: session.id, status: session.status, livemode: session.livemode } : null,
            },
        })
    })

    /** GET /v1/payments/:reference → the latest payment for the reference, refreshed from the gateway when pending */
    api.get('/:reference', async (req: Request, res: Response) => {
        const { query, conn } = req.sql!
        const payment = await getPaymentByReference(query, req.project!.id, String(req.params.reference))
        if (!payment) throw { status: 404, message: 'Payment not found', error_code: 'E_NOT_FOUND' }
        const { payment: fresh } = await reconcilePayment(conn, payment)
        res.responser(200, { data: { payment: publicPayment(fresh), checkout_url: fresh.status === 'pending' ? fresh.checkout_url : null } })
    })

    return api
}
