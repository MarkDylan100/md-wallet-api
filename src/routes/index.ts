/**
 * Every route of the wallet service.
 *
 *   /health, /v1/health        liveness and database
 *   /docs                      OpenAPI (docs/openapi.yaml); API_DOCS=false turns it off
 *   /public/...                payment result pages (used when a project gives no https page)
 *   /webhooks/<gateway>        payment gateway webhooks (signature checked per project)
 *   /v1/...                    the API, for project backends only (API key)
 */
import express, { Router } from 'express'
import path from 'path'
import HealthRoute from '@/routes/HealthRoute'
import { docsRoute } from '@/routes/DocsRoute'
import projectAuthMiddleware from '@/middleware/projectAuthMiddleware'
import sqlConnMiddleware from '@/middleware/sqlConnMiddleware'
import rateLimit from '@/middleware/rateLimit'
import ProjectController from '@/controller/ProjectController'
import WalletController from '@/controller/WalletController'
import { LedgerController, TransactionController } from '@/controller/LedgerController'
import PaymentController from '@/controller/PaymentController'
import WithdrawalController from '@/controller/WithdrawalController'
import ReportController from '@/controller/ReportController'
import WebhookController from '@/controller/WebhookController'

const router = Router()

router.use(['/health', '/v1/health'], HealthRoute)
if (process.env.API_DOCS !== 'false') router.use('/docs', docsRoute('openapi', 'MD Wallet API'))
router.use('/public', express.static(path.join(__dirname, '..', 'public')))

// Gateways retry on errors, so a generous limit per address
router.use('/webhooks', rateLimit({ windowMs: 60 * 1000, max: 300 }), WebhookController())

const v1 = Router()
v1.use(projectAuthMiddleware, sqlConnMiddleware)
v1.use('/project', ProjectController())
v1.use('/wallets', WalletController())
v1.use('/ledger', LedgerController())
v1.use('/transactions', TransactionController())
v1.use('/payments', PaymentController())
v1.use('/withdrawals', WithdrawalController())
v1.use('/reports', ReportController())
router.use('/v1', v1)

export default router
