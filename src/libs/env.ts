/**
 * Fails fast at startup when required configuration is missing, instead of
 * failing later on the first request that needs it.
 */
export const assertEnv = (required: string[], recommended: string[] = []) => {
    const missing = required.filter(key => !process.env[key])
    if (missing.length) {
        console.error(`Missing required environment variables: ${missing.join(', ')}`)
        console.error('Copy .env.sample to .env and fill in the values.')
        process.exit(1)
    }
    const missingRecommended = recommended.filter(key => !process.env[key])
    if (missingRecommended.length) {
        console.warn(`Warning: these environment variables are not set: ${missingRecommended.join(', ')}`)
    }
}

/** CORS origins from CORS_ORIGINS (comma separated). Empty/unset allows any origin. */
export const corsOrigins = (): string[] | undefined => {
    const raw = process.env.CORS_ORIGINS
    if (!raw) return undefined
    const list = raw.split(',').map(s => s.trim()).filter(Boolean)
    return list.length ? list : undefined
}
