import { QueryFn, query as runQuery } from '@/libs/mysql/db'
import { decrypt, sha256 } from '@/libs/secrets'
import { findGateway, gateway as gatewayNamed } from '@/gateways'
import { GatewayCredentials, PaymentGateway } from '@/gateways/PaymentGateway'
import ProjectModel, { ProjectGatewayModel } from '@/model/ProjectModel'

const poolQuery: QueryFn = (sql, values) => runQuery(sql, { values })

/** The active project this API key belongs to, or undefined */
export const projectByApiKey = async (apiKey: string): Promise<ProjectModel | undefined> => {
    if (!apiKey.startsWith('mdw_')) return undefined
    const [project] = await poolQuery("SELECT * FROM projects WHERE api_key_hash = ? AND status = 'active' LIMIT 1", [sha256(apiKey)])
    return project
}

export const projectById = async (id: number): Promise<ProjectModel | undefined> =>
    (await poolQuery('SELECT * FROM projects WHERE id = ? LIMIT 1', [id]))[0]

export const projectBySlug = async (slug: string): Promise<ProjectModel | undefined> =>
    (await poolQuery('SELECT * FROM projects WHERE slug = ? LIMIT 1', [slug]))[0]

export const callbackSecretOf = (project: ProjectModel) => decrypt(project.callback_secret_enc)

/** Live gateway keys are refused unless ALLOW_LIVE_PAYMENTS=true, so nobody takes real money by accident */
export const liveAllowed = () => process.env.ALLOW_LIVE_PAYMENTS === 'true'

export interface ConfiguredGateway {
    gateway: PaymentGateway
    credentials: GatewayCredentials
    mode: 'test' | 'live'
    row: ProjectGatewayModel
}

const configured = (row: ProjectGatewayModel): ConfiguredGateway => {
    const credentials = JSON.parse(decrypt(row.credentials_enc)) as GatewayCredentials
    return { gateway: gatewayNamed(row.gateway), credentials, mode: row.mode, row }
}

export const projectGateways = async (projectId: number): Promise<ProjectGatewayModel[]> =>
    poolQuery("SELECT * FROM project_gateways WHERE project_id = ? AND status = 'active' ORDER BY is_default DESC, id", [projectId])

/**
 * The project's gateway to charge with: the one named, or its default (else its only one).
 * Throws 503 when none is set up, 403 for live keys while live payments are off.
 */
export const gatewayForCheckout = async (projectId: number, name?: string | null): Promise<ConfiguredGateway> => {
    // 422 E_UNKNOWN_GATEWAY for a name this service has no gateway for
    if (name) gatewayNamed(name)
    const rows = (await projectGateways(projectId)).filter(r => findGateway(r.gateway))
    const row = name ? rows.find(r => r.gateway === name) : rows[0]
    if (!row) {
        throw name
            ? { status: 422, message: `Gateway ${name} is not set up for this project`, error_code: 'E_GATEWAY_NOT_CONFIGURED' }
            : { status: 503, message: 'No payment gateway is set up for this project', error_code: 'E_GATEWAY_NOT_CONFIGURED' }
    }
    if (row.mode === 'live' && !liveAllowed()) {
        throw { status: 403, message: 'Live payments are turned off on this wallet server (ALLOW_LIVE_PAYMENTS)', error_code: 'E_LIVE_DISABLED' }
    }
    return configured(row)
}

/** The project's credentials for one gateway, or undefined (webhooks and reconciling use this) */
export const gatewayOfProject = async (projectId: number, name: string): Promise<ConfiguredGateway | undefined> => {
    const row = (await poolQuery('SELECT * FROM project_gateways WHERE project_id = ? AND gateway = ? LIMIT 1', [projectId, name]))[0] as ProjectGatewayModel | undefined
    if (!row || !findGateway(row.gateway)) return undefined
    return configured(row)
}

/** What a project may know about itself (never keys) */
export const publicProject = async (project: ProjectModel) => {
    const rows = await projectGateways(project.id)
    return {
        slug: project.slug,
        name: project.name,
        currency: project.currency,
        callback_url: project.callback_url,
        live_payments_allowed: liveAllowed(),
        gateways: rows.filter(r => findGateway(r.gateway)).map(r => {
            const g = gatewayNamed(r.gateway)
            return { gateway: r.gateway, label: g.label, mode: r.mode, test_mode: r.mode === 'test', is_default: !!r.is_default, min_amount: g.minAmount, currencies: g.currencies }
        }),
    }
}
