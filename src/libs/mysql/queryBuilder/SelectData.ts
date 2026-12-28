import AvailableTables from "@/libs/mysql/queryBuilder/types/AvailableTables"
import { assertIdentifier, buildConditions, WhereInput } from "@/libs/mysql/queryBuilder/sqlUtils"

interface JoinInterface {
    table: string,
    columns: string[]
    condition: string
}

/** `{ roles: { role_id: 'id' } }` → LEFT JOIN roles ON <table>.role_id = roles.id */
type JoinMap = { [table: string]: { [localColumn: string]: string } }

interface SelectOptions {
    leftJoin?: JoinInterface | JoinMap
    jsonBuild?: { tableName: string, columnNames: string[] }[]
    limit?: number
    where?: WhereInput
    orderBy?: string
}

const isJoinInterface = (join: JoinInterface | JoinMap): join is JoinInterface =>
    typeof (join as JoinInterface).table === 'string' && Array.isArray((join as JoinInterface).columns)

const SelectData = (
    tableName: AvailableTables,
    columns: string[] | '*',
    options?: SelectOptions
) => {
    const realCols = columns == '*' ? ['*'] : columns
    let cols = realCols.map(col => `${tableName}.${col === '*' ? '*' : assertIdentifier(col)}`).join(', ')
    let joins = ''

    const join = options?.leftJoin
    if (join) {
        if (isJoinInterface(join)) {
            cols += ', ' + join.columns.map(col => `${join.table}.${col} AS ${join.table}_${col}`).join(', ')
            joins = `LEFT JOIN ${assertIdentifier(join.table)} ON ${join.condition}`
        } else {
            joins = Object.entries(join).map(([table, conditions]) => {
                const on = Object.entries(conditions)
                    .map(([local, foreign]) => `${tableName}.${assertIdentifier(local)} = ${assertIdentifier(table)}.${assertIdentifier(foreign)}`)
                    .join(' AND ')
                return `LEFT JOIN ${table} ON ${on}`
            }).join('\n')
        }
    }

    if (options?.jsonBuild?.length) {
        cols += ', ' + options.jsonBuild.map(opt => {
            const pairs = opt.columnNames.map(name => `'${assertIdentifier(name)}', ${assertIdentifier(opt.tableName)}.${name}`).join(', ')
            return `JSON_OBJECT(${pairs}) AS ${opt.tableName}`
        }).join(', ')
    }

    const where = options?.where && Object.keys(options.where).length ? `WHERE ${buildConditions(options.where)}` : ''
    const orderBy = options?.orderBy ? `ORDER BY ${options.orderBy}` : ''
    const limit = options?.limit ? `LIMIT ${Math.max(1, Math.floor(Number(options.limit)))}` : ''

    return `
        SELECT ${cols}
        FROM ${tableName}
        ${joins}
        ${where}
        ${orderBy}
        ${limit};
    `
}

export default SelectData
