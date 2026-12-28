declare global {
  namespace NodeJS {
    interface ProcessEnv {
      NODE_ENV?: 'development' | 'production' | 'test'
      SERVICE_NAME?: string
      PORT: string
      APP_URL?: string
      TRUST_PROXY?: string
      API_DOCS?: string
      BODY_LIMIT?: string
      MYSQL_HOST?: string
      MY_SQL_HOST?: string
      MYSQL_PORT?: string
      MYSQL_USER: string
      MYSQL_PASSWORD?: string
      MYSQL_DATABASE: string
      MYSQL_CONNECTION_LIMIT?: string
      WALLET_ENCRYPTION_KEY: string
      ALLOW_LIVE_PAYMENTS?: string
      WEBHOOK_SKIP_VERIFY?: string
      JOBS_ENABLED?: string
      RECONCILE_INTERVAL_SECONDS?: string
      CALLBACK_RETRY_INTERVAL_SECONDS?: string
    }
  }
}

export {}
