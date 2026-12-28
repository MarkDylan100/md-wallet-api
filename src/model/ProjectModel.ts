interface ProjectModel {
    id: number
    slug: string
    name: string
    api_key_hash: string
    api_key_hint: string
    callback_url: string | null
    callback_secret_enc: string
    currency: string
    status: 'active' | 'disabled'
    created_at: string
    updated_at: string
}

export interface ProjectGatewayModel {
    id: number
    project_id: number
    gateway: string
    mode: 'test' | 'live'
    credentials_enc: string
    is_default: number
    status: 'active' | 'disabled'
    created_at: string
    updated_at: string
}

export default ProjectModel
