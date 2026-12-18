import request from "supertest";
import server from '../../../src/server'

import UserRouter from '../../../src/presentation/routers/user-router'

import { UserResponseModel, UserRequestCreationModel } from "../../../src/domain/entities/user";

import { CreateUserUseCase } from "../../../src/domain/interfaces/use-cases/user/create-user";
import { UpdateUserUseCase } from "../../../src/domain/interfaces/use-cases/user/update-user";
import { ValidUserUseCase } from "../../../src/domain/interfaces/use-cases/user/valid-user";
import { DeleteUserUseCase } from "../../../src/domain/interfaces/use-cases/user/delete-user";
import { SearchUsersUseCase } from "../../../src/domain/interfaces/use-cases/user/search-user";
import { LoginEcotaxaAccountUseCase } from "../../../src/domain/interfaces/use-cases/ecotaxa_account/login-ecotaxa_account";
import { LogoutEcotaxaAccountUseCase } from "../../../src/domain/interfaces/use-cases/ecotaxa_account/logout-ecotaxa_account";
import { SearchEcotaxaAccountsUseCase } from "../../../src/domain/interfaces/use-cases/ecotaxa_account/search-ecotaxa_account";
import { ListOrganisationsUseCase } from "../../../src/domain/interfaces/use-cases/user/list-organisations";

import { IMiddlewareUserValidation } from "../../../src/presentation/interfaces/middleware/user-validation";
import { MiddlewareUserValidation } from "../../../src/presentation/middleware/user-validation";

import { CountriesAdapter } from "../../../src/infra/countries/country";
import { SearchInfo } from "../../../src/domain/entities/search";

import { MockCreateUserUseCase, MockMigrateUsersUseCase, MockResendMigrationEmailsUseCase, MockDeleteUserUseCase, MockListOrganisationsUseCase, MockLoginEcotaxaAccountUseCase, MockLogoutEcotaxaAccountUseCase, MockMiddlewareAuth, MockSearchEcotaxaAccountsUseCase, MockSearchUsersUseCase, MockUpdateUserUseCase, MockValidUserUseCase, MockListEcotaxaAccountProjectsUseCase, MockRefreshEcotaxaAccountUseCase, MockSuggestRorOrganisationsUseCase } from "../../mocks/user-mock";
import { MigrateUsersUseCase } from "../../../src/domain/interfaces/use-cases/user/migrate-users";
import { ResendMigrationEmailsUseCase } from "../../../src/domain/interfaces/use-cases/user/resend-migration-emails";
import { MiddlewareAuthValidation } from "../../../src/presentation/middleware/auth-validation";
import { IMiddlewareAuthValidation } from "../../../src/presentation/interfaces/middleware/auth-validation";
import { public_ecotaxa_account_response_model } from "../../entities/user";

describe("User Router", () => {
    let countriesAdapter: CountriesAdapter
    let mockMiddlewareAuth: MockMiddlewareAuth;
    let middlewareUserValidation: IMiddlewareUserValidation;
    let middlewareAuthValidation: IMiddlewareAuthValidation;
    let mockCreateUserUseCase: CreateUserUseCase;
    let mockMigrateUsersUseCase: MigrateUsersUseCase;
    let mockResendMigrationEmailsUseCase: ResendMigrationEmailsUseCase;
    let mockUpdateUserUseCase: UpdateUserUseCase;
    let mockValidUserUseCase: ValidUserUseCase;
    let mockDeleteUserUseCase: DeleteUserUseCase;
    let mockSearchUsersUseCase: SearchUsersUseCase;
    let mockLoginEcotaxaAccountUseCase: LoginEcotaxaAccountUseCase;
    let mockLogoutEcotaxaAccountUseCase: LogoutEcotaxaAccountUseCase;
    let mockSearchEcotaxaAccountsUseCase: SearchEcotaxaAccountsUseCase;
    let mockListOrganisationsUseCase: ListOrganisationsUseCase;
    let mockListEcotaxaAccountProjectsUseCase: MockListEcotaxaAccountProjectsUseCase;
    const mockSuggestRorOrganisationsUseCase = new MockSuggestRorOrganisationsUseCase();

    beforeAll(() => {
        mockMiddlewareAuth = new MockMiddlewareAuth()
        countriesAdapter = new CountriesAdapter()
        middlewareUserValidation = new MiddlewareUserValidation(countriesAdapter)
        middlewareAuthValidation = new MiddlewareAuthValidation()
        mockCreateUserUseCase = new MockCreateUserUseCase()
        mockMigrateUsersUseCase = new MockMigrateUsersUseCase()
        mockResendMigrationEmailsUseCase = new MockResendMigrationEmailsUseCase()
        mockUpdateUserUseCase = new MockUpdateUserUseCase()
        mockValidUserUseCase = new MockValidUserUseCase()
        mockDeleteUserUseCase = new MockDeleteUserUseCase()
        mockSearchUsersUseCase = new MockSearchUsersUseCase()
        mockLoginEcotaxaAccountUseCase = new MockLoginEcotaxaAccountUseCase()
        mockLogoutEcotaxaAccountUseCase = new MockLogoutEcotaxaAccountUseCase()
        mockSearchEcotaxaAccountsUseCase = new MockSearchEcotaxaAccountsUseCase()
        mockListOrganisationsUseCase = new MockListOrganisationsUseCase()
        mockListEcotaxaAccountProjectsUseCase = new MockListEcotaxaAccountProjectsUseCase()

        server.use("/users", UserRouter(mockMiddlewareAuth, middlewareUserValidation, middlewareAuthValidation, mockCreateUserUseCase, mockMigrateUsersUseCase, mockResendMigrationEmailsUseCase, mockUpdateUserUseCase, mockValidUserUseCase, mockDeleteUserUseCase, mockLoginEcotaxaAccountUseCase, mockLogoutEcotaxaAccountUseCase, mockSearchUsersUseCase, mockSearchEcotaxaAccountsUseCase, mockListOrganisationsUseCase, mockListEcotaxaAccountProjectsUseCase, new MockRefreshEcotaxaAccountUseCase(), mockSuggestRorOrganisationsUseCase))
    })

    beforeEach(() => {
        jest.clearAllMocks();
    })

    describe("Test user router create user validation", () => {
        test("Create user all params are valid", async () => {
            const InputData: UserRequestCreationModel = {
                last_name: "Smith",
                first_name: "John",
                email: "john@gmail.com",
                password: "Test123!",
                organisation: "LOV",
                country: "FR",
                user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua."
            }

            const OutputData = { message: "User sucessfully created." }
            jest.spyOn(mockCreateUserUseCase, "execute").mockImplementation(() => Promise.resolve())

            const response = await request(server).post("/users").send(InputData)

            expect(response.status).toBe(201)
            expect(mockCreateUserUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(OutputData)
        });

        test("Sanitize email and organisation", async () => {
            const InputData: UserRequestCreationModel = {
                last_name: "Smith",
                first_name: "John",
                email: "John@gmail.com",
                password: "Test123!",
                organisation: "LOV ",
                country: "FR",
                user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua."
            }
            const sanitizedInputData: UserRequestCreationModel = {
                last_name: "Smith",
                first_name: "John",
                email: "john@gmail.com",
                password: "Test123!",
                organisation: "LOV",
                country: "FR",
                user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua."
            }

            const OutputData = { message: "User sucessfully created." }
            jest.spyOn(mockCreateUserUseCase, "execute").mockImplementation(() => Promise.resolve())

            const response = await request(server).post("/users").send(InputData)

            expect(response.status).toBe(201)
            expect(mockCreateUserUseCase.execute).toBeCalledWith(sanitizedInputData)
            expect(mockCreateUserUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(OutputData)
        });

        test("Unvalid country code", async () => {
            const InputData: UserRequestCreationModel = {
                last_name: "Smith",
                first_name: "John",
                email: "John@gmail.com",
                password: "Test123!",
                organisation: "LOV ",
                country: "FR56GG",
                user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua."
            }

            const OutputData = {
                "errors": [
                    {
                        "location": "body",
                        "msg": "Invalid country. Please select from the list.",
                        "path": "country",
                        "type": "field",
                        "value": "FR56GG",
                    },
                ]
            }
            jest.spyOn(mockCreateUserUseCase, "execute").mockImplementation(() => { throw new Error() })

            const response = await request(server).post("/users").send(InputData)

            expect(response.status).toBe(422)
            expect(mockCreateUserUseCase.execute).not.toBeCalled()
            expect(response.body).toStrictEqual(OutputData)
        });

        test("Missing first and last name", async () => {
            const InputData = {
                email: "John@gmail.com",
                password: "Test123!",
                organisation: "LOV ",
                country: "FR56GG",
                user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua."
            }

            const OutputData = {
                "errors": [
                    {
                        "location": "body",
                        "msg": "First name is required.",
                        "path": "first_name",
                        "type": "field",
                        "value": "",
                    },
                    {
                        "location": "body",
                        "msg": "Last name is required.",
                        "path": "last_name",
                        "type": "field",
                        "value": "",
                    },
                    {
                        "location": "body",
                        "msg": "Invalid country. Please select from the list.",
                        "path": "country",
                        "type": "field",
                        "value": "FR56GG",
                    }
                ]
            }
            jest.spyOn(mockCreateUserUseCase, "execute").mockImplementation(() => { throw new Error() })

            const response = await request(server).post("/users").send(InputData)

            expect(response.status).toBe(422)
            expect(mockCreateUserUseCase.execute).not.toBeCalled()
            expect(response.body).toStrictEqual(OutputData)
        });

    })

    describe("Test user router update user validation", () => {
        test("update user all params are valid", async () => {
            const user_to_update = {
                last_name: "Smith",
                first_name: "John",
                country: "FR"
            }
            const OutputData: UserResponseModel = {
                user_id: 1,
                last_name: "Smith",
                first_name: "John",
                email: "john@gmail.com",
                is_admin: false,
                valid_email: true,
                organisation: "LOV",
                country: "France",
                user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
                user_creation_utc_date_time: '2023-08-01 10:30:00'
            }
            jest.spyOn(mockUpdateUserUseCase, "execute").mockImplementation(() => Promise.resolve(OutputData))
            const response = await request(server).patch("/users/1").send(user_to_update)

            expect(response.body).toStrictEqual(OutputData)
            expect(mockUpdateUserUseCase.execute).toBeCalledTimes(1)
            expect(response.status).toBe(200)
        });

        test("Sanitize last_name and first_name", async () => {
            const user_to_update = {
                last_name: " Smith",
                first_name: " John "
            }
            const sanitizedInputData = {
                first_name: "John",
                last_name: "Smith",
                user_id: "1"
            }
            const OutputData: UserResponseModel = {
                user_id: 1,
                last_name: "Smith",
                first_name: "John",
                email: "john@gmail.com",
                is_admin: false,
                valid_email: true,
                organisation: "LOV",
                country: "France",
                user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
                user_creation_utc_date_time: '2023-08-01 10:30:00'
            }
            jest.spyOn(mockUpdateUserUseCase, "execute").mockImplementation(() => Promise.resolve(OutputData))
            const response = await request(server).patch("/users/1").send(user_to_update)
            expect(response.status).toBe(200)
            expect(mockUpdateUserUseCase.execute).toBeCalledWith(undefined, sanitizedInputData)
            expect(response.body).toStrictEqual(OutputData)
        });
        test("update user invalid country", async () => {
            const user_to_update = {
                country: "FR56GG",
            }
            const OutputData = {
                errors: [
                    {
                        type: 'field',
                        value: 'FR56GG',
                        msg: 'Invalid country. Please select from the list.',
                        path: 'country',
                        location: 'body'
                    }
                ]
            }
            jest.spyOn(mockUpdateUserUseCase, "execute").mockImplementation(() => { throw new Error() })
            const response = await request(server).patch("/users/1").send(user_to_update)

            expect(response.status).toBe(422)
            expect(mockCreateUserUseCase.execute).not.toBeCalled()
            console.log(response.body)
            expect(response.body).toStrictEqual(OutputData)
        });
    })
    describe("Test user router rules GetUsers", () => {
        test("Get users all params are valid", async () => {
            const OutputData: { users: UserResponseModel[], search_info: SearchInfo } = {
                users: [
                    {
                        user_id: 1,
                        last_name: "Smith",
                        first_name: "John",
                        email: "john@gmail.com",
                        is_admin: false,
                        valid_email: true,
                        organisation: "LOV",
                        country: "France",
                        user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
                        user_creation_utc_date_time: '2023-08-01 10:30:00'
                    }],
                search_info: { limit: 10, page: 1, pages: 1, total: 1, total_on_page: 1 }

            }
            const options = {
                page: 1,
                limit: 10,
                sort_by: "asc(user_id)"
            }
            jest.spyOn(mockSearchUsersUseCase, "execute").mockImplementation(() => Promise.resolve(OutputData))
            const response = await request(server).get("/users").query(options)

            expect(response.status).toBe(200)
            expect(response.body).toStrictEqual(OutputData)
            expect(mockSearchUsersUseCase.execute).toBeCalledTimes(1)
        });

        test("Get users with invalid page", async () => {
            const options = {
                page: "a",
                limit: 10,
                sort_by: "asc(user_id)"
            }
            const OutputData = {
                "errors": [
                    {
                        "location": "query",
                        "msg": "Page must be a number and must be greater than 0.",
                        "path": "page",
                        "type": "field",
                        "value": "a"
                    }
                ]
            }
            jest.spyOn(mockSearchUsersUseCase, "execute").mockImplementation(() => { throw new Error() })
            const response = await request(server).get("/users").query(options)

            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(OutputData)
            expect(mockSearchUsersUseCase.execute).not.toBeCalled()
        });

        test("Get users with invalid limit", async () => {
            const options = {
                page: 1,
                limit: "a",
                sort_by: "asc(user_id)"
            }
            const OutputData = {
                "errors": [
                    {
                        "location": "query",
                        "msg": "Limit must be a number and must be greater than 0.",
                        "path": "limit",
                        "type": "field",
                        "value": "a"
                    }
                ]
            }
            jest.spyOn(mockSearchUsersUseCase, "execute").mockImplementation(() => { throw new Error() })
            const response = await request(server).get("/users").query(options)

            expect(response.status).toBe(422)
            expect(response.body).toStrictEqual(OutputData)
            expect(mockSearchUsersUseCase.execute).not.toBeCalled()
        });

        test("get user with default params", async () => {
            const OutputData: { users: UserResponseModel[], search_info: SearchInfo } = {
                users: [
                    {
                        user_id: 1,
                        last_name: "Smith",
                        first_name: "John",
                        email: "john@gmail.com",
                        is_admin: false,
                        valid_email: true,
                        organisation: "LOV",
                        country: "France",
                        user_planned_usage: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
                        user_creation_utc_date_time: '2023-08-01 10:30:00'
                    }],
                search_info: { limit: 10, page: 1, pages: 1, total: 1, total_on_page: 1 }

            }
            jest.spyOn(mockSearchUsersUseCase, "execute").mockImplementation(() => Promise.resolve(OutputData))
            const response = await request(server).get("/users")

            expect(response.status).toBe(200)
            expect(response.body).toStrictEqual(OutputData)
            expect(mockSearchUsersUseCase.execute).toBeCalledTimes(1)

        });

    });
    describe("Test user router logout ecotaxa account", () => {
        test("Logout ecotaxa account all params are valid", async () => {
            const OutputData = { message: "You have been logged out from ecotaxa account" }
            jest.spyOn(mockLogoutEcotaxaAccountUseCase, "execute").mockImplementation(() => Promise.resolve())

            const response = await request(server).delete("/users/1/ecotaxa_account/1")

            expect(response.status).toBe(200)
            expect(mockLogoutEcotaxaAccountUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(OutputData)
        });
        test("Logout ecotaxa account with invalid user_id and invalid ecotaxa_account_id", async () => {
            const OutputData = {
                "errors":
                    [
                        {
                            location: "params",
                            msg: "Ecopart user id must be a number.",
                            path: "user_id",
                            type: "field",
                            value: "tutu",
                        },
                        {
                            location: "params",
                            msg: "Ecotaxa account id must be a number.",
                            path: "ecotaxa_account_id",
                            type: "field",
                            value: "toto",
                        },
                    ]
            }
            jest.spyOn(mockLogoutEcotaxaAccountUseCase, "execute").mockImplementation(() => Promise.resolve())

            const response = await request(server).delete("/users/tutu/ecotaxa_account/toto")

            expect(response.status).toBe(422)
            expect(mockLogoutEcotaxaAccountUseCase.execute).toBeCalledTimes(0)
            expect(response.body).toStrictEqual(OutputData)
        });
    });
    describe("Test user router list ecotaxa account projects", () => {
        test("a known instrument model, or none, reaches the use case", async () => {
            jest.spyOn(mockListEcotaxaAccountProjectsUseCase, "execute").mockImplementation(() => Promise.resolve([]))

            expect((await request(server).get("/users/1/ecotaxa_account/3/projects?instrument_model=UVP6LP")).status).toBe(200)
            expect((await request(server).get("/users/1/ecotaxa_account/3/projects?instrument_model=")).status).toBe(200)
            expect((await request(server).get("/users/1/ecotaxa_account/3/projects")).status).toBe(200)
            // The arguments after the token (this file's auth mock sets none).
            const calls = (mockListEcotaxaAccountProjectsUseCase.execute as jest.Mock).mock.calls.map((call) => call.slice(1))
            expect(calls).toEqual([[1, 3, "UVP6LP"], [1, 3, undefined], [1, 3, undefined]])
        });
        test.each([
            ["an unknown instrument model", "/users/1/ecotaxa_account/3/projects?instrument_model=UVP7", "instrument_model"],
            ["an instrument model given twice", "/users/1/ecotaxa_account/3/projects?instrument_model=UVP6LP&instrument_model=UVP5HD", "instrument_model"],
            ["an ecotaxa account id that is not a number", "/users/1/ecotaxa_account/toto/projects", "ecotaxa_account_id"],
            ["a user id that is not a number", "/users/tutu/ecotaxa_account/3/projects", "user_id"],
        ])("%s : ko 422", async (_, url, path) => {
            jest.spyOn(mockListEcotaxaAccountProjectsUseCase, "execute").mockImplementation(() => Promise.resolve([]))

            const response = await request(server).get(url)

            expect(response.status).toBe(422)
            expect(response.body.errors.map((error: { path: string }) => error.path)).toEqual([path])
            expect(mockListEcotaxaAccountProjectsUseCase.execute).toBeCalledTimes(0)
        });
    });
    describe("Test user router ROR suggestions of the organisation fields", () => {
        test("the trimmed text is searched, without login : ok 200", async () => {
            const villefranche = { ror_id: "05r5y6641", name: "Laboratoire d’Océanographie de Villefranche", country_name: "France", city: "Villefranche-sur-Mer" }
            jest.spyOn(mockSuggestRorOrganisationsUseCase, "execute").mockResolvedValue([villefranche])

            const response = await request(server).get("/users/organisations/ror?name=%20villefranche%20")

            expect(response.status).toBe(200)
            expect(response.body).toEqual([villefranche])
            expect(mockSuggestRorOrganisationsUseCase.execute).toBeCalledWith("villefranche")
        });
        test.each([
            ["no name", "/users/organisations/ror"],
            ["a name shorter than 3 characters once trimmed", "/users/organisations/ror?name=%20ab%20"],
        ])("%s : ko 422", async (_, url) => {
            jest.spyOn(mockSuggestRorOrganisationsUseCase, "execute").mockResolvedValue([])

            const response = await request(server).get(url)

            expect(response.status).toBe(422)
            expect(mockSuggestRorOrganisationsUseCase.execute).toBeCalledTimes(0)
        });
        test("ROR down : ko 502", async () => {
            jest.spyOn(mockSuggestRorOrganisationsUseCase, "execute").mockRejectedValue(new Error("ROR cannot be reached"))

            const response = await request(server).get("/users/organisations/ror?name=villefranche")

            expect(response.status).toBe(502)
            expect(response.body).toEqual({ errors: ["ROR cannot be reached"] })
        });
        test("another error : ko 500", async () => {
            jest.spyOn(mockSuggestRorOrganisationsUseCase, "execute").mockRejectedValue(new Error("boom"))

            const response = await request(server).get("/users/organisations/ror?name=villefranche")

            expect(response.status).toBe(500)
            expect(response.body).toEqual({ errors: ["Cannot search ROR organisations"] })
        });
    });
    describe("Test auth rulesAuthEcoTaxaAccountCredentialsModel", () => {
        test("login and all params are valid", async () => {
            const InputData = {
                ecotaxa_user_login: "lena@gmail.com",
                ecotaxa_user_password: "lena123.",
                ecotaxa_instance_id: 1,
            }
            const OutputData = public_ecotaxa_account_response_model
            jest.spyOn(mockLoginEcotaxaAccountUseCase, "execute").mockImplementation(() => Promise.resolve(OutputData))
            const response = await request(server).post("/users/1/ecotaxa_account").send(InputData)
            expect(response.status).toBe(200)
            expect(mockLoginEcotaxaAccountUseCase.execute).toBeCalledTimes(1)
            expect(response.body).toStrictEqual(OutputData)
        });
        test("login with invalid params", async () => {
            const InputData = {
                ecotaxa_user_login: "notanemail",
                ecotaxa_instance_id: "toto",
            }
            const OutputData = {
                errors: [

                    {
                        location: "body",
                        msg: "Invalid ecotaxa_user_login",
                        path: "ecotaxa_user_login",
                        type: "field",
                        value: "notanemail",
                    }, {
                        location: "body",
                        msg: "Invalid ecotaxa_user_password",
                        path: "ecotaxa_user_password",
                        type: "field",
                    },
                    {
                        location: "body",
                        msg: "Invalid ecotaxa instance id",
                        path: "ecotaxa_instance_id",
                        type: "field",
                        value: "toto",
                    },
                ]
            }
            jest.spyOn(mockLoginEcotaxaAccountUseCase, "execute")
            const response = await request(server).post("/users/1/ecotaxa_account").send(InputData)
            expect(response.status).toBe(422)
            expect(mockLoginEcotaxaAccountUseCase.execute).toBeCalledTimes(0)
            expect(response.body).toStrictEqual(OutputData)
        });
    });

})
