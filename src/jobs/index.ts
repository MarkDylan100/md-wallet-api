import { query as runQuery } from '@/libs/mysql/db'
import PaymentModel from '@/model/PaymentModel'
import { gatewayNames } from '@/gateways'
import { notifyProject } from '@/services/CallbackService'
import { reconcilePayment, withConnection } from '@/services/PaymentService'

/**
 * Background jobs (JOBS_ENABLED=false turns them off):
 * - reconcile: online payments still pending after 2 minutes are checked with the gateway
 *   (a missed webhook), for up to a day
 * - callbacks: successful payments whose callback failed are sent again, with growing gaps,
 *   up to 20 attempts
 */
const BATCH = 50
const q = (sql: string, values?: any[]) => runQuery(sql, { values })

export const reconcilePending = async () => {
    const payments: PaymentModel[] = await q(
        `SELECT * FROM payments WHERE status IN ('pending', 'partial') AND source IN (?)
         AND updated_at < NOW() - INTERVAL 2 MINUTE AND created_at > NOW() - INTERVAL 1 DAY ORDER BY id LIMIT ?`,
        [gatewayNames(), BATCH]
    )
    for (const payment of payments) {
        await withConnection(conn => reconcilePayment(conn, payment)).catch((error) => console.warn(`reconcile ${payment.reference}:`, error?.message ?? error))
    }
}

export const retryCallbacks = async () => {
    // Waits 2^attempts minutes (capped at 6 hours) between tries
    const payments: PaymentModel[] = await q(
        `SELECT * FROM payments WHERE status = 'success' AND callback_status = 'failed' AND callback_attempts < 20
         AND updated_at < NOW() - INTERVAL LEAST(POW(2, LEAST(callback_attempts, 9)), 360) MINUTE ORDER BY id LIMIT ?`,
        [BATCH]
    )
    for (const payment of payments) await notifyProject(payment, [0])
}

const every = (name: string, envKey: string, defaultSeconds: number, fn: () => Promise<void>) => {
    const seconds = Number(process.env[envKey]) || defaultSeconds
    let running = false
    setInterval(async () => {
        if (running) return
        running = true
        try {
            await fn()
        } catch (error: any) {
            console.error(`Job ${name} failed:`, error?.message ?? error)
        } finally {
            running = false
        }
    }, seconds * 1000).unref()
}

export const startJobs = () => {
    if (process.env.JOBS_ENABLED === 'false') return console.log('Background jobs are off (JOBS_ENABLED=false)')
    every('reconcile', 'RECONCILE_INTERVAL_SECONDS', 120, reconcilePending)
    every('callbacks', 'CALLBACK_RETRY_INTERVAL_SECONDS', 60, retryCallbacks)
}
