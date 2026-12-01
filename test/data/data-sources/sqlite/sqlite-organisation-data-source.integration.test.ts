// The organisation referential and the users' organisation, on a migrated in-memory database:
// resolution of the typed names, search with user counts, rename, merge, delete.
import sqlite3 from 'sqlite3'
import path from 'path'
import { MigrationManager } from '../../../../src/data/migrations/migration-manager'
import { SQLiteUserDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-user-data-source'
import { SQLiteOrganisationDataSource } from '../../../../src/data/data-sources/sqlite/sqlite-organisation-data-source'
import { UserRequestCreationModel } from '../../../../src/domain/entities/user'

let db: sqlite3.Database
let users: SQLiteUserDataSource
let organisations: SQLiteOrganisationDataSource

const newUser = (email: string, organisation: string): UserRequestCreationModel => ({
    first_name: "First", last_name: "Last", email, password: "hash", organisation, country: "FR", user_planned_usage: "research",
})

const all = <T = any>(sql: string): Promise<T[]> =>
    new Promise((resolve, reject) => db.all(sql, [], (err, rows) => err ? reject(err) : resolve(rows as T[])))

const userOrganisations = async () => (await all<{ organisation: string }>("SELECT organisation FROM user ORDER BY user_id;")).map(row => row.organisation)
const names = async () => (await all<{ organisation_name: string }>("SELECT organisation_name FROM organisation ORDER BY organisation_name;")).map(row => row.organisation_name)
const search = (filter: any[] = []) => organisations.getAll({ filter, sort_by: [{ sort_by: "organisation_name", order_by: "asc" }], page: 1, limit: 50 })

beforeEach(async () => {
    db = new sqlite3.Database(":memory:")
    await new MigrationManager(db).runAllMigrations(path.resolve(__dirname, '../../../../src/data/migrations'))
    // Without the admin seeded by migration 000 and its organisation
    await all("DELETE FROM user;")
    await all("DELETE FROM organisation;")
    users = new SQLiteUserDataSource(db)
    organisations = new SQLiteOrganisationDataSource(db)
})

afterEach(async () => {
    await new Promise<void>((resolve) => db.close(() => resolve()))
})

describe("SQLiteOrganisationDataSource", () => {
    test("a typed name joins the organisation of the same name without case and extra spaces, or creates it : ok", async () => {
        await users.create(newUser("a@a.fr", "LOV"))
        await users.create(newUser("b@a.fr", "  lov "))
        await users.create(newUser("c@a.fr", "Sorbonne   Université"))

        expect(await names()).toEqual(["LOV", "Sorbonne Université"])
        expect(await userOrganisations()).toEqual(["LOV", "LOV", "Sorbonne Université"])
        expect(await users.getDistinctOrganisations()).toEqual(["LOV", "Sorbonne Université"])
    })

    test("updating a user resolves the organisation, deleting it keeps the anonymized value : ok", async () => {
        const user_id = await users.create(newUser("a@a.fr", "LOV"))
        await users.create(newUser("b@a.fr", "IMEV"))

        await users.updateOne({ user_id, organisation: "imev" })
        expect(await userOrganisations()).toEqual(["IMEV", "IMEV"])

        await users.updateOne({ user_id, organisation: "anonymized", deleted: "2026-01-01T00:00:00.000Z" })
        expect(await userOrganisations()).toEqual(["anonymized", "IMEV"])
        expect(await names()).toEqual(["IMEV", "LOV"])
    })

    test("the search counts the active users and filters on the computed columns : ok", async () => {
        const user_id = await users.create(newUser("a@a.fr", "LOV"))
        await users.create(newUser("b@a.fr", "LOV"))
        await users.create(newUser("c@a.fr", "IMEV"))
        await users.updateOne({ user_id, organisation: "anonymized", deleted: "2026-01-01T00:00:00.000Z" })

        const result = await search()
        expect(result.total).toBe(2)
        expect(result.items.map(o => [o.organisation_name, o.user_count, o.organisation_edmo_id])).toEqual([["IMEV", 1, null], ["LOV", 1, null]])

        const lov = await organisations.getOne({ organisation_name: "lov" })
        await organisations.updateOne({ organisation_id: lov!.organisation_id, organisation_edmo_id: 1279 })
        expect((await search([{ field: "organisation_edmo_id", operator: "=", value: null }])).items.map(o => o.organisation_name)).toEqual(["IMEV"])
        expect((await search([{ field: "user_count", operator: ">=", value: 1 }, { field: "organisation_name", operator: "LIKE", value: "%ov%" }])).total).toBe(1)
        expect((await search([{ field: "organisation_id", operator: "IN", value: [] }])).total).toBe(0)
    })

    test("a rename moves the users, a merge moves them and deletes the merged ones : ok", async () => {
        await users.create(newUser("a@a.fr", "Akvaplan-niva"))
        await users.create(newUser("b@a.fr", "Akvaplan Niva AS"))
        await users.create(newUser("c@a.fr", "IMEV"))
        const akvaplan = await organisations.getOne({ organisation_name: "Akvaplan-niva" })
        const akvaplan_as = await organisations.getOne({ organisation_name: "Akvaplan Niva AS" })

        await organisations.updateOne({ organisation_id: akvaplan!.organisation_id, organisation_name: "Akvaplan-NIVA AS" })
        expect(await userOrganisations()).toEqual(["Akvaplan-NIVA AS", "Akvaplan Niva AS", "IMEV"])

        await organisations.merge(akvaplan!.organisation_id, [akvaplan_as!.organisation_id])
        expect(await userOrganisations()).toEqual(["Akvaplan-NIVA AS", "Akvaplan-NIVA AS", "IMEV"])
        expect(await names()).toEqual(["Akvaplan-NIVA AS", "IMEV"])
        expect((await organisations.getOne({ organisation_id: akvaplan!.organisation_id }))!.user_count).toBe(2)
    })

    test("a failed update rolls back, the next one works : ok", async () => {
        await users.create(newUser("a@a.fr", "LOV"))
        await users.create(newUser("b@a.fr", "IMEV"))
        const lov = await organisations.getOne({ organisation_name: "LOV" })

        await expect(organisations.updateOne({ organisation_id: lov!.organisation_id, organisation_name: "imev" })).rejects.toThrow(/UNIQUE/)
        expect(await userOrganisations()).toEqual(["LOV", "IMEV"])

        expect(await organisations.updateOne({ organisation_id: lov!.organisation_id, organisation_name: "LOV Villefranche" })).toBe(1)
        expect(await userOrganisations()).toEqual(["LOV Villefranche", "IMEV"])
    })

    test("only an existing organisation is deleted : ok", async () => {
        await users.create(newUser("a@a.fr", "LOV"))
        const lov = await organisations.getOne({ organisation_name: "LOV" })

        expect(await organisations.deleteOne(lov!.organisation_id)).toBe(1)
        expect(await organisations.deleteOne(lov!.organisation_id)).toBe(0)
    })
})
