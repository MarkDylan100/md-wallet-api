import { Request, Response, NextFunction } from 'express'
import { validationResult } from 'express-validator'

/** Runs after express-validator chains; replies 422 with every failed field. */
export const validate = (req: Request, res: Response, next: NextFunction) => {
    const errors = validationResult(req)
    if (errors.isEmpty()) return next()

    const list = errors.array()
    const first = list[0] as { msg?: string, path?: string, param?: string }
    res.responser(422, {
        message: first?.msg && first.msg !== 'Invalid value' ? first.msg : `Invalid value for ${first?.path ?? first?.param ?? 'request'}`,
        error_code: 'E_VALIDATION',
        error: list,
    })
}
