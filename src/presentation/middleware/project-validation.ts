import { NextFunction, Request, Response } from 'express';
import { check, validationResult, query } from 'express-validator';
import { IMiddlewareProjectValidation } from '../interfaces/middleware/project-validation';
import { PROJECTS_QC_STATES_MAX } from '../../domain/use-cases/project/get-projects-qc-states';
import { DATA_LICENSES } from '../../domain/entities/project';


// The path is joined to the import folder: a ".." segment would let it point anywhere on the server.
const isRelativeToImportFolder = (value: string): boolean => !value.split(/[\\/]/).includes('..')

export class MiddlewareProjectValidation implements IMiddlewareProjectValidation {
    rulesProjectRequestCreationModel = [
        // Root Folder Path Validation
        check('root_folder_path')
            .trim()
            .not().isEmpty().withMessage('Root Folder Path is required.')
            .bail()
            .custom(isRelativeToImportFolder).withMessage('Root Folder Path must stay inside the import folder.'),

        // Project Title Validation
        check('project_title')
            .trim()
            .not().isEmpty().withMessage('Project title is required.'),

        // Project acrony Validation
        check('project_acronym')
            .trim()
            .not().isEmpty().withMessage('Project acronym is required.'),

        // Project description Validation
        check('project_description').optional()
            .trim(),
        //.not().isEmpty().withMessage('Project description is required.'),

        // Project cruise Validation
        check('cruise')
            .trim()
            .not().isEmpty().withMessage('Cruise name is required.'),

        // Project ship Validation 
        check('ship').trim(),

        // Data owner name Validation
        check('data_owner_name')
            .trim()
            .not().isEmpty().withMessage('Data owner name is required.'),

        //  Data owner email Validation
        check('data_owner_email').exists().withMessage('Data owner email is required.')
            .trim()
            .normalizeEmail()
            .isEmail().withMessage('Data owner email must be a valid email address.')
            .bail(),

        // Operator name Validation
        check('operator_name')
            .trim()
            .not().isEmpty().withMessage('Operator name is required.'),

        // Operator email Validation
        check('operator_email').exists().withMessage('Operator email is required.')
            .trim()
            .normalizeEmail()
            .isEmail().withMessage('Operator email must be a valid email address.')
            .bail(),

        // Chief scientist name Validation
        check('chief_scientist_name')
            .trim()
            .not().isEmpty().withMessage('Chief scientist name is required.'),

        // Chief scientist email Validation
        check('chief_scientist_email').exists().withMessage('Chief scientist email is required.')
            .trim()
            .normalizeEmail()
            .isEmail().withMessage('Chief scientist email must be a valid email address.')
            .bail(),

        // Override depth offset Validation: null means no project override, each sample's offset applies
        check('override_depth_offset').optional({ values: 'null' })
            .isFloat().withMessage('Override depth offset must be a float value.'),

        // Enable descent filter Validation
        check('enable_descent_filter')
            .exists().withMessage('Enable descent filter is required.')
            .isBoolean().withMessage('Enable descent filter must be a boolean value.'),

        check('filtered_project').optional()
            .isBoolean().withMessage('Filtered project must be a boolean value.'),

        check('time_duration_check').optional()
            .isBoolean().withMessage('Time duration check must be a boolean value.'),

        check('ctd_check').optional()
            .isBoolean().withMessage('CTD check must be a boolean value.'),

        check('data_license').optional()
            .isIn([...DATA_LICENSES]).withMessage(`Data license must be one of ${DATA_LICENSES.join(', ')}.`),

        // Privacy duration Validation
        check('privacy_duration').default(2)
            .isInt({ min: 0 }).withMessage('Privacy duration must be a number and must be greater than 0.'),

        // Visible duration Validation 
        check('visible_duration').default(24)
            .isInt({ min: 0 }).withMessage('Visible duration must be a number and must be greater than 0.'),

        // Public duration Validation 
        check('public_duration').default(36)
            .isInt({ min: 0 }).withMessage('Public duration must be a number and must be greater than 0.'),

        // Instrument Validation 
        check('instrument_model')
            .exists().withMessage('Instrument model is required.')
            .isString()
            .isIn(['UVP5HD', 'UVP5SD', 'UVP5Z', 'UVP6LP', 'UVP6HF', 'UVP6MHP', 'UVP6MHF'])
            .withMessage("Instrument model must be a string included in the following list of instrument models: ['UVP5HD', 'UVP5SD', 'UVP5Z', 'UVP6LP', 'UVP6HF', 'UVP6MHP', 'UVP6MHF']"),
        // Serial number Validation
        check('serial_number').optional()
            .trim()
            .not().isEmpty().withMessage('Serial number is required.'),
        // Project contact Validation
        check('contact')
            .exists().withMessage('Contact is required.')
            .isObject().withMessage('Contact must be an object.')
            .bail()
            .custom((value: any) => {
                if (value.user_id === undefined) {
                    throw new Error('Contact user_id is required.');
                }
                return true;
            }),
        // Project members Validation 
        check('members')
            .exists().withMessage('Members are required.')
            .isArray().withMessage('Members must be an array.')
            .bail()
            .custom((value: any) => {
                if (value.length > 0) {
                    for (const member of value) {
                        if (member.user_id === undefined) {
                            throw new Error('Member user_id is required.');
                        }
                    }
                }
                return true;
            }),
        // Project managers Validation 
        check('managers')
            .exists().withMessage('Managers are required.')
            .isArray().withMessage('Managers must be an array.')
            .bail()
            .custom((value: any) => {
                if (value.length === 0) {
                    throw new Error('At least one user must be a manager');
                }
                for (const manager of value) {
                    if (manager.user_id === undefined) {
                        throw new Error('Manager user_id is required.');
                    }
                }
                return true;
            }),
        // ecotaxa_project_id Validation
        check('ecotaxa_project_id').optional({ nullable: true })
            .custom((value, { req }) => {
                if (req.body.new_ecotaxa_project === true && value !== null) {
                    throw new Error('Ecotaxa project ID must be null when new Ecotaxa project is true.');
                }
                if (value !== null && (!Number.isInteger(value) || value <= 0)) {
                    throw new Error('Ecotaxa project ID must be a number greater than 0 or null.');
                }
                return true;
            }),
        // ecotaxa_instance_id Validation
        check('ecotaxa_instance_id').optional({ nullable: true })
            .isInt({ min: 1 }).withMessage('Ecotaxa instance ID must be a number and must be greater than 0.')
            .default(null),
        // new_ecotaxa_project Validation
        check('new_ecotaxa_project').optional()
            .isBoolean().withMessage('New Ecotaxa project must be a boolean value.')
            .default(false),
        // ecotaxa_account_id Validation
        check('ecotaxa_account_id').optional({ nullable: true })
            .isInt({ min: 1 }).withMessage('Ecotaxa account ID must be a number and must be greater than 0.')
            .default(null),
        // Error Handling Middleware
        (req: Request, res: Response, next: NextFunction) => {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                // Centralized error handling for validation errors
                return res.status(422).json({ errors: errors.array() });
            }
            next();
        },
    ];

    rulesProjectUpdateModel = [
        // Root Folder Path Validation
        check('root_folder_path').optional()
            .trim()
            .not().isEmpty().withMessage('Root Folder Path value cannot be empty.')
            .bail()
            .custom(isRelativeToImportFolder).withMessage('Root Folder Path must stay inside the import folder.'),
        // Project Title Validation
        check('project_title').optional()
            .trim()
            .not().isEmpty().withMessage('Project title cannot be empty.'),
        // Project acrony Validation
        check('project_acronym').optional()
            .trim()
            .not().isEmpty().withMessage('Project acronym cannot be empty.'),
        // Project description Validation
        check('project_description').optional()
            .trim()
            .not().isEmpty().withMessage('Project description cannot be empty.'),
        // Project cruise Validation
        check('cruise').optional()
            .trim()
            .not().isEmpty().withMessage('Cruise name cannot be empty.'),

        // Project ship Validation 
        check('ship').optional().trim()
            .not().isEmpty().withMessage('Ship name cannot be empty.'),

        // Data owner name Validation
        check('data_owner_name').optional()
            .trim()
            .not().isEmpty().withMessage('Data owner name cannot be empty.'),

        //  Data owner email Validation
        check('data_owner_email').optional()
            .trim()
            .normalizeEmail()
            .isEmail().withMessage('Data owner email must be a valid email address.')
            .bail(),

        // Operator name Validation
        check('operator_name').optional()
            .trim(),
        // Operator email Validation
        check('operator_email').optional()
            .trim()
            .normalizeEmail()
            .isEmail().withMessage('Operator email must be a valid email address.')
            .bail(),

        // Chief scientist name Validation
        check('chief_scientist_name').optional()
            .trim()
            .not().isEmpty().withMessage('Chief scientist name cannot be empty.'),

        // Chief scientist email Validation
        check('chief_scientist_email').optional()
            .trim()
            .normalizeEmail()
            .isEmail().withMessage('Chief scientist email must be a valid email address.')
            .bail(),

        // Override depth offset Validation: null means no project override, each sample's offset applies
        check('override_depth_offset').optional({ values: 'null' })
            .isFloat().withMessage('Override depth offset must be a float value.'),

        // Enable descent filter Validation
        check('enable_descent_filter').optional()
            .isBoolean().withMessage('Enable descent filter must be a boolean value.'),

        check('filtered_project').optional()
            .isBoolean().withMessage('Filtered project must be a boolean value.'),

        check('time_duration_check').optional()
            .isBoolean().withMessage('Time duration check must be a boolean value.'),

        check('ctd_check').optional()
            .isBoolean().withMessage('CTD check must be a boolean value.'),

        check('data_license').optional()
            .isIn([...DATA_LICENSES]).withMessage(`Data license must be one of ${DATA_LICENSES.join(', ')}.`),

        // Privacy duration Validation
        check('privacy_duration').optional()
            .isInt({ min: 0 }).withMessage('Privacy duration must be a number and must be greater than 0.'),

        // Visible duration Validation 
        check('visible_duration').optional()
            .isInt({ min: 0 }).withMessage('Visible duration must be a number and must be greater than 0.'),

        // Public duration Validation 
        check('public_duration').optional()
            .isInt({ min: 0 }).withMessage('Public duration must be a number and must be greater than 0.'),

        // Instrument Validation 
        check('instrument_model').optional()
            .isString()
            .isIn(['UVP5HD', 'UVP5SD', 'UVP5Z', 'UVP5Z', 'UVP6LP', 'UVP6HF', 'UVP6MHP', 'UVP6MHF'])
            .withMessage("Instrument model must be a string included in the following list of instrument models: ['UVP5HD', 'UVP5SD', 'UVP5Z', 'UVP6LP', 'UVP6HF', 'UVP6MHP', 'UVP6MHF']"),

        // Serial number Validation,
        check('serial_number').optional()
            .trim()
            .not().isEmpty().withMessage('Serial number cannot be empty.'),
        // Project Creation Date Validation
        check('project_creation_utc_date_time')
            .isEmpty().withMessage('Project creation date cannot be set manually.'),
        // ecotaxa_project_id Validation
        check('ecotaxa_project_id').optional({ nullable: true })
            .custom((value, { req }) => {
                if (req.body.new_ecotaxa_project === true && value !== null) {
                    throw new Error('Ecotaxa project ID must be null when new Ecotaxa project is true.');
                }
                if (value !== null && (!Number.isInteger(value) || value <= 0)) {
                    throw new Error('Ecotaxa project ID must be a number greater than 0 or null.');
                }
                return true;
            }),
        // ecotaxa_instance_id Validation
        check('ecotaxa_instance_id').optional({ nullable: true })
            .isInt({ min: 1 }).withMessage('Ecotaxa instance ID must be a number and must be greater than 0.'),
        // new_ecotaxa_project Validation
        check('new_ecotaxa_project').optional()
            .isBoolean().withMessage('New Ecotaxa project must be a boolean value.'),
        // ecotaxa_account_id Validation
        check('ecotaxa_account_id').optional({ nullable: true })
            .isInt({ min: 1 }).withMessage('Ecotaxa account ID must be a number and must be greater than 0.'),
        // Error Handling Middleware
        (req: Request, res: Response, next: NextFunction) => {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                // Centralized error handling for validation errors
                return res.status(422).json({ errors: errors.array() });
            }
            next();
        },
    ]

    rulesGetProjects = [
        query('page').default(1)
            .isInt({ min: 1 }).withMessage('Page must be a number and must be greater than 0.'),
        query('limit').default(10)
            .isInt({ min: 1 }).withMessage('Limit must be a number and must be greater than 0.'),
        query('sort_by').default("asc(project_id)"),
        // DO NOT WORK .isString().withMessage('Sort_by must be a string formatted as follow : desc(field1),asc(field2),desc(field3),...'),
        // Error Handling Middleware
        (req: Request, res: Response, next: NextFunction) => {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                // Centralized error handling for validation errors
                return res.status(422).json({ errors: errors.array() });
            }
            next();
        },
    ];

    rulesProjectBackup = [
        check("skip_already_imported").default(true)
            .isIn([true, false]).withMessage('Skip already imported must be a boolean true or false value.'),
        // Error Handling Middleware
        (req: Request, res: Response, next: NextFunction) => {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                // Centralized error handling for validation errors
                return res.status(422).json({ errors: errors.array() });
            }
            next();
        },
    ]

    rulesProjectBackupFromImport = [
        check("backup_project").default(false)
            .isIn([true, false]).withMessage('Backup project must be a boolean true or false value.'),
        check("backup_project_skip_already_imported").default(true)
            .isIn([true, false]).withMessage('Backup project, skip already imported must be a boolean true or false value.'),
        check("samples")
            .exists().withMessage('Samples are required.')
            .isArray().withMessage('Samples must be an array.'),
        check("validated_samples").optional()
            .isArray().withMessage('validated_samples must be an array.'),
        check("validated_samples.*")
            .isString().withMessage('Each validated sample name must be a string.'),
        // Error Handling Middleware
        (req: Request, res: Response, next: NextFunction) => {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                // Centralized error handling for validation errors
                return res.status(422).json({ errors: errors.array() });
            }
            next();
        },
    ]

    rulesProjectsQcStates = [
        check("project_ids")
            .exists().withMessage('project_ids is required.').bail()
            .isArray({ max: PROJECTS_QC_STATES_MAX }).withMessage(`project_ids must be an array of at most ${PROJECTS_QC_STATES_MAX} project ids.`),
        check("project_ids.*")
            .isInt({ gt: 0 }).withMessage('project_ids must contain positive integers.').bail()
            .toInt(),
        // Error Handling Middleware
        (req: Request, res: Response, next: NextFunction) => {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                // Centralized error handling for validation errors
                return res.status(422).json({ errors: errors.array() });
            }
            next();
        },
    ]
}
