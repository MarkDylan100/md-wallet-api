import { Request, Response, NextFunction } from 'express'

export interface ResponserParams {
    data?: any,
    message?: string,
    error?: any,
    error_code?: string,
    /** Extra response-level values, e.g. totals over a filtered list */
    meta?: Record<string, any>,
    pagination?: {
        totalPages: number
        totalItems?: number
    }
}

/** Error details are only exposed outside production, and never for 5xx in production. */
const exposeErrorDetails = (status: number) => process.env.NODE_ENV !== 'production' || status < 500

const customized = (req: Request, res: Response, next: NextFunction): void => {
    res.responser = (
        status: number,
        { data, message, error, error_code, pagination, meta }: ResponserParams
    ) => {
        req.sql?.release()

        const isSuccess = status >= 200 && status <= 299
        const autoMessage = !isSuccess && !message
            ? (status >= 500 ? 'Internal Server Error!' : 'Request failed')
            : message

        const resData: Record<string, any> = { data, message: autoMessage }
        if (error_code) resData.error_code = error_code
        if (meta) resData.meta = meta
        if (!isSuccess && error !== undefined && exposeErrorDetails(status)) resData.error = error

        if (data && req.pagination) {
            const totalItems = pagination?.totalItems ?? res.totalItems
            const totalPages = pagination?.totalPages
                ?? (totalItems !== undefined ? Math.ceil(totalItems / (req.pagination.per_page || 10)) : undefined)
            resData.pagination = {
                ...req.pagination,
                total_pages: totalPages,
                ...(totalItems !== undefined ? { total_items: totalItems } : {})
            }
        }

        if (!res.headersSent) {
            res.status(status).json(resData)
        }
    }

    next()
}

export default customized
