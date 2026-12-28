/** The wallet service: one Express app. Routes are in src/routes. */
import express from 'express'
import 'express-async-errors'
import customized from '@/middleware/customized'
import { errorHandler, notFoundHandler } from '@/middleware/errorHandler'
import routes from '@/routes'
import '@/prototypes'

const app = express()
app.disable('x-powered-by')
// Runs behind a load balancer / reverse proxy (X-Forwarded-For carries the client address)
app.set('trust proxy', process.env.TRUST_PROXY ?? 1)

app.use(customized)
app.use(express.json({
    limit: process.env.BODY_LIMIT || '256kb',
    // Keep the raw body for webhook signature checks
    verify: (req, res, buf) => { (req as express.Request).rawBody = buf },
}))

app.get('/', (req, res) => {
    res.json({ data: { name: 'md-wallet-api', status: 'ok', uptime: Math.round(process.uptime()) } })
})

app.use(routes)

app.use(notFoundHandler)
app.use(errorHandler)

export default app
