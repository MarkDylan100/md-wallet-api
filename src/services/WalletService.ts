import { randomUUID } from 'crypto'
import { PoolConnection } from 'mysql2'
import { query as runQuery, QueryFn, withTransaction } from '@/libs/mysql/db'
import WalletModel, { TransactionModel } from '@/model/WalletModel'

/**
 * Wallets and the ledger, always inside one project. Every balance change is one
 * transaction row, applied under a row lock, and idempotent by (project, reference).
 */

export type TransactionType = 'debit' | 'credit'

export interface LedgerRequest {
    projectId: number
    owner?: string
    walletId?: number
    type: TransactionType
    amount: number
    /** Idempotency key: the same reference is never applied twice in a project */
    reference?: string
    note?: string
    source?: string
    /** Credits create the wallet when it does not exist yet */
    createIfMissing?: boolean
}

export interface LedgerResult {
    wallet: WalletModel
    transaction: TransactionModel
    duplicate: boolean
}

const OWNER_PATTERN = /^[A-Za-z0-9_:.@-]{1,255}$/

export const assertOwner = (owner: unknown): string => {
    if (typeof owner !== 'string' || !OWNER_PATTERN.test(owner)) {
        throw { status: 422, message: 'Invalid wallet owner (1-255 letters, numbers or _ : . @ -)', error_code: 'E_VALIDATION' }
    }
    return owner
}

/** Rounds to centavos and rejects anything that is not a positive amount */
export const assertAmount = (amount: unknown): number => {
    const value = Math.round(Number(amount) * 100) / 100
    if (!Number.isFinite(value) || value <= 0 || value > 10_000_000) {
        throw { status: 422, message: 'Amount must be a positive number', error_code: 'E_INVALID_AMOUNT' }
    }
    return value
}

export const getWalletByOwner = async (query: QueryFn, projectId: number, owner: string): Promise<WalletModel | undefined> =>
    (await query('SELECT * FROM wallets WHERE project_id = ? AND owner = ? LIMIT 1', [projectId, owner]))[0]

export const getWalletById = async (query: QueryFn, projectId: number, id: number): Promise<WalletModel | undefined> =>
    (await query('SELECT * FROM wallets WHERE project_id = ? AND id = ? LIMIT 1', [projectId, id]))[0]

export const ensureWallet = async (query: QueryFn, projectId: number, owner: string): Promise<WalletModel> => {
    await query('INSERT IGNORE INTO wallets (project_id, owner, balance, previous_balance) VALUES (?, ?, 0, 0)', [projectId, assertOwner(owner)])
    return (await getWalletByOwner(query, projectId, owner))!
}

/**
 * Applies one debit/credit atomically: the wallet row is locked (SELECT ... FOR UPDATE), the
 * balance checked and updated, and the transaction recorded, all in one DB transaction.
 * Repeating a reference returns the original result without moving money again.
 */
export const applyLedger = async (conn: PoolConnection, request: LedgerRequest): Promise<LedgerResult> => {
    const { projectId } = request
    const amount = assertAmount(request.amount)
    const reference = request.reference ? String(request.reference).slice(0, 255) : `TX-${randomUUID()}`

    const findDuplicate = async (q: QueryFn): Promise<LedgerResult | null> => {
        const existing = (await q('SELECT * FROM transactions WHERE project_id = ? AND reference = ? LIMIT 1', [projectId, reference]))[0] as TransactionModel | undefined
        if (!existing) return null
        const wallet = (await q('SELECT * FROM wallets WHERE id = ?', [existing.wallet_id]))[0] as WalletModel
        return { wallet, transaction: existing, duplicate: true }
    }

    try {
        return await withTransaction(conn, async (q) => {
            const duplicate = await findDuplicate(q)
            if (duplicate) return duplicate

            if (request.owner && request.createIfMissing) {
                await q('INSERT IGNORE INTO wallets (project_id, owner, balance, previous_balance) VALUES (?, ?, 0, 0)', [projectId, assertOwner(request.owner)])
            }

            const wallet = (request.walletId
                ? (await q('SELECT * FROM wallets WHERE project_id = ? AND id = ? FOR UPDATE', [projectId, request.walletId]))[0]
                : (await q('SELECT * FROM wallets WHERE project_id = ? AND owner = ? FOR UPDATE', [projectId, assertOwner(request.owner)]))[0]) as WalletModel | undefined

            if (!wallet) throw { status: 404, message: 'Wallet not found', error_code: 'E_NO_WALLET' }
            if (wallet.status !== 'active') throw { status: 409, message: `Wallet is ${wallet.status}`, error_code: 'E_WALLET_NOT_ACTIVE' }

            const before = Number(wallet.balance)
            const after = Math.round((request.type === 'debit' ? before - amount : before + amount) * 100) / 100
            if (after < 0) throw { status: 400, message: 'Insufficient balance', error_code: 'E_INSUFFICIENT_BALANCE' }

            await q('UPDATE wallets SET previous_balance = balance, balance = ? WHERE id = ?', [after, wallet.id])
            const inserted = await q(
                `INSERT INTO transactions (project_id, wallet_id, transaction_type, amount, reference, balance_before, balance_after, note, source)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [projectId, wallet.id, request.type, amount, reference, before, after, request.note?.slice(0, 255) ?? null, request.source?.slice(0, 30) ?? null]
            )

            const transaction = (await q('SELECT * FROM transactions WHERE id = ?', [inserted.insertId]))[0] as TransactionModel
            const updated = (await q('SELECT * FROM wallets WHERE id = ?', [wallet.id]))[0] as WalletModel
            return { wallet: updated, transaction, duplicate: false }
        })
    } catch (error: any) {
        // Two concurrent calls with the same reference: the loser hits the UNIQUE key
        if (error?.code === 'ER_DUP_ENTRY') {
            const q: QueryFn = (sql, values) => runQuery(sql, { conn, values })
            const duplicate = await findDuplicate(q)
            if (duplicate) return duplicate
        }
        throw error
    }
}
