import { Router, Request, Response } from 'express'
import { randomUUID } from 'crypto'
import { body, param } from 'express-validator'
import { validate } from '@/middleware/validatorMiddleware'
import paginationMiddleware from '@/middleware/paginationMiddleware'
import PaginationQuery from '@/libs/mysql/queryBuilder/PaginationQuery'
import { ownerPrefixCondition, paged, str } from '@/libs/listQuery'
import { QueryFn } from '@/libs/mysql/db'
import { applyLedger, assertOwner, ensureWallet, getWalletById, getWalletByOwner } from '@/services/WalletService'
import { lastPayoutAccountOf, pendingWithdrawalOf, publicWithdrawal } from '@/services/WithdrawalService'
import WalletModel from '@/model/WalletModel'

const TRANSACTION_COLUMNS = ['id', 'transaction_type', 'amount', 'reference', 'balance_before', 'balance_after', 'wallet_id', 'note', 'source', 'created_at']

/** A wallet with its pending withdrawal and last payout account */
const walletView = async (query: QueryFn, wallet: WalletModel) => {
    const pending = await pendingWithdrawalOf(query, wallet.project_id, wallet.owner)
    const { project_id, ...rest } = wallet
    return {
        ...rest,
        balance: Number(wallet.balance),
        pending_withdrawal: pending ? publicWithdrawal(pending) : null,
        last_payout_account: await lastPayoutAccountOf(query, wallet.project_id, wallet.owner),
    }
}

/** Wallets of the calling project. Owners go in the path URL-encoded (worker%3A<uuid>). */
export default () => {
    const api = Router()

    /** GET /v1/wallets?status&owner_prefix=customer-,worker:&search → list (staff views) */
    api.get('/', paginationMiddleware, async (req: Request, res: Response) => {
        const pq = PaginationQuery(req.pagination, 'wallets', ['id', 'owner', 'balance', 'previous_balance', 'status', 'created_at', 'updated_at'], {
            where: { project_id: req.project!.id, status: str(req.query.status) },
            conditions: ownerPrefixCondition(req.query.owner_prefix),
            searchableColumns: ['owner'],
        })
        const { rows, pagination } = await paged(req.sql!.query, pq)
        res.responser(200, { data: rows, pagination })
    })

    /** GET /v1/wallets/id/:id → wallet with its 50 latest transactions */
    api.get('/id/:id', [param('id').isInt({ min: 1 }).toInt(), validate], async (req: Request, res: Response) => {
        const { query } = req.sql!
        const wallet = await getWalletById(query, req.project!.id, Number(req.params.id))
        if (!wallet) throw { status: 404, message: 'Wallet not found', error_code: 'E_NOT_FOUND' }
        const transactions = await query(`SELECT ${TRANSACTION_COLUMNS.join(', ')} FROM transactions WHERE wallet_id = ? ORDER BY id DESC LIMIT 50`, [wallet.id])
        res.responser(200, { data: { ...(await walletView(query, wallet)), transactions } })
    })

    /** POST /v1/wallets/id/:id/adjust { type: credit|debit, amount, note, reference? } → manual correction by staff */
    api.post('/id/:id/adjust', [
        param('id').isInt({ min: 1 }).toInt(),
        body('type').isIn(['credit', 'debit']),
        body('amount').isFloat({ gt: 0, max: 10000000 }).toFloat(),
        body('note').isString().trim().isLength({ min: 3, max: 255 }).withMessage('Explain the adjustment (3-255 characters)'),
        body('reference').optional().isString().trim().isLength({ min: 3, max: 255 }),
        validate,
    ], async (req: Request, res: Response) => {
        const result = await applyLedger(req.sql!.conn, {
            projectId: req.project!.id,
            walletId: Number(req.params.id),
            type: req.body.type,
            amount: req.body.amount,
            reference: req.body.reference || `ADJUST-${randomUUID()}`,
            note: req.body.note,
            source: 'adjustment',
        })
        res.responser(200, { message: 'Wallet adjusted', data: result })
    })

    /** PUT /v1/wallets/:owner → the owner's wallet, created if needed (idempotent) */
    api.put('/:owner', async (req: Request, res: Response) => {
        const { query } = req.sql!
        const wallet = await ensureWallet(query, req.project!.id, assertOwner(req.params.owner))
        res.responser(200, { data: await walletView(query, wallet) })
    })

    /** GET /v1/wallets/:owner → the owner's wallet; 404 when there is none */
    api.get('/:owner', async (req: Request, res: Response) => {
        const { query } = req.sql!
        const wallet = await getWalletByOwner(query, req.project!.id, assertOwner(req.params.owner))
        if (!wallet) throw { status: 404, message: 'Wallet not found', error_code: 'E_NO_WALLET' }
        res.responser(200, { data: await walletView(query, wallet) })
    })

    /** GET /v1/wallets/:owner/transactions?search → the owner's history, newest first (empty when there is no wallet) */
    api.get('/:owner/transactions', paginationMiddleware, async (req: Request, res: Response) => {
        const { query } = req.sql!
        const wallet = await getWalletByOwner(query, req.project!.id, assertOwner(req.params.owner))
        if (!wallet) return res.responser(200, { data: [], pagination: { totalPages: 0, totalItems: 0 } })
        const pq = PaginationQuery(req.pagination, 'transactions', TRANSACTION_COLUMNS, {
            where: { wallet_id: wallet.id },
            searchableColumns: ['reference', 'note'],
        })
        const { rows, pagination } = await paged(query, pq)
        res.responser(200, { data: rows, pagination })
    })

    return api
}
