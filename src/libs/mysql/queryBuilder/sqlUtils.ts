import mysql from 'mysql2'

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_*][A-Za-z0-9_]*)?$/

export const assertIdentifier = (name: string): string => {
    if (!IDENTIFIER.test(name)) {
        throw { status: 400, message: `Invalid column name: ${name}` }
    }
    return name
}

/**
 * Escapes a value for SQL. Plain objects/arrays are stored as JSON strings,
 * Dates are formatted by mysql2, null/undefined become NULL.
 */
export const escapeValue = (value: any): string => {
    if (value === undefined || value === null) return 'NULL'
    if (value instanceof Date || Buffer.isBuffer(value)) return mysql.escape(value)
    if (typeof value === 'object') return mysql.escape(JSON.stringify(value))
    return mysql.escape(value)
}

export type WhereInput = { [column: string]: any }

/**
 * Builds `a = 1 AND b IS NULL AND c IN (...)` from an object.
 * Throws when the object is empty so a bad call can never update/delete every row.
 */
export const buildConditions = (where: WhereInput): string => {
    const entries = Object.entries(where).filter(([, value]) => value !== undefined)
    if (!entries.length) {
        throw { status: 500, message: 'Refusing to build a query with an empty WHERE clause' }
    }
    return entries.map(([column, value]) => {
        assertIdentifier(column)
        if (value === null) return `${column} IS NULL`
        if (Array.isArray(value)) {
            if (!value.length) return '1 = 0'
            return `${column} IN (${value.map(escapeValue).join(', ')})`
        }
        return `${column} = ${escapeValue(value)}`
    }).join(' AND ')
}
