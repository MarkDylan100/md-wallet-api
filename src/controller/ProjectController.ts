import { Router, Request, Response } from 'express'
import { publicProject } from '@/services/ProjectService'

export default () => {
    const api = Router()

    /** GET /v1/project → the calling project, its gateways (mode, minimum amount) and settings; never keys */
    api.get('/', async (req: Request, res: Response) => {
        res.responser(200, { data: await publicProject(req.project!) })
    })

    return api
}
