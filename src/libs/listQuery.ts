import mysql from 'mysql2'
import { Request } from 'express'

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** created_at range conditions from ?from=YYYY-MM-DD&to=YYYY-MM-DD */
export const dateRange = (req: Request, column = 'created_at') => {
    const conditions: string[] = []
    if (typeof req.query.from === 'string' && DATE.test(req.query.from)) conditions.push(`${column} >= ${mysql.escape(req.query.from + ' 00:00:00')}`)
    if (typeof req.query.to === 'string' && DATE.test(req.query.to)) conditions.push(`${column} <= ${mysql.escape(req.query.to + ' 23:59:59')}`)
    return conditions
}

/** A trimmed query string value, or undefined */
export const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

/** `owner LIKE 'a%' OR owner LIKE 'b%'` from ?owner_prefix=a,b */
export const ownerPrefixCondition = (value: unknown, column = 'owner') => {
    const prefixes = (str(value) ?? '').split(',').map(p => p.trim()).filter(Boolean).slice(0, 10)
    if (!prefixes.length) return []
    return [`(${prefixes.map(p => `${column} LIKE ${mysql.escape(p.replace(/[\\%_]/g, '\\$&') + '%')}`).join(' OR ')})`]
}

/** { data, pagination } for a PaginationQuery */
export const paged = async (query: (sql: string) => Promise<any>, pq: { selectQuery: string, totalItemsQuery: string, perPage: number }) => {
    const rows = await query(pq.selectQuery)
    const totalItems = Number((await query(pq.totalItemsQuery))[0].total_items)
    return { rows, pagination: { totalPages: Math.ceil(totalItems / pq.perPage), totalItems } }
}
