/**
 * Minimal SQL migration runner.
 *
 *   npm run migrate            apply pending migrations
 *   npm run migrate:status     list applied / pending migrations
 *
 * Migrations are migrations/*.sql, run in file-name order and recorded in `schema_migrations`.
 * MySQL auto-commits DDL, so keep each file small. Never edit a migration that has been
 * applied anywhere; add a new one instead.
 */
import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import mysql from 'mysql2/promise'

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations')

export const connect = (options: { database?: string | null } = {}) => mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: options.database === null ? undefined : (options.database ?? process.env.MYSQL_DATABASE),
    multipleStatements: true,
    allowPublicKeyRetrieval: process.env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
})

export const migrationNames = () => fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()

export const runMigrations = async (options: { statusOnly?: boolean, quiet?: boolean } = {}) => {
    const log = options.quiet ? () => undefined : console.log
    // Creates the database itself the first time
    const server = await connect({ database: null })
    await server.query(`CREATE DATABASE IF NOT EXISTS \`${process.env.MYSQL_DATABASE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
    await server.end()

    const conn = await connect()
    try {
        await conn.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                name VARCHAR(255) PRIMARY KEY,
                applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `)
        const [rows] = await conn.query('SELECT name FROM schema_migrations')
        const applied = new Set((rows as { name: string }[]).map(r => r.name))
        const names = migrationNames()

        if (options.statusOnly) {
            names.forEach(n => console.log(`${applied.has(n) ? '[x]' : '[ ]'} ${n}`))
            return
        }
        const pending = names.filter(n => !applied.has(n))
        if (!pending.length) return log('Database is up to date.')
        for (const name of pending) {
            if (!options.quiet) process.stdout.write(`Applying ${name} ... `)
            await conn.query(fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8'))
            await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [name])
            log('done')
        }
    } finally {
        await conn.end()
    }
}

if (require.main === module) {
    runMigrations({ statusOnly: process.argv.includes('--status') })
        .then(() => process.exit(0))
        .catch((error) => {
            console.error(error?.message ?? error)
            process.exit(1)
        })
}
