import { Request, Response, NextFunction } from 'express'

interface RateLimitOptions {
    /** Window length in milliseconds */
    windowMs: number
    /** Max requests per key per window */
    max: number
    /** Defaults to the client IP */
    keyGenerator?: (req: Request) => string
    message?: string
}

/**
 * Small in-memory fixed-window rate limiter. Good enough for a single instance;
 * use a shared store (Redis) if the service is scaled horizontally.
 */
const rateLimit = ({ windowMs, max, keyGenerator, message }: RateLimitOptions) => {
    const hits = new Map<string, { count: number, resetAt: number }>()

    setInterval(() => {
        const now = Date.now()
        hits.forEach((value, key) => { if (value.resetAt <= now) hits.delete(key) })
    }, windowMs).unref()

    return (req: Request, res: Response, next: NextFunction) => {
        const key = keyGenerator ? keyGenerator(req) : (req.ip || req.socket.remoteAddress || 'unknown')
        const now = Date.now()
        const entry = hits.get(key)

        if (!entry || entry.resetAt <= now) {
            hits.set(key, { count: 1, resetAt: now + windowMs })
            return next()
        }

        entry.count += 1
        if (entry.count > max) {
            res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000))
            return res.responser(429, { message: message || 'Too many requests. Please try again later.', error_code: 'E_RATE_LIMIT' })
        }
        next()
    }
}

export default rateLimit
