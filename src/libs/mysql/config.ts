import dotenv from 'dotenv'
import { PoolOptions } from 'mysql2'
dotenv.config()

/** Read when the pool is created (not at import), so a test can point MYSQL_DATABASE at a throwaway database first */
export const dbConfig = (): PoolOptions => ({
    host: process.env.MY_SQL_HOST || process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    waitForConnections: true,
    connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT) || 10,
    queueLimit: 0,
    enableKeepAlive: true,
    // Return DECIMAL / BIGINT columns as numbers (amounts are DECIMAL(14,2))
    decimalNumbers: true,
    supportBigNumbers: true,
    // MySQL 8 (caching_sha2_password) without TLS, e.g. Dokploy's internal network: fetch the server's
    // RSA key to send the password. Only on a network you trust (see .env.example)
    allowPublicKeyRetrieval: process.env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
})
