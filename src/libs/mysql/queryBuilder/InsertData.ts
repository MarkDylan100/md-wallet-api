import AvailableTables from "@/libs/mysql/queryBuilder/types/AvailableTables"
import { assertIdentifier, escapeValue } from "@/libs/mysql/queryBuilder/sqlUtils"

type InsertValue = { [key: string]: any }[] | { [key: string]: any }

const InsertData = (tableName: AvailableTables, values: InsertValue) => {
    const rows: Record<string, any>[] = Array.isArray(values) ? values : [values]
    if (!rows.length) throw { status: 500, message: 'InsertData requires at least one row' }

    const keySet = new Set<string>()
    rows.forEach(row => Object.keys(row).forEach(key => keySet.add(assertIdentifier(key))))
    const keys = Array.from(keySet)

    const valueRows = rows
        .map(row => `(${keys.map(key => escapeValue(row[key])).join(', ')})`)
        .join(', ')

    return `
        INSERT INTO ${tableName} (${keys.join(', ')})
        VALUES
        ${valueRows}
    `
}

export default InsertData
