/**
 * Manages the projects (apps) that use this wallet. Keys are printed once and never stored
 * in plain text; gateway keys are never taken on the command line (shell history).
 *
 *   npm run project -- list
 *   npm run project -- create <slug> --name "KuyaFix" [--callback-url https://api.example.com/wallet/v1/md-wallet/events] [--currency PHP]
 *   npm run project -- update <slug> [--name ...] [--callback-url <url>|none] [--status active|disabled]
 *   npm run project -- rotate-key <slug>              new API key (the old one stops working)
 *   npm run project -- rotate-callback-secret <slug>  new callback signing secret
 *   npm run project -- gateway <slug> <gateway> [--from-env <file>] [--default]
 *       stores the project's keys for a gateway (e.g. paymongo), encrypted. Asks for each key,
 *       or reads them from an env file: for paymongo PAYMONGO_SECRET_KEY and PAYMONGO_WEBHOOK_SECRET
 *       (the <GATEWAY>_<FIELD> names, upper case)
 *   npm run project -- remove-gateway <slug> <gateway>
 */
import 'dotenv/config'
import fs from 'fs'
import readline from 'readline'
import dotenv from 'dotenv'
import { connect, runMigrations } from './migrate'
import { encrypt, newApiKey, newCallbackSecret, sha256 } from '../src/libs/secrets'
import { gateway as gatewayNamed, gatewayNames } from '../src/gateways'

const USAGE = 'Usage: npm run project -- <list|create|update|rotate-key|rotate-callback-secret|gateway|remove-gateway> ... (see scripts/project.ts)'

const parse = (argv: string[]) => {
    const options: Record<string, string | true> = {}
    const positional: string[] = []
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (!arg.startsWith('--')) { positional.push(arg); continue }
        const next = argv[i + 1]
        if (next === undefined || next.startsWith('--')) options[arg.slice(2)] = true
        else { options[arg.slice(2)] = next; i++ }
    }
    return { positional, options }
}

const text = (value: string | true | undefined) => (typeof value === 'string' ? value : undefined)

const assertSlug = (slug: string | undefined) => {
    if (!slug || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)) throw new Error('slug: 2-40 lower-case letters, numbers or -')
    return slug
}

const assertUrl = (url: string) => {
    if (url === 'none') return null
    if (!/^https?:\/\/[^\s]+$/.test(url)) throw new Error('callback URL must start with http:// or https://')
    if (url.startsWith('http://') && process.env.NODE_ENV === 'production') console.warn('Warning: a plain http callback URL sends payment data unencrypted.')
    return url.slice(0, 500)
}

/**
 * Asks one question at a time on ONE readline interface for the whole run: a new interface per
 * question loses typed-ahead or pasted lines (the first one reads them all) and the next question
 * then waits forever.
 */
let rl: readline.Interface | undefined
const pending: string[] = []
const waiting: ((line: string) => void)[] = []
const reader = () => {
    if (!rl) {
        rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY })
        rl.on('line', (line) => { const next = waiting.shift(); next ? next(line) : pending.push(line) })
        rl.on('close', () => { while (waiting.length) waiting.shift()!('') })
    }
    return rl
}
const ask = (question: string) => new Promise<string>((resolve) => {
    reader()
    process.stdout.write(question)
    if (pending.length) return resolve(pending.shift()!.trim())
    waiting.push((line) => resolve(line.trim()))
})
const closeReader = () => { rl?.close(); rl = undefined }

const printKey = (label: string, value: string) => console.log(`${label}: ${value}`)

const main = async () => {
    const { positional: [command, slugArg, gatewayArg], options } = parse(process.argv.slice(2))
    if (!command) throw new Error(USAGE)
    await runMigrations({ quiet: true })
    const db = await connect()
    const one = async (sql: string, values: any[]) => ((await db.query(sql, values))[0] as any[])[0]
    const project = async () => {
        const row = await one('SELECT * FROM projects WHERE slug = ?', [assertSlug(slugArg)])
        if (!row) throw new Error(`No project ${slugArg}`)
        return row
    }
    try {
        switch (command) {
            case 'list': {
                const [rows] = await db.query(`
                    SELECT p.slug, p.name, p.status, p.api_key_hint, p.callback_url, p.currency,
                        (SELECT GROUP_CONCAT(CONCAT(g.gateway, ' (', g.mode, IF(g.is_default, ', default', ''), ')') SEPARATOR ', ') FROM project_gateways g WHERE g.project_id = p.id AND g.status = 'active') AS gateways,
                        (SELECT COUNT(*) FROM wallets w WHERE w.project_id = p.id) AS wallets
                    FROM projects p ORDER BY p.id`) as any
                if (!rows.length) console.log('No projects yet. Create one: npm run project -- create <slug> --name "<name>"')
                for (const r of rows) console.log(`${r.slug}  "${r.name}"  ${r.status}  key ${r.api_key_hint}...  ${r.currency}  wallets: ${r.wallets}  gateways: ${r.gateways ?? 'none'}  callback: ${r.callback_url ?? 'none'}`)
                break
            }
            case 'create': {
                const slug = assertSlug(slugArg)
                const name = text(options.name)?.trim()
                if (!name) throw new Error('--name is required')
                if (await one('SELECT id FROM projects WHERE slug = ?', [slug])) throw new Error(`Project ${slug} already exists`)
                const currency = (text(options.currency) ?? 'PHP').toUpperCase()
                if (!/^[A-Z]{3}$/.test(currency)) throw new Error('--currency must be a 3-letter code')
                const apiKey = newApiKey(), callbackSecret = newCallbackSecret()
                const callbackUrl = text(options['callback-url']) ? assertUrl(text(options['callback-url'])!) : null
                await db.query('INSERT INTO projects (slug, name, api_key_hash, api_key_hint, callback_url, callback_secret_enc, currency) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    [slug, name.slice(0, 120), sha256(apiKey), apiKey.slice(0, 12), callbackUrl, encrypt(callbackSecret), currency])
                console.log(`Created project ${slug}. Shown only now: put them in the project's .env.`)
                printKey('API key (MD_WALLET_API_KEY)', apiKey)
                printKey('Callback secret (MD_WALLET_CALLBACK_SECRET)', callbackSecret)
                console.log(`Next: npm run project -- gateway ${slug} paymongo`)
                break
            }
            case 'update': {
                const row = await project()
                const changes: Record<string, any> = {}
                if (text(options.name)) changes.name = text(options.name)!.trim().slice(0, 120)
                if (text(options['callback-url'])) changes.callback_url = assertUrl(text(options['callback-url'])!)
                if (text(options.status)) {
                    if (!['active', 'disabled'].includes(text(options.status)!)) throw new Error('--status must be active or disabled')
                    changes.status = text(options.status)
                }
                if (!Object.keys(changes).length) throw new Error('Nothing to change: --name, --callback-url or --status')
                await db.query('UPDATE projects SET ? WHERE id = ?', [changes, row.id])
                console.log(`Updated ${row.slug}: ${Object.keys(changes).join(', ')}`)
                break
            }
            case 'rotate-key': {
                const row = await project()
                const apiKey = newApiKey()
                await db.query('UPDATE projects SET api_key_hash = ?, api_key_hint = ? WHERE id = ?', [sha256(apiKey), apiKey.slice(0, 12), row.id])
                console.log(`New API key for ${row.slug} (the old one no longer works). Shown only now:`)
                printKey('API key (MD_WALLET_API_KEY)', apiKey)
                break
            }
            case 'rotate-callback-secret': {
                const row = await project()
                const secret = newCallbackSecret()
                await db.query('UPDATE projects SET callback_secret_enc = ? WHERE id = ?', [encrypt(secret), row.id])
                console.log(`New callback secret for ${row.slug}. Shown only now:`)
                printKey('Callback secret (MD_WALLET_CALLBACK_SECRET)', secret)
                break
            }
            case 'gateway': {
                const row = await project()
                if (!gatewayArg) throw new Error(`Name the gateway: ${gatewayNames().join(', ')}`)
                const g = gatewayNamed(gatewayArg)
                const fromFile = text(options['from-env'])
                const fileValues = fromFile ? dotenv.parse(fs.readFileSync(fromFile)) : {}
                const credentials: Record<string, string> = {}
                for (const field of g.credentialFields) {
                    const envName = `${g.name}_${field.key}`.toUpperCase()
                    const value = fromFile ? fileValues[envName] : await ask(`${g.label} ${field.label}: `)
                    if (!value && field.required) throw new Error(fromFile ? `${envName} is not set in ${fromFile}` : `${field.label} is required`)
                    if (value) credentials[field.key] = value.trim()
                }
                g.validateCredentials(credentials)
                const mode = g.modeOf(credentials)
                const [[{ others }]] = await db.query('SELECT COUNT(*) AS others FROM project_gateways WHERE project_id = ? AND gateway <> ? AND status = "active"', [row.id, g.name]) as any
                const isDefault = options.default === true || Number(others) === 0
                if (isDefault) await db.query('UPDATE project_gateways SET is_default = 0 WHERE project_id = ?', [row.id])
                await db.query(`
                    INSERT INTO project_gateways (project_id, gateway, mode, credentials_enc, is_default, status) VALUES (?, ?, ?, ?, ?, 'active')
                    ON DUPLICATE KEY UPDATE mode = VALUES(mode), credentials_enc = VALUES(credentials_enc), is_default = VALUES(is_default), status = 'active'
                `, [row.id, g.name, mode, encrypt(JSON.stringify(credentials)), isDefault ? 1 : 0])
                console.log(`${g.label} saved for ${row.slug}: ${mode} mode${isDefault ? ', default gateway' : ''}.`)
                if (mode === 'live' && process.env.ALLOW_LIVE_PAYMENTS !== 'true') console.log('Note: live keys are refused until ALLOW_LIVE_PAYMENTS=true on this server.')
                console.log(`Webhook URL to set in ${g.label}: <APP_URL>/webhooks/${g.name}`)
                break
            }
            case 'remove-gateway': {
                const row = await project()
                if (!gatewayArg) throw new Error('Name the gateway')
                const [result] = await db.query("UPDATE project_gateways SET status = 'disabled', is_default = 0 WHERE project_id = ? AND gateway = ?", [row.id, gatewayArg]) as any
                console.log(result.affectedRows ? `${gatewayArg} turned off for ${row.slug}` : `${row.slug} has no ${gatewayArg} gateway`)
                break
            }
            default:
                throw new Error(USAGE)
        }
    } finally {
        closeReader()
        await db.end()
    }
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error?.message ?? error)
        process.exit(1)
    })
