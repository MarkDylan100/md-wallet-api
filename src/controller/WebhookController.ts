import { Router, Request, Response } from 'express'
import sqlConnMiddleware from '@/middleware/sqlConnMiddleware'
import { findGateway } from '@/gateways'
import PaymentModel from '@/model/PaymentModel'
import { gatewayOfProject } from '@/services/ProjectService'
import { settlePayment } from '@/services/PaymentService'

/**
 * POST /webhooks/:gateway, e.g. /webhooks/paymongo: one URL for every project. The event's
 * checkout id finds the payment, and so the project whose webhook secret must have signed it.
 * Events we do not act on get 200 so the gateway stops retrying them.
 *
 * WEBHOOK_SKIP_VERIFY=true skips the signature check, for local testing only
 * (ignored when NODE_ENV=production).
 */
export default () => {
    const api = Router()

    api.post('/:gateway', sqlConnMiddleware, async (req: Request, res: Response) => {
        const gateway = findGateway(req.params.gateway)
        if (!gateway) throw { status: 404, message: 'Unknown gateway', error_code: 'E_UNKNOWN_GATEWAY' }

        const checkoutId = gateway.webhookCheckoutId(req.body)
        if (!checkoutId) return res.responser(200, { message: 'Ignored: not a checkout event' })

        const { query, conn } = req.sql!
        const payment = (await query('SELECT * FROM payments WHERE source = ? AND payment_reference = ? ORDER BY id DESC LIMIT 1', [gateway.name, checkoutId]))[0] as PaymentModel | undefined
        if (!payment) {
            console.warn(`${gateway.label} webhook for unknown checkout ${checkoutId}`)
            return res.responser(200, { message: 'Unknown checkout' })
        }

        const configured = await gatewayOfProject(payment.project_id, gateway.name)
        const skip = process.env.WEBHOOK_SKIP_VERIFY === 'true' && process.env.NODE_ENV !== 'production'
        if (!skip && (!configured || !gateway.verifyWebhook(configured.credentials, req))) {
            throw { status: 401, message: 'Invalid webhook signature', error_code: 'E_BAD_SIGNATURE' }
        }

        const event = gateway.parseWebhook(req.body)
        if (event.kind === 'ignored') return res.responser(200, { message: `Ignored: ${event.reason}` })
        if (payment.status === 'success') return res.responser(200, { message: 'Already processed' })

        const settled = await settlePayment(conn, payment, { amountPaid: event.amountPaid, method: event.method })
        res.responser(200, { message: settled.status === 'success' ? 'success' : `Payment is ${settled.status}` })
    })

    return api
}
