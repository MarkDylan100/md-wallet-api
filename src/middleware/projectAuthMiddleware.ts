import { Request, Response, NextFunction } from 'express'
import { projectByApiKey } from '@/services/ProjectService'

/**
 * Every /v1 route: the caller is a project's backend, identified by its API key in
 * `Authorization: Bearer mdw_...` (or `X-Api-Key`). Sets req.project. Apps never call this
 * service directly; the project checks its own users first.
 */
const projectAuthMiddleware = async (req: Request, res: Response, next: NextFunction) => {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ')
    const apiKey = scheme?.toLowerCase() === 'bearer' && token ? token : req.header('x-api-key')
    if (!apiKey) throw { status: 401, message: 'API key required', error_code: 'E_NO_API_KEY' }
    const project = await projectByApiKey(apiKey.trim())
    if (!project) throw { status: 401, message: 'Invalid API key', error_code: 'E_INVALID_API_KEY' }
    req.project = project
    next()
}

export default projectAuthMiddleware
