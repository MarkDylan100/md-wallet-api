import { randomBytes } from 'crypto'
import { PoolConnection } from 'mysql2'
import { poolConnection, QueryFn, withTransaction } from '@/libs/mysql/db'
import InsertData from '@/libs/mysql/queryBuilder/InsertData'
import WithdrawalModel, { WithdrawalStatus } from '@/model/WithdrawalModel'
import { applyLedger, assertAmount, assertOwner, getWalletByOwner } from '@/services/WalletService'

/**
 * Withdrawals (cash-outs the project's staff pay by hand, e.g. GCash or bank transfer).
 *
 * - request: the amount is held at once (debit WD-HOLD-<reference>) so it cannot be spent
 *   meanwhile. One pending request per owner (UNIQUE project_id + pending_owner).
 * - approve: the staff already sent the money; their transfer reference is recorded.
 * - reject / cancel: the hold is refunded (credit WD-REFUND-<reference>).
 *
 * The withdrawal row is locked (SELECT ... FOR UPDATE) for every status change, so a
 * simultaneous approve and reject cannot both happen. Ledger entries are idempotent by
 * reference, so retrying a failed refund never pays twice. Limits (minimum, maximum, which
 * methods and account formats are allowed) are the project's to check.
 */

export const holdReference = (w: Pick<WithdrawalModel, 'reference'>) => `WD-HOLD-${w.reference}`
export const refundReference = (w: Pick<WithdrawalModel, 'reference'>) => `WD-REFUND-${w.reference}`

export const publicWithdrawal = ({ pending_owner, project_id, ...w }: WithdrawalModel) => ({ ...w, amount: Number(w.amount) })

export const getWithdrawal = async (query: QueryFn, projectId: number, id: number) =>
    (await query('SELECT * FROM withdrawals WHERE project_id = ? AND id = ? LIMIT 1', [projectId, id]))[0] as WithdrawalModel | undefined

export const pendingWithdrawalOf = async (query: QueryFn, projectId: number, owner: string) =>
    (await query("SELECT * FROM withdrawals WHERE project_id = ? AND owner = ? AND status = 'pending' LIMIT 1", [projectId, owner]))[0] as WithdrawalModel | undefined

/** Payout account of the owner's last request, to pre-fill the next one */
export const lastPayoutAccountOf = async (query: QueryFn, projectId: number, owner: string) =>
    (await query('SELECT method, account_name, account_number, bank_name FROM withdrawals WHERE project_id = ? AND owner = ? ORDER BY id DESC LIMIT 1', [projectId, owner]))[0] ?? null

export interface WithdrawalRequest {
    owner: string
    amount: number
    method: string
    account_name: string
    account_number: string
    bank_name?: string | null
}

const invalid = (message: string) => ({ status: 422, message, error_code: 'E_VALIDATION' })
const text = (value: unknown, field: string, min: number, max: number) => {
    const s = typeof value === 'string' ? value.trim() : ''
    if (s.length < min || s.length > max) throw invalid(`${field} must be ${min}-${max} characters`)
    return s
}

/** Creates the request and holds the amount. Throws 409 if one is already pending, 400 if the balance is too low. */
export const requestWithdrawal = async (conn: PoolConnection, query: QueryFn, projectId: number, input: WithdrawalRequest) => {
    const owner = assertOwner(input.owner)
    const amount = assertAmount(input.amount)
    const method = text(input.method, 'method', 2, 30).toLowerCase()
    const accountName = text(input.account_name, 'account_name', 2, 120)
    const accountNumber = text(input.account_number, 'account_number', 4, 40)
    const bankName = input.bank_name ? text(input.bank_name, 'bank_name', 2, 120) : null

    const wallet = await getWalletByOwner(query, projectId, owner)
    if (!wallet) throw { status: 404, message: 'Wallet not found', error_code: 'E_NO_WALLET' }
    if (Number(wallet.balance) < amount) {
        throw { status: 400, message: 'Your balance is too low for this withdrawal.', error_code: 'E_INSUFFICIENT_BALANCE' }
    }

    const reference = `WD-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`
    let id: number
    try {
        id = (await query(InsertData('withdrawals', {
            project_id: projectId, reference, wallet_id: wallet.id, owner, pending_owner: owner, amount,
            method, account_name: accountName, account_number: accountNumber, bank_name: bankName, status: 'pending',
        }))).insertId
    } catch (error: any) {
        if (error?.code === 'ER_DUP_ENTRY') {
            throw { status: 409, message: 'You already have a pending withdrawal. Cancel it or wait for it to be processed.', error_code: 'E_WITHDRAWAL_PENDING' }
        }
        throw error
    }

    try {
        await applyLedger(conn, {
            projectId, owner, type: 'debit', amount,
            reference: holdReference({ reference }),
            note: `Withdrawal ${reference} (${method})`,
            source: 'withdrawal',
        })
    } catch (error) {
        // The hold failed (e.g. money was spent meanwhile): the request never existed
        await query('DELETE FROM withdrawals WHERE id = ?', [id])
        throw error
    }
    return (await getWithdrawal(query, projectId, id))!
}

/**
 * Moves a pending withdrawal to approved / rejected / cancelled while the row is locked.
 * For rejected / cancelled, the hold is refunded on a second connection (applyLedger runs
 * its own transaction) before the status is committed.
 */
export const closeWithdrawal = async (
    conn: PoolConnection,
    projectId: number,
    id: number,
    next: Exclude<WithdrawalStatus, 'pending'>,
    details: { owner?: string, reviewedBy?: string | null, payoutReference?: string, reason?: string },
) => withTransaction(conn, async (q) => {
    const w = (await q('SELECT * FROM withdrawals WHERE project_id = ? AND id = ? FOR UPDATE', [projectId, id]))[0] as WithdrawalModel | undefined
    if (!w || (details.owner && w.owner !== details.owner)) throw { status: 404, message: 'Withdrawal not found', error_code: 'E_NOT_FOUND' }
    if (w.status !== 'pending') {
        throw { status: 409, message: `This withdrawal is already ${w.status}.`, error_code: 'E_ALREADY_PROCESSED', details: { status: w.status } }
    }

    if (next !== 'approved') {
        const [refundConn] = await poolConnection()
        try {
            await applyLedger(refundConn, {
                projectId, owner: w.owner, type: 'credit', amount: Number(w.amount),
                reference: refundReference(w),
                note: next === 'cancelled' ? `Withdrawal ${w.reference} cancelled` : `Withdrawal ${w.reference} rejected`,
                source: 'withdrawal',
            })
        } finally {
            refundConn.release()
        }
    }

    await q(`
        UPDATE withdrawals SET status = ?, pending_owner = NULL, payout_reference = ?, rejection_reason = ?,
            reviewed_by = ?, reviewed_at = IF(? IN ('approved', 'rejected'), NOW(), reviewed_at)
        WHERE id = ?
    `, [next, details.payoutReference ?? null, details.reason ?? null, details.reviewedBy ?? null, next, id])
    return (await q('SELECT * FROM withdrawals WHERE id = ?', [id]))[0] as WithdrawalModel
})
