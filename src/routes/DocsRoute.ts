import express from 'express'
import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import swaggerUi from 'swagger-ui-express'

/**
 * OpenAPI docs of one area (/<area>/docs), from docs/<area>.yaml at the project root
 * (two levels above src|build/routes).
 */
export const docsRoute = (area: string, title: string) => {
    const specPath = path.join(__dirname, '..', '..', 'docs', `${area}.yaml`)
    const loadSpec = () => yaml.load(fs.readFileSync(specPath, 'utf8')) as swaggerUi.JsonObject

    const router = express.Router()

    // Raw spec, for client generators / Postman import
    router.get('/openapi.json', (req, res) => {
        res.json(loadSpec())
    })

    router.get('/openapi.yaml', (req, res) => {
        res.type('application/yaml').sendFile(specPath)
    })

    // Swagger UI. The spec is re-read on every page load so edits to the yaml show up without a restart.
    router.use('/', swaggerUi.serve, (req: express.Request, res: express.Response, next: express.NextFunction) => {
        swaggerUi.setup(loadSpec(), {
            customSiteTitle: title,
            swaggerOptions: { persistAuthorization: true },
        })(req, res, next)
    })

    return router
}

export default docsRoute
