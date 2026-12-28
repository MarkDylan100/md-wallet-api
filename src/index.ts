// Load .env before anything else reads process.env
import 'dotenv/config'
import { assertEnv } from '@/libs/env'

process.env.SERVICE_NAME = process.env.SERVICE_NAME || 'md-wallet-api'

assertEnv(['PORT', 'MYSQL_USER', 'MYSQL_DATABASE', 'WALLET_ENCRYPTION_KEY'], ['APP_URL'])
// The app loads only now, with the settings above in place
require('@/server')
