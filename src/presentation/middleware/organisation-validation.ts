import { NextFunction, Request, Response } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import { rorIdFrom } from '../../domain/utils/organisation-name';

export interface IMiddlewareOrganisationValidation {
    rulesSearchOrganisations: any[];
    rulesSearchEdmoOrganisations: any[];
    rulesSearchRorOrganisations: any[];
    rulesUpdateOrganisation: any[];
    rulesMergeOrganisations: any[];
    rulesDeleteOrganisation: any[];
}

const reportErrors = (req: Request, res: Response, next: NextFunction) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(422).json({ errors: errors.array() });
    }
    next();
};

const organisationIdParam = () => param('organisation_id')
    .isInt({ gt: 0 }).withMessage('Organisation id must be a positive integer.').bail()
    .toInt();

export class MiddlewareOrganisationValidation implements IMiddlewareOrganisationValidation {
    rulesSearchOrganisations = [
        query('page').default(1)
            .isInt({ min: 1 }).withMessage('Page must be a number and must be greater than 0.'),
        query('limit').default(10)
            .isInt({ min: 1 }).withMessage('Limit must be a number and must be greater than 0.'),
        query('sort_by').default("asc(organisation_name)"),
        reportErrors,
    ];

    rulesSearchEdmoOrganisations = [
        query('name')
            .isString().withMessage('name is required.').bail()
            .trim()
            .custom((value: string) => /^\d{1,9}$/.test(value) || (value.length >= 3 && value.length <= 200))
            .withMessage('name must have 3 to 200 characters, or be an EDMO id.'),
        reportErrors,
    ];

    rulesSearchRorOrganisations = [
        query('name')
            .isString().withMessage('name is required.').bail()
            .trim()
            .isLength({ min: 3, max: 200 }).withMessage('name must have 3 to 200 characters, or be a ROR id.'),
        reportErrors,
    ];

    rulesUpdateOrganisation = [
        organisationIdParam(),
        body('organisation_name').optional()
            .isString().withMessage('organisation_name must be a string.').bail()
            .trim()
            .notEmpty().withMessage('organisation_name cannot be empty.')
            .isLength({ max: 512 }).withMessage('organisation_name must have at most 512 characters.'),
        // null removes the EDMO id
        body('organisation_edmo_id').optional({ values: 'undefined' })
            .custom((value: unknown) => value === null || (Number.isInteger(value) && (value as number) > 0))
            .withMessage('organisation_edmo_id must be a positive integer or null.'),
        // null removes the ROR id; the id or its https://ror.org/ URL
        body('organisation_ror_id').optional({ values: 'undefined' })
            .custom((value: unknown) => value === null || (typeof value === "string" && rorIdFrom(value) !== null))
            .withMessage('organisation_ror_id must be a ROR id (e.g. 05r5y6641) or null.'),
        body()
            .custom((value: any) => value && (value.organisation_name !== undefined || value.organisation_edmo_id !== undefined || value.organisation_ror_id !== undefined))
            .withMessage('Nothing to update: send organisation_name, organisation_edmo_id and/or organisation_ror_id.'),
        reportErrors,
    ];

    rulesMergeOrganisations = [
        organisationIdParam(),
        body('organisation_ids')
            .isArray({ min: 1 }).withMessage('organisation_ids must be a non-empty array.'),
        body('organisation_ids.*')
            .isInt({ gt: 0 }).withMessage('organisation_ids must contain positive integers.').bail()
            .toInt(),
        reportErrors,
    ];

    rulesDeleteOrganisation = [
        organisationIdParam(),
        reportErrors,
    ];
}
