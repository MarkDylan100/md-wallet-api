import { Request, Response, NextFunction } from 'express'

interface NormalizedError {
    status: number
    message: string
    error_code?: string
    details?: any
}

/** Upstream statuses that are safe to pass through to our own caller */
const PASS_THROUGH_STATUSES = [400, 404, 409, 422, 429]

export const normalizeError = (err: any): NormalizedError => {
    // body-parser
    if (err?.type === 'entity.parse.failed') return { status: 400, message: 'Invalid JSON body', error_code: 'E_BAD_JSON' }
    if (err?.type === 'entity.too.large') return { status: 413, message: 'Request body is too large', error_code: 'E_TOO_LARGE' }

    // Errors we throw ourselves: throw { status: 404, message: 'Booking not found!' }
    if (err && typeof err === 'object' && typeof err.status === 'number' && !err.isAxiosError) {
        return {
            status: err.status,
            message: err.message || (err.status >= 500 ? 'Internal Server Error!' : 'Request failed'),
            error_code: err.error_code,
            details: err.errors ?? err.details,
        }
    }

    // Calls to other services (axios)
    if (err?.isAxiosError) {
        const upstream = err.response
        if (!upstream) {
            return { status: 503, message: 'A dependent service is unavailable. Please try again.', error_code: 'E_UPSTREAM_UNAVAILABLE' }
        }
        const status = PASS_THROUGH_STATUSES.includes(upstream.status) ? upstream.status : 502
        return {
            status,
            message: upstream.data?.message || 'A dependent service returned an error.',
            error_code: upstream.data?.error_code || 'E_UPSTREAM',
            details: { upstream_status: upstream.status, url: err.config?.url },
        }
    }

    // mysql2
    if (err?.sqlMessage || err?.code?.startsWith?.('ER_')) {
        if (err.code === 'ER_DUP_ENTRY') return { status: 409, message: 'Record already exists', error_code: 'E_DUPLICATE' }
        return { status: 500, message: 'Database error', error_code: 'E_DATABASE', details: { code: err.code, sqlMessage: err.sqlMessage } }
    }
    if (err?.code === 'ECONNREFUSED' || err?.code === 'PROTOCOL_CONNECTION_LOST') {
        return { status: 503, message: 'Database unavailable', error_code: 'E_DATABASE_UNAVAILABLE' }
    }

    // multer
    if (err?.name === 'MulterError') return { status: 400, message: err.message, error_code: err.code }

    return { status: 500, message: 'Internal Server Error!', details: err instanceof Error ? { name: err.name, message: err.message } : err }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
    const normalized = normalizeError(err)
    if (normalized.status >= 500) {
        console.error(`[${req.method} ${req.originalUrl}]`, err?.stack || err)
    }
    if (res.headersSent) {
        req.sql?.release()
        return res.end()
    }
    res.responser(normalized.status, {
        message: normalized.message,
        error_code: normalized.error_code,
        error: normalized.details,
    })
}

export const notFoundHandler = (req: Request, res: Response) => {
    res.responser(404, { message: `Route ${req.method} ${req.path} not found`, error_code: 'E_ROUTE_NOT_FOUND' })
}

export default errorHandler
