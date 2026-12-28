import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'crypto'

/**
 * Encryption of stored secrets (gateway keys, callback secrets) with AES-256-GCM.
 * WALLET_ENCRYPTION_KEY: 32 bytes as 64 hex characters or base64. Changing it makes the stored
 * secrets unreadable, so keep it with the database backups.
 */
const key = () => {
    const raw = process.env.WALLET_ENCRYPTION_KEY?.trim() ?? ''
    const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64')
    if (buf.length !== 32) throw new Error('WALLET_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64)')
    return buf
}

/** → "v1:<iv>:<tag>:<ciphertext>" (base64url parts) */
export const encrypt = (plain: string) => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key(), iv)
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return ['v1', iv, cipher.getAuthTag(), data].map(p => typeof p === 'string' ? p : p.toString('base64url')).join(':')
}

export const decrypt = (stored: string) => {
    const [version, iv, tag, data] = stored.split(':')
    if (version !== 'v1' || !iv || !tag || data === undefined) throw new Error('Unknown secret format')
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

/** A new project API key: mdw_<32 random bytes>. Only its SHA-256 is stored. */
export const newApiKey = () => `mdw_${randomBytes(32).toString('base64url')}`

/** A new callback signing secret */
export const newCallbackSecret = () => `whsec_${randomBytes(32).toString('base64url')}`

export const safeEqual = (a: string, b: string) => {
    const bufA = Buffer.from(a), bufB = Buffer.from(b)
    return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}
