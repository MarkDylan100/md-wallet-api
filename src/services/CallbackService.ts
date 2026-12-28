import axios from 'axios'
import { createHmac } from 'crypto'
import { query as runQuery } from '@/libs/mysql/db'
import PaymentModel from '@/model/PaymentModel'
import ProjectModel from '@/model/ProjectModel'
import { callbackSecretOf, projectById } from '@/services/ProjectService'

/**
 * Tells a project that one of its payments succeeded: POST <callback_url> with
 *   { event: 'payment.succeeded', project: '<slug>', payment: {...} }
 * and the header `X-Wallet-Signature: t=<unix seconds>,v1=<hex>`, where v1 is
 * HMAC-SHA256(`${t}.${raw body}`) with the project's callback secret. The project should
 * check the signature, reject a t older than 5 minutes, and answer 2xx once handled.
 * Any other answer is retried (a few times now, then by the background job).
 */
export const SIGNATURE_HEADER = 'X-Wallet-Signature'
export const EVENT_HEADER = 'X-Wallet-Event'

export const signBody = (secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)) =>
    `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const setStatus = (id: number, status: string) =>
    runQuery('UPDATE payments SET callback_status = ?, callback_attempts = callback_attempts + 1 WHERE id = ?', { values: [status, id] })

/** One attempt. Throws when the project did not answer 2xx. */
const send = async (project: ProjectModel, payment: PaymentModel) => {
    const { project_id, ...publicPayment } = payment
    const body = JSON.stringify({ event: 'payment.succeeded', project: project.slug, payment: publicPayment })
    await axios.post(project.callback_url!, body, {
        timeout: 10000,
        headers: {
            'Content-Type': 'application/json',
            [EVENT_HEADER]: 'payment.succeeded',
            [SIGNATURE_HEADER]: signBody(callbackSecretOf(project), body),
        },
    })
}

/**
 * Notifies the project (if it has a callback URL), retrying a few times. The result is
 * stored in payments.callback_status (ok | failed). Never throws.
 */
export const notifyProject = async (payment: PaymentModel, delays = [0, 1000, 3000]) => {
    if (payment.status !== 'success') return
    const project = await projectById(payment.project_id)
    if (!project?.callback_url) return
    for (const delay of delays) {
        if (delay) await sleep(delay)
        try {
            await send(project, payment)
            await setStatus(payment.id, 'ok')
            return
        } catch (error: any) {
            console.warn(`Payment ${project.slug}/${payment.reference}: callback failed (${error?.response?.status ?? error?.code ?? error?.message})`)
        }
    }
    await setStatus(payment.id, 'failed').catch(() => undefined)
}
