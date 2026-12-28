import { Request, Response, NextFunction } from 'express'
import { MAX_PER_PAGE } from '@/libs/mysql/queryBuilder/PaginationQuery'

/**
 * Parses pagination query params into `req.pagination`.
 *
 * ?page=1&per_page=10&order_by=created_at|DESC&search=term&filter=status|BC&filter=vehicle_type|Van
 *
 * `filter` may be passed once (string) or many times (array).
 */
const paginationMiddleware = async (req: Request, res: Response, next: NextFunction) => {
    const { page, per_page, order_by, filter, search } = req.query

    const filteredData: { [key: string]: string } = {}
    const filterList = (Array.isArray(filter) ? filter : filter !== undefined ? [filter] : []).map(String)
    filterList.forEach(filterType => {
        const separator = filterType.indexOf('|')
        if (separator <= 0) return
        const key = filterType.slice(0, separator)
        const value = filterType.slice(separator + 1)
        if (value !== '') filteredData[key] = value
    })

    const perPage = Math.min(Math.max(Math.floor(Number(per_page)) || 10, 1), MAX_PER_PAGE)
    const pg = Math.max(Math.floor(Number(page)) || 1, 1)
    const orderBy = typeof order_by === 'string' && order_by ? order_by : 'id|DESC'
    const searchTerm = typeof search === 'string' ? search.trim() : ''

    req.pagination = {
        page: pg,
        per_page: perPage,
        order_by: orderBy,
        filter: filteredData,
        ...(searchTerm ? { search: searchTerm } : {}),
    }

    next()
}

export default paginationMiddleware
