import PaginationInterface from '@/interface/PaginationInterface'
import { SQLCustomized } from '@/middleware/sqlConnMiddleware'
import { ResponserParams } from '@/middleware/customized'
import ProjectModel from '@/model/ProjectModel'

declare global {
    namespace Express {
        interface Request {
            pagination: PaginationInterface
            sql?: SQLCustomized
            rawBody?: Buffer
            /** The project whose API key signed this request (projectAuthMiddleware) */
            project?: ProjectModel
        }

        interface Response {
            responser: (status: number, options: ResponserParams) => void
            totalItems?: number
        }
    }
}
