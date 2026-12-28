import { Router, Request, Response } from 'express'
import { body, param, query as queryParam } from 'express-validator'
import { validate } from '@/middleware/validatorMiddleware'
import paginationMiddleware from '@/middleware/paginationMiddleware'
import PaginationQuery from '@/libs/mysql/queryBuilder/PaginationQuery'
import { paged, str } from '@/libs/listQuery'
import WithdrawalModel from '@/model/WithdrawalModel'
import { closeWithdrawal, publicWithdrawal, requestWithdrawal } from '@/services/WithdrawalService'

const STATUSES = ['pending', 'approved', 'rejected', 'cancelled']
const reviewer = body('reviewed_by').optional({ nullable: true }).isString().isLength({ max: 100 })

/** Withdrawals of the calling project. The project checks limits and account formats. */
export default () => {
    const api = Router()

    /** POST /v1/withdrawals { owner, amount, method, account_name, account_number, bank_name? } → the amount is held */
    api.post('/', [
        body('owner').isString(),
        body('amount').isFloat({ gt: 0 }).toFloat(),
        body('method').isString(),
        body('account_name').isString(),
        body('account_number').isString(),
        body('bank_name').optional({ nullable: true }).isString(),
        validate,
    ], async (req: Request, res: Response) => {
        const { conn, query } = req.sql!
        const withdrawal = await requestWithdrawal(conn, query, req.project!.id, req.body)
        res.responser(201, { data: publicWithdrawal(withdrawal) })
    })

    /** GET /v1/withdrawals/stats → count and amount per status */
    api.get('/stats', async (req: Request, res: Response) => {
        const rows = await req.sql!.query('SELECT status, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount FROM withdrawals WHERE project_id = ? GROUP BY status', [req.project!.id])
        const data = Object.fromEntries(STATUSES.map(s => [s, { count: 0, amount: 0 }]))
        rows.forEach((r: any) => { data[r.status] = { count: Number(r.count), amount: Number(r.amount) } })
        res.responser(200, { data })
    })

    /** GET /v1/withdrawals?owner&status&search → newest first */
    api.get('/', [
        queryParam('status').optional({ checkFalsy: true }).isIn(STATUSES).withMessage(`status must be one of: ${STATUSES.join(', ')}`),
        validate,
    ], paginationMiddleware, async (req: Request, res: Response) => {
        if (!req.query.order_by) req.pagination.order_by = 'id|DESC'
        const pq = PaginationQuery(req.pagination, 'withdrawals', ['*'], {
            where: { project_id: req.project!.id, owner: str(req.query.owner), status: str(req.query.status) },
            searchableColumns: ['reference', 'owner', 'account_name', 'account_number', 'payout_reference'],
            sortableColumns: ['id', 'created_at', 'amount', 'status'],
            filterableColumns: ['status', 'method', 'owner'],
        })
        const { rows, pagination } = await paged(req.sql!.query, pq)
        res.responser(200, { data: (rows as WithdrawalModel[]).map(publicWithdrawal), pagination })
    })

    /** POST /v1/withdrawals/:id/approve { payout_reference, reviewed_by? } → send the money first, then record the transfer */
    api.post('/:id/approve', [
        param('id').isInt({ min: 1 }).toInt(),
        body('payout_reference').isString().trim().isLength({ min: 3, max: 120 }).withMessage('Enter the transfer reference (3-120 characters)'),
        reviewer,
        validate,
    ], async (req: Request, res: Response) => {
        const withdrawal = await closeWithdrawal(req.sql!.conn, req.project!.id, Number(req.params.id), 'approved', {
            reviewedBy: req.body.reviewed_by ?? null,
            payoutReference: String(req.body.payout_reference).trim(),
        })
        res.responser(200, { message: 'Withdrawal approved', data: publicWithdrawal(withdrawal) })
    })

    /** POST /v1/withdrawals/:id/reject { reason, reviewed_by? } → the held amount is refunded */
    api.post('/:id/reject', [
        param('id').isInt({ min: 1 }).toInt(),
        body('reason').isString().trim().isLength({ min: 5, max: 500 }).withMessage('Give a reason of 5 to 500 characters'),
        reviewer,
        validate,
    ], async (req: Request, res: Response) => {
        const withdrawal = await closeWithdrawal(req.sql!.conn, req.project!.id, Number(req.params.id), 'rejected', {
            reviewedBy: req.body.reviewed_by ?? null,
            reason: String(req.body.reason).trim(),
        })
        res.responser(200, { message: 'Withdrawal rejected and refunded', data: publicWithdrawal(withdrawal) })
    })

    /** POST /v1/withdrawals/:id/cancel { owner? } → by the owner, only while pending; the held amount is refunded */
    api.post('/:id/cancel', [param('id').isInt({ min: 1 }).toInt(), body('owner').optional().isString(), validate], async (req: Request, res: Response) => {
        const withdrawal = await closeWithdrawal(req.sql!.conn, req.project!.id, Number(req.params.id), 'cancelled', { owner: req.body.owner })
        res.responser(200, { message: 'Withdrawal cancelled', data: publicWithdrawal(withdrawal) })
    })

    return api
}
