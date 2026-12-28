import mysql from 'mysql2'
import PaginationInterface from "@/interface/PaginationInterface"
import AvailableTables from "@/libs/mysql/queryBuilder/types/AvailableTables"

export const MAX_PER_PAGE = 100
const DEFAULT_ORDER_BY = 'id|DESC'
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Escapes a value for a LIKE %value% pattern, treating % and _ as literal characters */
const likeContains = (value: string) => mysql.escape(`%${value.replace(/[\\%_]/g, '\\$&')}%`)

type WhereValue = string | number | boolean | null | (string | number)[]

export interface PaginationQueryOptions {
    /** Exact-match conditions, always ANDed. Arrays become `IN (...)`, null becomes `IS NULL`. Empty arrays are ignored. */
    where?: { [column: string]: WhereValue | undefined }
    /** Columns matched (OR'ed, LIKE %term%) by `pagination.search`. Search is ignored when not provided. */
    searchableColumns?: string[]
    /** Columns allowed in `order_by`. Defaults to `columns` when explicit columns are given; otherwise any valid identifier. */
    sortableColumns?: string[]
    /** Columns allowed in `filter`. Defaults to `columns` when explicit columns are given; otherwise any valid identifier. */
    filterableColumns?: string[]
    /** Unique column appended to ORDER BY so pages stay stable when sorting by non-unique columns. Pass null to disable. */
    uniqueKey?: string | null
    /** Extra raw conditions (already escaped by the caller), ANDed with the rest */
    conditions?: string[]
}

const assertIdentifier = (name: string) => {
    if (!IDENTIFIER.test(name)) {
        throw { status: 400, message: `Invalid column name: ${name}` }
    }
    return name
}

const isAllowed = (column: string, allowed?: string[]) =>
    IDENTIFIER.test(column) && (!allowed || allowed.includes(column))

/**
 * Builds a paginated SELECT plus its count queries.
 *
 * - `filter` entries are ANDed `column LIKE %value%` conditions
 * - `search` is a single term OR'ed across `searchableColumns`
 * - `where` entries are ANDed exact matches
 * All values are escaped; column names are validated / whitelisted.
 */
const PaginationQuery = (
    { page, per_page, order_by = DEFAULT_ORDER_BY, filter, search }: PaginationInterface,
    tableName: AvailableTables,
    columns: string[] = ['*'],
    options: PaginationQueryOptions = {}
) => {
    const explicitColumns = columns.includes('*') ? undefined : columns
    const sortable = options.sortableColumns ?? explicitColumns
    const filterable = options.filterableColumns ?? explicitColumns
    const uniqueKey = options.uniqueKey === undefined ? 'id' : options.uniqueKey

    const cols = explicitColumns ? explicitColumns.map(assertIdentifier).join(', ') : '*'

    const conditions: string[] = []

    // filter: column|value → column LIKE '%value%' (ANDed)
    if (filter) {
        Object.entries(filter).forEach(([column, value]) => {
            if (value === undefined || value === '' || !isAllowed(column, filterable)) return
            conditions.push(`${column} LIKE ${likeContains(String(value))}`)
        })
    }

    // search: one term OR'ed across the searchable columns
    const term = search?.trim()
    if (term && options.searchableColumns?.length) {
        const like = likeContains(term)
        const ors = options.searchableColumns.map(col => `${assertIdentifier(col)} LIKE ${like}`)
        conditions.push(`(${ors.join(' OR ')})`)
    }

    // where: exact matches (ANDed)
    if (options.where) {
        Object.entries(options.where).forEach(([column, value]) => {
            if (value === undefined) return
            assertIdentifier(column)
            if (Array.isArray(value)) {
                if (!value.length) return
                conditions.push(`${column} IN (${value.map(v => mysql.escape(v)).join(', ')})`)
            } else if (value === null) {
                conditions.push(`${column} IS NULL`)
            } else {
                conditions.push(`${column} = ${mysql.escape(value)}`)
            }
        })
    }

    // caller-supplied raw conditions (must already be escaped)
    options.conditions?.forEach(condition => { if (condition) conditions.push(condition) })

    const whereClause = conditions.length ? `WHERE ${conditions.map(c => `(${c})`).join(' AND ')}` : ''

    // order_by: column|ASC|DESC, falls back to the default when invalid
    const [rawCol, rawDir] = (order_by || DEFAULT_ORDER_BY).split('|')
    const orderCol = rawCol && isAllowed(rawCol, sortable) ? rawCol : DEFAULT_ORDER_BY.split('|')[0]
    const sortOrder = String(rawDir).toUpperCase() === 'ASC' ? 'ASC' : 'DESC'
    const orderClause = uniqueKey && uniqueKey !== orderCol
        ? `${orderCol} ${sortOrder}, ${assertIdentifier(uniqueKey)} ${sortOrder}`
        : `${orderCol} ${sortOrder}`

    const perPage = Math.min(Math.max(Math.floor(Number(per_page)) || 10, 1), MAX_PER_PAGE)
    const currentPage = Math.max(Math.floor(Number(page)) || 1, 1)
    const offset = (currentPage - 1) * perPage

    return {
        selectQuery: `
            SELECT ${cols}
            FROM ${tableName} ${whereClause}
            ORDER BY ${orderClause}
            LIMIT ${perPage} OFFSET ${offset}
        `,
        totalPagesQuery: `
            SELECT
            CEIL(COUNT(*) / ${perPage}) AS total_pages
            FROM ${tableName} ${whereClause}
        `,
        totalItemsQuery: `
            SELECT COUNT(*) AS total_items
            FROM ${tableName} ${whereClause}
        `,
        page: currentPage,
        perPage,
    }
}

export default PaginationQuery
