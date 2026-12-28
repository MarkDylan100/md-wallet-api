import { Request, Response, NextFunction } from 'express'
import { PoolConnection } from 'mysql2'
import { poolConnection, QueryFn } from '@/libs/mysql/db'

export interface SQLCustomized {
    conn: PoolConnection
    query: QueryFn
    /** Returns the connection to the pool. Safe to call more than once. */
    release: () => void
}

/**
 * Checks out one pooled connection for the request and guarantees it is returned
 * to the pool when the response finishes, even if a handler forgets to.
 */
const sqlConnMiddleware = async (req: Request, res: Response, next: NextFunction) => {
    if (req.sql) return next()

    const [conn, query] = await poolConnection()
    let released = false
    const release = () => {
        if (released) return
        released = true
        conn.release()
    }

    req.sql = { conn, query, release }
    res.once('finish', release)
    res.once('close', release)

    next()
}

export default sqlConnMiddleware
