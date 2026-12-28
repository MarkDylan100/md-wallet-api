/** Settings shared by the whole service */

const trimSlash = (url: string) => url.replace(/\/+$/, '')

/**
 * Public address of this service (APP_URL, e.g. https://wallet.example.com, or your ngrok https
 * URL in development): its payment pages and webhooks live there. Falls back to this machine.
 */
export const publicBase = () => trimSlash(process.env.APP_URL || `http://127.0.0.1:${process.env.PORT}`)
