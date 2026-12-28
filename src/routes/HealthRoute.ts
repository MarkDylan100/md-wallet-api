import { Router } from 'express'
import { ping } from '@/libs/mysql/db'

const startedAt = new Date().toISOString()

/** GET /health → liveness + database readiness. Used by the gateway / uptime checks. */
const HealthRoute = Router()

HealthRoute.get('/', async (req, res) => {
    const database = await ping()
    res.status(database ? 200 : 503).json({
        status: database ? 'ok' : 'degraded',
        service: process.env.SERVICE_NAME,
        database: database ? 'up' : 'down',
        started_at: startedAt,
        uptime_seconds: Math.round(process.uptime()),
    })
})

export default HealthRoute
