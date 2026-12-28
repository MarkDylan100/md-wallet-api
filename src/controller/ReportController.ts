import { Router, Request, Response } from 'express'
import { query as queryParam } from 'express-validator'
import { validate } from '@/middleware/validatorMiddleware'
import { publicProject } from '@/services/ProjectService'

const numbers = (row: Record<string, any>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v) || 0]))

/** GET /v1/reports/stats?days=30 → payment totals, daily amounts, methods and balances per owner kind */
export default () => {
    const api = Router()

    api.get('/stats', [queryParam('days').optional().isInt({ min: 7, max: 366 }).toInt(), validate], async (req: Request, res: Response) => {
        const { query } = req.sql!
        const projectId = req.project!.id
        const days = Number(req.query.days) || 30
        const [totals] = await query(`
            SELECT
                COALESCE(SUM(CASE WHEN status = 'success' THEN amount_paid END), 0) AS collected,
                COALESCE(SUM(CASE WHEN status = 'success' AND source <> 'wallet' THEN amount_paid END), 0) AS collected_online,
                COALESCE(SUM(CASE WHEN status = 'success' AND purpose = 'topup' THEN amount_paid END), 0) AS topups,
                COALESCE(SUM(CASE WHEN status = 'success' AND created_at >= DATE_FORMAT(NOW(), '%Y-%m-01') THEN amount_paid END), 0) AS collected_this_month,
                SUM(status = 'success') AS successful,
                SUM(status IN ('pending', 'partial')) AS pending,
                SUM(status IN ('failed', 'cancelled', 'expired')) AS failed,
                SUM(callback_status = 'failed') AS failed_callbacks
            FROM payments WHERE project_id = ?
        `, [projectId])
        const daily = await query(`
            SELECT DATE_FORMAT(paid_at, '%Y-%m-%d') AS date, COUNT(*) AS payments, COALESCE(SUM(amount_paid), 0) AS amount
            FROM payments WHERE project_id = ? AND status = 'success' AND paid_at >= CURDATE() - INTERVAL ? DAY
            GROUP BY date ORDER BY date
        `, [projectId, days - 1])
        const methods = await query(`
            SELECT COALESCE(payment_method, source, 'unknown') AS method, COUNT(*) AS count, COALESCE(SUM(amount_paid), 0) AS amount
            FROM payments WHERE project_id = ? AND status = 'success' AND paid_at >= CURDATE() - INTERVAL ? DAY
            GROUP BY method ORDER BY amount DESC
        `, [projectId, days - 1])
        // Owner kind = the owner up to and including its first '-' or ':' (customer-, worker:, escrow:, ...)
        const kinds = await query(`
            SELECT kind, COUNT(*) AS wallets, COALESCE(SUM(balance), 0) AS balance FROM (
                SELECT balance, CASE WHEN owner REGEXP '^[^:-]+[:-]' THEN REGEXP_SUBSTR(owner, '^[^:-]+[:-]') ELSE owner END AS kind
                FROM wallets WHERE project_id = ?
            ) w GROUP BY kind ORDER BY balance DESC
        `, [projectId])
        const project = await publicProject(req.project!)
        res.responser(200, {
            data: {
                test_mode: project.gateways.every(g => g.test_mode),
                totals: numbers(totals),
                balances_by_owner_kind: kinds.map((k: any) => ({ kind: k.kind, wallets: Number(k.wallets), balance: Number(k.balance) })),
                daily: daily.map((d: any) => ({ date: d.date, payments: Number(d.payments), amount: Number(d.amount) })),
                methods: methods.map((m: any) => ({ method: m.method, count: Number(m.count), amount: Number(m.amount) })),
            },
        })
    })

    return api
}
