import { Router, Request, Response } from 'express'
import { body } from 'express-validator'
import { validate } from '@/middleware/validatorMiddleware'
import paginationMiddleware from '@/middleware/paginationMiddleware'
import PaginationQuery from '@/libs/mysql/queryBuilder/PaginationQuery'
import { dateRange, paged, str } from '@/libs/listQuery'
import { applyLedger, TransactionType } from '@/services/WalletService'

const entryRules = [
    body('owner').isString().trim().notEmpty(),
    body('amount').isFloat({ gt: 0, max: 10000000 }).toFloat(),
    body('reference').isString().trim().isLength({ min: 3, max: 255 }).withMessage('reference (3-255 characters) is required: it makes the entry idempotent'),
    body('note').optional({ nullable: true }).isString().isLength({ max: 255 }),
    body('source').optional({ nullable: true }).isString().isLength({ max: 30 }),
    body('create_if_missing').optional().isBoolean().toBoolean(),
    validate,
]

/** Credits and debits. A repeated reference returns the first result with duplicate: true. */
export const LedgerController = () => {
    const api = Router()

    const entry = (type: TransactionType) => async (req: Request, res: Response) => {
        const result = await applyLedger(req.sql!.conn, {
            projectId: req.project!.id,
            owner: req.body.owner,
            type,
            amount: req.body.amount,
            reference: req.body.reference,
            note: req.body.note ?? undefined,
            source: req.body.source ?? undefined,
            // Credits create the wallet by default; debits never do
            createIfMissing: type === 'credit' ? req.body.create_if_missing !== false : false,
        })
        const { project_id: _w, ...wallet } = result.wallet
        const { project_id: _t, ...transaction } = result.transaction
        res.responser(result.duplicate ? 200 : 201, { data: { wallet, transaction, duplicate: result.duplicate } })
    }

    /** POST /v1/ledger/credit { owner, amount, reference, note?, source?, create_if_missing? } */
    api.post('/credit', entryRules, entry('credit'))
    /** POST /v1/ledger/debit { owner, amount, reference, note?, source? } → 400 E_INSUFFICIENT_BALANCE, 404 E_NO_WALLET */
    api.post('/debit', entryRules, entry('debit'))

    return api
}

/** GET /v1/transactions?wallet_id&type&source&reference=a,b&search&from&to → every transaction of the project */
export const TransactionController = () => {
    const api = Router()

    api.get('/', paginationMiddleware, async (req: Request, res: Response) => {
        const references = (str(req.query.reference) ?? '').split(',').map(r => r.trim()).filter(Boolean).slice(0, 50)
        const pq = PaginationQuery(req.pagination, 'transactions', [
            'id', 'transaction_type', 'amount', 'reference', 'balance_before', 'balance_after', 'wallet_id', 'note', 'source', 'created_at',
        ], {
            where: {
                project_id: req.project!.id,
                wallet_id: Number(req.query.wallet_id) > 0 ? Number(req.query.wallet_id) : undefined,
                transaction_type: str(req.query.type),
                source: str(req.query.source),
                reference: references.length ? references : undefined,
            },
            conditions: dateRange(req),
            searchableColumns: ['reference', 'note'],
        })
        const { rows, pagination } = await paged(req.sql!.query, pq)
        res.responser(200, { data: rows, pagination })
    })

    return api
}
