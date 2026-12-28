/** Starts the HTTP server and the background jobs (loaded by src/index.ts) */
import http from 'http'
import { AddressInfo } from 'net'
import app from '@/app'
import { closePool } from '@/libs/mysql/db'
import { encrypt } from '@/libs/secrets'
import { startJobs } from '@/jobs'
import { liveAllowed } from '@/services/ProjectService'

// Fails now, not on the first payment, when WALLET_ENCRYPTION_KEY is missing or malformed
encrypt('check')
console.log(`Live payments: ${liveAllowed() ? 'ALLOWED' : 'off (test keys only)'}`)

const server = http.createServer(app)

server.listen(process.env.PORT, () => {
    const address = server.address() as AddressInfo | null
    console.log(`${process.env.SERVICE_NAME} listening on port ${address?.port ?? process.env.PORT}`)
    // JOBS_ENABLED=false turns them off, e.g. on every copy but one behind a load balancer
    startJobs()
})

const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down...`)
    server.close(async () => {
        await closePool().catch(() => undefined)
        process.exit(0)
    })
    setTimeout(() => process.exit(1), 10000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('unhandledRejection', (reason) => console.error('Unhandled promise rejection:', reason))

export default app
