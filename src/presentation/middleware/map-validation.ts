import { NextFunction, Request, Response } from 'express';
import { param, query, validationResult } from 'express-validator';

export interface IMiddlewareMapValidation {
    rulesGetLandTileCells: any[];
}

export class MiddlewareMapValidation implements IMiddlewareMapValidation {
    rulesGetLandTileCells = [
        param('level').isInt({ min: 0 }).withMessage('level must be an integer, 0 or more.').toInt(),
        ...['x_min', 'x_max', 'y_min', 'y_max'].map(name =>
            query(name).exists().withMessage(`${name} is required.`).bail()
                .isInt({ min: 0 }).withMessage(`${name} must be an integer, 0 or more.`).toInt()),
        (req: Request, res: Response, next: NextFunction) => {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                return res.status(422).json({ errors: errors.array() });
            }
            next();
        },
    ];
}
