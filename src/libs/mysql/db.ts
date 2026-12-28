import mysql, { Pool, PoolConnection } from 'mysql2';
import { dbConfig } from '@/libs/mysql/config';

export interface QueryOptions {
  conn?: PoolConnection
  /** Values for `?` placeholders */
  values?: any[]
}

let sharedPool: Pool | undefined

/**
 * One pool per process. Creating a pool per query (the old behaviour) opened and
 * closed a TCP connection on every statement and could exhaust MySQL connections.
 */
export const pool = (): Pool => {
  if (!sharedPool) {
    sharedPool = mysql.createPool(dbConfig())
  }
  return sharedPool
}

export const closePool = (): Promise<void> => {
  return new Promise((resolve) => {
    if (!sharedPool) return resolve()
    const current = sharedPool
    sharedPool = undefined
    current.end(() => resolve())
  })
}

export const query = (sql: string, options?: QueryOptions): Promise<any> => {
  return new Promise((resolve, reject) => {
    const executor = options?.conn || pool()
    executor.query(sql, options?.values ?? null, (err, rows) => {
      if (err) return reject(err);
      // Normalises Date/Buffer values into plain JSON (dates become ISO strings)
      resolve(JSON.parse(JSON.stringify(rows)));
    });
  });
};

export type QueryFn = (sql: string, values?: any[]) => Promise<any>

export const poolConnection = (): Promise<[PoolConnection, QueryFn]> => {
  return new Promise((resolve, reject) => {
    pool().getConnection((err, conn) => {
      if (err) { return reject(err) }

      const poolQuery: QueryFn = (sql, values) => query(sql, { conn, values })

      resolve([conn, poolQuery])
    })
  })
}

/**
 * Runs `fn` inside a transaction on the given connection.
 * Commits when `fn` resolves, rolls back (and re-throws) when it rejects.
 */
export const withTransaction = async <T>(conn: PoolConnection, fn: (q: QueryFn) => Promise<T>): Promise<T> => {
  const q: QueryFn = (sql, values) => query(sql, { conn, values })
  await q('START TRANSACTION')
  try {
    const result = await fn(q)
    await q('COMMIT')
    return result
  } catch (error) {
    await q('ROLLBACK').catch(() => undefined)
    throw error
  }
}

export const ping = async (): Promise<boolean> => {
  try {
    await query('SELECT 1')
    return true
  } catch {
    return false
  }
}

/** Runs one statement on any pooled connection: for work that outlives the request (background pushes) */
export const poolQuery: QueryFn = (sql, values) => query(sql, { values })
