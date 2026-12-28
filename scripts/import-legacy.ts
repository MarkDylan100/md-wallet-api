/**
 * One-off: copies a project's wallet data from the database of its old built-in wallet
 * (wallets, transactions, payments, withdrawals tables, as in kuyafix-api) into this service.
 *
 *   npm run import:legacy -- kuyafix --from kuyafix_db           (same MySQL server)
 *   npm run import:legacy -- kuyafix --from kuyafix_db --force   replace what an earlier import copied
 *
 * The project must exist (npm run project -- create ...). Ids are new (other projects share
 * these tables); wallet links are remapped. A payment's success_endpoint for the jobs code
 * (internal:jobs, or the old .../v1/system/payments/callback URL) becomes metadata
 * { listener: 'jobs' }. Runs in one transaction: all or nothing.
 */
import 'dotenv/config'
import { connect, runMigrations } from './migrate'

const arg = (name: string) => {
    const i = process.argv.indexOf(`--${name}`)
    return i >= 0 ? process.argv[i + 1] : undefined
}

const listenerOf = (endpoint: string | null) =>
    endpoint && (endpoint === 'internal:jobs' || /\/v1\/system\/payments\/callback\/?$/.test(endpoint)) ? 'jobs'
        : endpoint?.startsWith('internal:') ? endpoint.slice('internal:'.length) : null

const main = async () => {
    // The project is positional: tsconfig-paths would read a --project flag as a tsconfig path
    const slug = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--from'), source = arg('from')
    if (!slug || !source || !/^[A-Za-z0-9_]+$/.test(source)) throw new Error('Usage: npm run import:legacy -- <project> --from <database> [--force]')
    await runMigrations({ quiet: true })
    const db = await connect()
    try {
        const [[project]] = await db.query('SELECT id, slug FROM projects WHERE slug = ?', [slug]) as any
        if (!project) throw new Error(`No project ${slug}. Create it first: npm run project -- create ${slug} --name "..."`)
        const [[{ existing }]] = await db.query('SELECT COUNT(*) AS existing FROM wallets WHERE project_id = ?', [project.id]) as any
        if (Number(existing) && !process.argv.includes('--force')) {
            throw new Error(`${slug} already has ${existing} wallets here. Use --force to replace them with the data from ${source}.`)
        }

        const read = async (table: string) => (await db.query(`SELECT * FROM \`${source}\`.\`${table}\` ORDER BY id`))[0] as any[]
        const [wallets, transactions, payments, withdrawals] = [await read('wallets'), await read('transactions'), await read('payments'), await read('withdrawals').catch(() => [])]

        await db.beginTransaction()
        if (Number(existing)) {
            for (const table of ['withdrawals', 'transactions', 'payments']) await db.query(`DELETE FROM ${table} WHERE project_id = ?`, [project.id])
            await db.query('DELETE FROM wallets WHERE project_id = ?', [project.id])
        }

        const walletIds = new Map<number, number>()
        for (const w of wallets) {
            const [r] = await db.query('INSERT INTO wallets (project_id, owner, balance, previous_balance, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [project.id, w.owner, w.balance, w.previous_balance, w.status ?? 'active', w.created_at, w.updated_at]) as any
            walletIds.set(w.id, r.insertId)
        }
        const walletId = (old: number, what: string) => {
            const id = walletIds.get(old)
            if (!id) throw new Error(`${what} points at wallet ${old}, which does not exist in ${source}`)
            return id
        }
        for (const t of transactions) {
            await db.query(`INSERT INTO transactions (project_id, wallet_id, transaction_type, amount, reference, balance_before, balance_after, note, source, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [project.id, walletId(t.wallet_id, `Transaction ${t.reference}`), t.transaction_type, t.amount || Math.abs(t.balance_after - t.balance_before), t.reference,
                    t.balance_before, t.balance_after, t.note, t.source, t.created_at, t.updated_at ?? t.created_at])
        }
        for (const p of payments) {
            const listener = listenerOf(p.success_endpoint)
            await db.query(`INSERT INTO payments (project_id, reference, owner, purpose, description, payment_reference, checkout_url, amount, process_fee, gross_amount,
                    amount_paid, currency, status, payment_method, source, metadata, callback_status, paid_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PHP', ?, ?, ?, ?, ?, ?, ?, ?)`,
                [project.id, p.reference, p.owner, p.purpose || 'payment', p.description, p.payment_reference, p.checkout_url, p.amount, p.process_fee ?? 0,
                    p.gross_amount ?? p.amount, p.amount_paid ?? 0, p.status, p.payment_method, p.source || 'paymongo',
                    listener ? JSON.stringify({ listener }) : null, p.callback_status, p.paid_at, p.created_at, p.updated_at])
        }
        for (const w of withdrawals) {
            await db.query(`INSERT INTO withdrawals (project_id, reference, wallet_id, owner, amount, method, account_name, account_number, bank_name, status, pending_owner,
                    payout_reference, rejection_reason, reviewed_by, reviewed_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [project.id, w.reference, walletId(w.wallet_id, `Withdrawal ${w.reference}`), w.owner, w.amount, w.method, w.account_name, w.account_number, w.bank_name,
                    w.status, w.pending_owner, w.payout_reference, w.rejection_reason, w.reviewed_by === null ? null : String(w.reviewed_by), w.reviewed_at, w.created_at, w.updated_at])
        }
        await db.commit()

        // Check: same totals on both sides
        const [[before]] = await db.query(`SELECT COUNT(*) AS n, COALESCE(SUM(balance), 0) AS total FROM \`${source}\`.wallets`) as any
        const [[after]] = await db.query('SELECT COUNT(*) AS n, COALESCE(SUM(balance), 0) AS total FROM wallets WHERE project_id = ?', [project.id]) as any
        console.log(`Imported into ${slug}: ${wallets.length} wallets, ${transactions.length} transactions, ${payments.length} payments, ${withdrawals.length} withdrawals.`)
        console.log(`Balances: ${source} ${Number(before.total).toFixed(2)} in ${before.n} wallets, here ${Number(after.total).toFixed(2)} in ${after.n} wallets${Number(before.total) === Number(after.total) && Number(before.n) === Number(after.n) ? ' (match)' : ' (DIFFERENT, check!)'}.`)
    } catch (error) {
        await db.rollback().catch(() => undefined)
        throw error
    } finally {
        await db.end()
    }
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error?.message ?? error)
        process.exit(1)
    })
