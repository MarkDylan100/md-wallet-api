# md-wallet-api

One wallet and payment service for all my projects. Each project (KuyaFix, ...) is registered
here with its own API key, payment gateway keys and callback URL; it only ever sees its own
wallets, payments and withdrawals. Every row is tagged with its project.

- **Wallets**: one per owner (any string the project picks, e.g. `customer-12`, `worker:<uuid>`).
- **Ledger**: credits and debits, idempotent by the project's reference.
- **Payments**: online checkouts through a payment gateway, or payments from a wallet balance.
  `purpose: topup` credits the owner's wallet when paid.
- **Withdrawals**: the amount is held when requested, then paid out (approve) or refunded
  (reject or cancel). The project decides limits and who may approve.
- **Gateways**: PayMongo and HitPay. Others plug in behind one interface (see below). Each
  checkout can name its gateway (`gateway`), so a project can switch without changing anything else.

Only project **backends** call it (the API key is a server secret). Apps and admin consoles
talk to their own backend, which checks the sign-in and then calls this service.

```
app ──► project backend (e.g. kuyafix-api) ──API key──► md-wallet-api ──► PayMongo
                ▲                                            │   ▲
                └──── signed callback: payment.succeeded ────┘   └── PayMongo webhook
```

## Run it

```bash
npm install
cp .env.example .env     # MySQL login; generate WALLET_ENCRYPTION_KEY (see the file)
npm run migrate          # creates md_wallet_db and its tables
npm run dev              # http://localhost:3350, OpenAPI at /docs
```

`WALLET_ENCRYPTION_KEY` encrypts the gateway keys and callback secrets in the database.
Keep it safe and never change it: without it the stored keys cannot be read.

## Add a project

```bash
npm run project -- create kuyafix --name "KuyaFix" --callback-url https://api.example.com/wallet/v1/md-wallet/events
#   prints the API key (mdw_...) and the callback secret (whsec_...) once: put them in the project's .env
npm run project -- gateway kuyafix paymongo --default           # asks for the secret key and webhook secret
npm run project -- gateway kuyafix paymongo --from-env ../x/.env # or reads PAYMONGO_SECRET_KEY / PAYMONGO_WEBHOOK_SECRET
npm run project -- list
```

HitPay: `npm run project -- gateway kuyafix hitpay` asks for the business API key, the salt of the
webhook endpoint (Developers → Webhooks, event `payment_request.completed`, URL `<APP_URL>/webhooks/hitpay`)
and the environment (`sandbox` or `live`); `--from-env` reads `HITPAY_API_KEY`, `HITPAY_WEBHOOK_SALT`,
`HITPAY_ENVIRONMENT`. HitPay's sandbox does not offer the Philippine methods (GCash, QR Ph, ...).
HitPay returns payers to `success_url` only, adding `status`: a success page should show the failed
state when `status` is not `completed` (this service's own page does).

Other commands: `update <slug> [--name] [--callback-url] [--currency] [--status]`,
`rotate-key <slug>`, `rotate-callback-secret <slug>`, `remove-gateway <slug> <gateway>`.
Only a hash of the API key is stored: a lost key can only be replaced (`rotate-key`).

Live keys (`sk_live_...`) are refused unless `ALLOW_LIVE_PAYMENTS=true`.

## Passing the gateway fee on to the payer

Send `pass_fee: true` and a `payment_method` (e.g. `gcash`) with `POST /v1/payments/checkout`: the payer
is charged the amount plus the gateway's fee for that method, the checkout offers only that method,
and the payment is worth exactly `amount` afterwards (a top-up credits `amount`). Show the payer the
totals first with `GET /v1/payments/fees?amount=`. Each gateway lists its methods and standard fees
(`methods`, `feeTaxRate`); PayMongo's are in `src/gateways/paymongo/PaymongoGateway.ts`, HitPay's in
`src/gateways/hitpay/HitpayGateway.ts`. A fee can also have a minimum ("1% or ₱20, whichever is
higher"): then the charge is the higher of the formula below and `A + (1 + tax) × min`.

Why not just add the fee of the amount? The gateway takes its fee from the whole charge, including
the part added for the fee. The charge G that leaves A is found by solving
`G − (1 + tax) × (rate × G + fixed) = A`:

```
G = (A + (1 + tax) × fixed) / (1 − (1 + tax) × rate)
```

then rounded to the centavo and nudged up until G minus the rounded fee and tax is at least A
(`src/services/FeeService.ts`, tested in `test/fees.test.ts`).

## Gateway webhooks

Set one webhook per gateway account, pointing at `https://<this service>/webhooks/<gateway>`,
e.g. `/webhooks/paymongo` for the event `checkout_session.payment.paid`, and save its signing
secret with `npm run project -- gateway ...`. One URL serves every project: the checkout id
finds the payment, and that project's secret checks the signature. In development, expose
port 3350 with ngrok. `WEBHOOK_SKIP_VERIFY=true` skips the check, outside production only.

If a webhook never arrives, a background job asks the gateway about pending payments older
than 2 minutes.

## Callbacks to the project

When a checkout is paid, the service POSTs to the project's callback URL:

```json
{ "event": "payment.succeeded", "project": "kuyafix", "payment": { "reference": "...", "status": "success", "metadata": { ... }, ... } }
```

with `X-Wallet-Event: payment.succeeded` and `X-Wallet-Signature: t=<unix>,v1=<hex>`, where
`v1 = HMAC-SHA256("<t>.<raw body>", callback secret)`. Check it, reject `t` older than 5
minutes, and answer 2xx. Other answers are retried after 1 and 3 seconds, then by a background
job with backoff (up to 20 attempts). The `metadata` given at checkout comes back unchanged,
so the project can tell what the payment was for. References are the project's own, so a
repeated callback is safe to handle twice.

## Add a payment gateway

1. Create `src/gateways/<name>/<Name>Gateway.ts` implementing `PaymentGateway`
   (`src/gateways/PaymentGateway.ts`): its credential fields, minimum amount and currencies;
   `createCheckout`, `getCheckout`; and for webhooks `webhookCheckoutId`, `verifyWebhook`, `parseWebhook`.
   Convert amounts to and from the gateway's units inside the class: the rest of the service uses decimals.
2. Register it in `src/gateways/index.ts`.
3. Save a project's keys with `npm run project -- gateway <slug> <name>` and point the gateway's
   webhook at `/webhooks/<name>`.

Nothing else changes: payments, wallets, callbacks and the reconcile job work through the interface.

## Commands

| Command | |
|---|---|
| `npm run dev` | Development server (nodemon + ts-node), port `PORT` (3350) |
| `npm test` | Type check and unit tests (`test/*.test.ts`) |
| `npm run build`, `npm run start:prod` | Compile to `build/` and run it |
| `npm run migrate`, `npm run migrate:status` | Apply or list migrations (`migrations/*.sql`) |
| `npm run project -- <command>` | Manage projects and their gateways (above) |
| `npm run import:legacy -- <project> --from <database> [--force]` | One-off: copy an old built-in wallet (wallets, transactions, payments, withdrawals tables) into a project |

## Layout

```
src/
  index.ts, server.ts, app.ts, config.ts   start-up and the Express app
  routes/          routes/index.ts: /health, /docs, /public, /webhooks/<gateway>, /v1 (API key)
  controller/      one per resource (wallets, ledger, payments, withdrawals, reports, webhooks)
  services/        projects, wallets and ledger, payments, withdrawals, callbacks
  gateways/        PaymentGateway interface, registry, paymongo/
  model/           table shapes
  middleware/      responder, errors, pagination, SQL connection, rate limit, validation, API key
  libs/            mysql (pool and query builder), secrets (encryption, hashing), env
  jobs/            reconcile pending payments, retry failed callbacks
  public/          payment result pages
```

## Production

Run one copy per environment behind https (gateways require https return pages and webhooks);
the `Dockerfile` builds the image and runs pending migrations on start. With more than one
copy, set `JOBS_ENABLED=false` on all but one.

### Dokploy

Create an application from this repo with **Build Type: Dockerfile**, and a MySQL database in
the same Dokploy project. On first start the migrations create `MYSQL_DATABASE` if it is missing,
so the MySQL user needs the right to create databases, or create the database beforehand.

Environment (see `.env.example` for the rest):

```env
NODE_ENV=production
PORT=3000
APP_URL=https://wallet.example.com
TRUST_PROXY=1
API_DOCS=false
MYSQL_HOST=<the MySQL service's internal host>
MYSQL_PORT=3306
MYSQL_USER=...
MYSQL_PASSWORD=...
MYSQL_DATABASE=md_wallet_db
WALLET_ENCRYPTION_KEY=<64 hex characters>
ALLOW_LIVE_PAYMENTS=false
```

Add the domain (`APP_URL`'s host) with container port 3000 and HTTPS on. The health check is
`/health`. Turn on Dokploy's scheduled MySQL backups, and keep `WALLET_ENCRYPTION_KEY` with them.

`ts-node` is not in the image, so the commands from [Commands](#commands) run compiled from the
app's **Terminal**. `create` prints the project's API key and callback secret once, so copy them:

```sh
node -r ./scripts/alias.js build-scripts/project.js create <slug> --name "<name>" \
  --callback-url <the project's callback URL>
node -r ./scripts/alias.js build-scripts/project.js gateway <slug> paymongo --default
node -r ./scripts/alias.js build-scripts/project.js list
```

If the project runs in the same Dokploy project, its callback URL can use the project's App Name
over the internal network (`http://<app name>:<port>/...`). The project calls this service the same
way. In the gateway's dashboard, set the webhook to `<APP_URL>/webhooks/<gateway>`, for example
`https://wallet.example.com/webhooks/paymongo`.

To take live payments, set `ALLOW_LIVE_PAYMENTS=true`, redeploy, and store the live keys with
the `gateway` command.
