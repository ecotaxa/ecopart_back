import { EcotaxaAccountDataSource } from "../../data/interfaces/data-sources/ecotaxa_account-data-source";
import { PublicEcotaxaAccountRequestCreationModel, EcotaxaAccountModel, EcotaxaAccountRequestCreationModel, EcotaxaAccountUser, EcotaxaInstanceModel, EcotaxaInstanceRequestCreationModel, EcotaxaAccountRequestModel, EcotaxaAccountResponseModel, PublicEcotaxaAccountResponseModel, EcoTaxaProject, EcoTaxaObjectSetPage, EcoTaxaObjectSetQuery, EcoTaxaSearchedProject, EcoTaxaTaxon, EcoTaxaTokenPair } from "../entities/ecotaxa_account";
import { ProjectResponseModel, PublicProjectRequestCreationModel, PublicProjectUpdateModel } from "../entities/project";
import { PublicImportableEcoTaxaSampleResponseModel } from "../entities/sample";
import { PreparedSearchOptions, SearchResult } from "../entities/search";
import { UserUpdateModel } from "../entities/user";

import path from 'path';
import * as fsPromises from 'fs/promises';
import fetch, { FormData, fileFromSync, Headers, RequestInfo, RequestInit, Response } from "node-fetch";
import https from "https";

import { ECOTAXA_BIOTA_TAXO_ID } from "../constants/ecotaxa-living-taxo";

// import { InstrumentModelRequestModel, InstrumentModelResponseModel } from "../entities/instrument_model";
// import { PreparedSearchOptions, SearchResult } from "../entities/search";
import { EcotaxaAccountRepository } from "../interfaces/repositories/ecotaxa_account-repository";
import { TaskLogger } from "../interfaces/repositories/task-repository";
import { formatBytes } from "../utils/format-bytes";
import { Agent } from "http";
import { TokenCipherWrapper } from "../../infra/cryptography/token-cipher-wrapper";
import { AesGcmTokenCipher } from "../../infra/cryptography/aes-gcm-token-cipher";

const DAY_MS = 24 * 60 * 60 * 1000;
// Lifetime of a former api/login token (EcoTaxa MAX_TOKEN_AGE is 31 days).
const LEGACY_TOKEN_DAYS = 30;
// An access token replaced by a refresh is still mapped to its account this long, for the callers that kept it.
const REPLACED_TOKEN_KEPT_MS = 7 * DAY_MS;

// A login or a refresh: the access token, the refresh token (null for a former api/login token) and the end of the session.
interface EcoTaxaSession {
    access_token: string;
    refresh_token: string | null;
    expiration_utc_date_time: string;
}

export class EcotaxaAccountRepositoryImpl implements EcotaxaAccountRepository {
    ecotaxa_accountDataSource: EcotaxaAccountDataSource

    // TODO move to a search repository
    order_by_allow_params: string[] = ["asc", "desc"]
    filter_operator_allow_params: string[] = ["=", ">", "<", ">=", "<=", "<>", "IN", "LIKE"]

    generic_ecotaxa_account_email: string
    insecureHttpsAgent: Agent | undefined
    tokenCipher: TokenCipherWrapper
    private unreadable_token_reported = new Set<number>()
    // Access token -> its stored account, to refresh the session behind a token EcoTaxa refuses (see fetchWithAgent).
    private token_accounts = new Map<string, { ecotaxa_account_id: number; replaced_at?: number }>()
    // Latest access token of each account refreshed by this process.
    private latest_tokens = new Map<number, string>()
    // One refresh at a time per account: a refresh token is single-use, presenting it twice revokes the session.
    private refreshing = new Map<number, Promise<string>>()

    // TODO Define the mapping between EcoTaxa and EcoPart instruments in a .env or conf file 
    // ecopart ['UVP5HD', 'UVP5SD', 'UVP5Z', 'UVP6LP', 'UVP6HF', 'UVP6MHP', 'UVP6MHF']
    // ecotaxa ["UVP5HD","UVP5SD","UVP5Z","UVP6"]
    instrument_mapping: { [key: string]: string[] } = {
        "UVP5HD": ["UVP5HD"],
        "UVP5SD": ["UVP5SD"],
        "UVP5Z": ["UVP5Z"],
        "UVP6": ["UVP6LP", "UVP6HF", "UVP6MHP", "UVP6MHF"]
    };
    cnn_network_id_mapping: { [key: string]: string } = {
        "UVP5HD": "UVP5HD-2024-01",
        "UVP5SD": "UVP5SD-2024-01",
        "UVP5Z": "UVP5SD-2024-01",
        "UVP6": "uvp6_beta_2022-01-26"
    };
    JSON_HEADERS(token: string) {
        return {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
        };
    }

    // Without a cipher (tests, harnesses), tokens are stored in clear as before; main.ts passes the configured one.
    constructor(ecotaxa_accountDataSource: EcotaxaAccountDataSource, GENERIC_ECOTAXA_ACCOUNT_EMAIL: string, NODE_ENV: string, ECOTAXA_ALLOW_SELF_SIGNED_CERT: boolean = false, tokenCipher: TokenCipherWrapper = new AesGcmTokenCipher('')) {
        this.generic_ecotaxa_account_email = GENERIC_ECOTAXA_ACCOUNT_EMAIL
        this.ecotaxa_accountDataSource = ecotaxa_accountDataSource
        this.tokenCipher = tokenCipher
        // Skipping TLS verification is now an explicit opt-in instead of "anything that is not
        // PROD". `NODE_ENV !== "PROD"` silently disabled certificate checks on every staging,
        // test and CI environment — including ones talking to a real EcoTaxa over the network.
        // DEV keeps the old behaviour because the local EcoTaxa instance serves a self-signed
        // certificate; every other environment must ask for it via the env var.
        const normalized_node_env = (NODE_ENV || "").toLowerCase()
        const allow_insecure_tls =
            ECOTAXA_ALLOW_SELF_SIGNED_CERT
            || normalized_node_env === "dev"
            || normalized_node_env === "development"
        this.insecureHttpsAgent = allow_insecure_tls
            ? new https.Agent({ rejectUnauthorized: false })
            : undefined;
    }

    async getEcotaxaGenericAccountForInstance(ecotaxa_instance_id: number): Promise<EcotaxaAccountResponseModel> {
        const options: PreparedSearchOptions = {
            filter: [
                { field: "ecotaxa_account_instance_id", operator: "=", value: ecotaxa_instance_id },
                { field: "ecotaxa_account_user_email", operator: "=", value: this.generic_ecotaxa_account_email }
            ],
            sort_by: [],
            page: 1,
            limit: 1
        }
        const ecotaxa_account = await this.internalGetEcotaxaAccountsModels(options)
        if (ecotaxa_account.total === 0) {
            throw new Error("Ecotaxa generic account not found for instance : " + ecotaxa_instance_id);
        }
        const ecotaxa_account_data = ecotaxa_account.items[0]
        // // if generic instance token is expired, throw an error
        // if (new Date(ecotaxa_account_data.ecotaxa_account_expiration_utc_date_time) < new Date()) {
        //     throw new Error("Ecotaxa generic account token is expired for instance : " + ecotaxa_instance_id);
        // }
        return ecotaxa_account_data
    }
    // POST api/token (OAuth2 password flow): an access token and a refresh token. An EcoTaxa older than these
    // routes (404 or 405, as the EcoTaxa front checks) gets the former api/login, whose single token lasts
    // LEGACY_TOKEN_DAYS and cannot be refreshed.
    async api_ecotaxa_login(base_url: string, ecotaxa_account_to_create: PublicEcotaxaAccountRequestCreationModel): Promise<EcoTaxaSession> {
        const response = await this.rawFetch(base_url + "api/token", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json"
            },
            body: new URLSearchParams({
                grant_type: "password",
                username: ecotaxa_account_to_create.ecotaxa_user_login,
                password: ecotaxa_account_to_create.ecotaxa_user_password,
            }).toString()
        });
        if (response.status === 404 || response.status === 405) {
            return {
                access_token: await this.api_ecotaxa_legacy_login(base_url, ecotaxa_account_to_create),
                refresh_token: null,
                expiration_utc_date_time: new Date(Date.now() + LEGACY_TOKEN_DAYS * DAY_MS).toISOString(),
            };
        }
        if (!response.ok) {
            throw new Error(`Cannot login into EcoTaxa, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${await this.errorDetails(response)}`);
        }
        return this.toSession(await response.json() as EcoTaxaTokenPair);
    }

    // POST api/token/refresh: the new pair, or null when EcoTaxa refuses the refresh token (expired, revoked,
    // or already used): the session is over and the user must log in again.
    async api_ecotaxa_refresh_token(base_url: string, refresh_token: string): Promise<EcoTaxaSession | null> {
        const response = await this.rawFetch(base_url + "api/token/refresh", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify({ refresh_token }),
        });
        if (response.status === 401) return null;
        if (!response.ok) {
            throw new Error(`Cannot refresh the EcoTaxa session, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${await this.errorDetails(response)}`);
        }
        return this.toSession(await response.json() as EcoTaxaTokenPair);
    }

    // POST api/token/revoke: ends the session on EcoTaxa (always succeeds there, whatever the token).
    async api_ecotaxa_revoke_token(base_url: string, refresh_token: string): Promise<void> {
        const response = await this.rawFetch(base_url + "api/token/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify({ refresh_token }),
        });
        if (!response.ok) {
            throw new Error(`Cannot revoke the EcoTaxa session, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${await this.errorDetails(response)}`);
        }
    }

    // The session ends with its refresh token: the access token is renewed on the way until then.
    private toSession(pair: EcoTaxaTokenPair): EcoTaxaSession {
        return {
            access_token: pair.access_token,
            refresh_token: pair.refresh_token,
            expiration_utc_date_time: new Date(Date.now() + pair.refresh_expires_in * 1000).toISOString(),
        };
    }

    private async errorDetails(response: Response): Promise<string> {
        try {
            return JSON.stringify(await response.clone().json(), null, 2);
        } catch {
            try {
                return await response.text();
            } catch {
                return "Unknown error (response body could not be read)";
            }
        }
    }

    private async api_ecotaxa_legacy_login(base_url: string, ecotaxa_account_to_create: PublicEcotaxaAccountRequestCreationModel): Promise<string> {
        const credentials = {
            username: ecotaxa_account_to_create.ecotaxa_user_login,
            password: ecotaxa_account_to_create.ecotaxa_user_password
        };

        const response = await this.rawFetch(base_url + "api/login", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify(credentials)
        });

        if (!response.ok) {
            let errorDetails;
            try {
                const clonedResponse = response.clone();
                errorDetails = await clonedResponse.json();
                errorDetails = JSON.stringify(errorDetails, null, 2);
            } catch {
                try {
                    errorDetails = await response.text();
                } catch {
                    errorDetails = "Unknown error (response body could not be read)";
                }
            }

            throw new Error(`Cannot login into EcoTaxa, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${errorDetails}`);
        }

        const token = await response.json() as string;
        return token;

    }
    async api_ecotaxa_me(base_url: string, token: string): Promise<EcotaxaAccountUser> {
        const response = await this.fetchWithAgent(base_url + "api/users/me", {
            method: "GET",
            headers: this.JSON_HEADERS(token),
        });

        if (!response.ok) {
            let errorDetails;
            try {
                const clonedResponse = response.clone();
                errorDetails = await clonedResponse.json();
                errorDetails = JSON.stringify(errorDetails, null, 2);
            } catch {
                try {
                    errorDetails = await response.text();
                } catch {
                    errorDetails = "Unknown error (response body could not be read)";
                }
            }

            throw new Error(`Cannot get logged user from EcoTaxa, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${errorDetails}`);
        }

        const data = await response.json();
        return data as EcotaxaAccountUser;
    }
    async api_create_ecotaxa_project(base_url: string, token: string, ecotaxa_project: any): Promise<number> {
        const response = await this.fetchWithAgent(base_url + "api/projects/create", {
            method: "POST",
            headers: this.JSON_HEADERS(token),
            body: JSON.stringify(ecotaxa_project),
        });

        if (!response.ok) {
            let errorDetails;
            try {
                const clonedResponse = response.clone();
                errorDetails = await clonedResponse.json();
                errorDetails = JSON.stringify(errorDetails, null, 2);
            } catch {
                try {
                    errorDetails = await response.text();
                } catch {
                    errorDetails = "Unknown error (response body could not be read)";
                }
            }

            throw new Error(`Cannot create EcoTaxa project, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${errorDetails}`);
        }

        const data = await response.json();
        return data as number;
    }
    async api_get_ecotaxa_project(base_url: string, token: string, ecopart_project_id: number): Promise<any> {
        const response = await this.fetchWithAgent(base_url + "api/projects/" + ecopart_project_id, {
            method: "GET",
            headers: this.JSON_HEADERS(token),
        });

        if (!response.ok) {
            let errorDetails;
            try {
                const clonedResponse = response.clone();
                errorDetails = await clonedResponse.json();
                errorDetails = JSON.stringify(errorDetails, null, 2);
            } catch {
                try {
                    errorDetails = await response.text();
                } catch {
                    errorDetails = "Unknown error (response body could not be read)";
                }
            }

            throw new Error(`Cannot get EcoTaxa project, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${errorDetails}`);
        }

        const data = await response.json();
        return data;
    }

    // PATCH /api/projects/{project_id}: EcoTaxa only touches the fields present in the body.
    // Sending `managers` replaces every manager row and drops the contact flag unless `contact` is sent too.
    async api_patch_ecotaxa_project(base_url: string, token: string, ecotaxa_project_id: number, ecotaxa_project_patch: any): Promise<void> {
        // returns null uppon success
        const response = await this.fetchWithAgent(base_url + "api/projects/" + ecotaxa_project_id, {
            method: "PATCH",
            headers: this.JSON_HEADERS(token),
            body: JSON.stringify(ecotaxa_project_patch),
        });

        if (!response.ok) {
            let errorDetails;
            try {
                const clonedResponse = response.clone();
                errorDetails = await clonedResponse.json();
                errorDetails = JSON.stringify(errorDetails, null, 2);
            } catch {
                try {
                    errorDetails = await response.text();
                } catch {
                    errorDetails = "Unknown error (response body could not be read)";
                }
            }

            throw new Error(`Cannot update EcoTaxa project, EcoTaxa HTTP Error: ${response.status} - ${response.statusText} - msg: ${errorDetails}`);
        }
    }

    async createEcotaxaProject(ecopart_project: PublicProjectRequestCreationModel): Promise<number> {
        const ecotaxa_account_id = ecopart_project.ecotaxa_account_id as number
        const ecotaxa_instance_id = ecopart_project.ecotaxa_instance_id as number

        // get ecotaxa account
        const ecotaxa_account = await this.getOneEcotaxaAccount(ecotaxa_account_id);
        if (!ecotaxa_account) {
            throw new Error("Ecotaxa account not found");
        }

        // get ecotaxa instance
        const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
        if (!ecotaxa_instance) {
            throw new Error("Ecotaxa instance not found");
        }

        // create ecotaxa project with same title as ecopart project and mapped instrument
        const parentInstrument = Object.keys(this.instrument_mapping).find((key) =>
            this.instrument_mapping[key].includes(ecopart_project.instrument_model)
        );
        const ecotaxa_minimal_project = {
            title: ecopart_project.project_title,
            instrument: parentInstrument,
        };
        const created_ecotaxa_project_id = await this.api_create_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, ecotaxa_minimal_project)
        // get ecotaxa project
        const ecotaxa_project = await this.api_get_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, created_ecotaxa_project_id)
        if (!ecotaxa_project) {
            throw new Error("EcoTaxa project not found");
        }

        // add generic user to the project
        await this.add_default_values_to_ecotaxa_project(ecotaxa_instance, ecotaxa_account, ecotaxa_project)
        return created_ecotaxa_project_id;
    }
    async linkEcotaxaAndEcopartProject(public_project: PublicProjectRequestCreationModel): Promise<{ ecotaxa_project_id: number, ecotaxa_project_name: string }> {
        const {
            ecotaxa_project_id,
            ecotaxa_account_id,
            ecotaxa_instance_id
        } = public_project as { ecotaxa_project_id: number; ecotaxa_account_id: number; ecotaxa_instance_id: number };

        // get ecotaxa account
        const ecotaxa_account = await this.getOneEcotaxaAccount(ecotaxa_account_id);
        if (!ecotaxa_account) {
            throw new Error("Ecotaxa account not found");
        }

        // get ecotaxa instance
        const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
        if (!ecotaxa_instance) {
            throw new Error("Ecotaxa instance not found");
        }

        // get ecotaxa project
        // check that ecotaxa project exists
        const ecotaxa_project = await this.api_get_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, ecotaxa_project_id)
        if (!ecotaxa_project) {
            throw new Error("EcoTaxa project not found");
        }

        // check that instruments match 
        this.ensureInstrumentsMatch(ecotaxa_project.instrument, public_project.instrument_model)

        // check that the ecotaxa account is manager in the ecotaxa project, or is an EcoTaxa system admin (can_do includes 3)
        if (ecotaxa_project.highest_right !== "Manage") {
            const me = await this.api_ecotaxa_me(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token);
            const isEcotaxaAdmin = Array.isArray(me.can_do) && me.can_do.includes(3);
            if (!isEcotaxaAdmin) {
                throw new Error("EcoTaxa account is not manager in the ecotaxa project");
            }
        }

        await this.add_default_values_to_ecotaxa_project(ecotaxa_instance, ecotaxa_account, ecotaxa_project)
        return { ecotaxa_project_id: ecotaxa_project.projid as number, ecotaxa_project_name: ecotaxa_project.title as string };
    }
    async add_default_values_to_ecotaxa_project(ecotaxa_instance: EcotaxaInstanceModel, ecotaxa_account: EcotaxaAccountResponseModel, ecotaxa_project: any): Promise<void> {
        // add default values to ecotaxa project
        const ecotaxa_project_with_cnn = this.addEcotaxaGenericCnnNetworkToProject(ecotaxa_project)
        const ecotaxa_project_with_generic_user = await this.addEcotaxaGenericAccountToProject(ecotaxa_instance, ecotaxa_project_with_cnn)

        await this.api_patch_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, ecotaxa_project.projid, {
            cnn_network_id: ecotaxa_project_with_generic_user.cnn_network_id,
            managers: ecotaxa_project_with_generic_user.managers,
            contact: ecotaxa_project_with_generic_user.contact,
        })
    }
    addEcotaxaGenericCnnNetworkToProject(ecotaxa_project: any): any {
        if (ecotaxa_project.cnn_network_id) return ecotaxa_project
        // add generic cnn to the project
        const cnn_network_id = this.cnn_network_id_mapping[ecotaxa_project.instrument]
        ecotaxa_project.cnn_network_id = cnn_network_id
        return ecotaxa_project
    }
    async addEcotaxaGenericAccountToProject(ecotaxa_instance: EcotaxaInstanceModel, ecotaxa_project: any,): Promise<any> {
        // add generic user to the project
        const result = await this.getEcotaxaGenericAccountForInstance(ecotaxa_instance.ecotaxa_instance_id)

        const generic_ecotaxa_account = {
            name: result.ecotaxa_account_user_name,
            email: result.ecotaxa_account_user_email,
            id: result.ecotaxa_account_ecotaxa_id,
            organisation: ""
        };

        const exists = ecotaxa_project.managers.some((manager: { id: number; }) => manager.id === generic_ecotaxa_account.id);

        if (!exists) ecotaxa_project.managers.push(generic_ecotaxa_account);
        return ecotaxa_project
    }
    async removeEcotaxaGenericAccountFromProject(ecotaxa_instance: EcotaxaInstanceModel, ecotaxa_project: any): Promise<any> {
        // remove generic user from the project
        const result = await this.getEcotaxaGenericAccountForInstance(ecotaxa_instance.ecotaxa_instance_id)

        ecotaxa_project.managers = ecotaxa_project.managers.filter((manager: any) => manager.id !== result.ecotaxa_account_ecotaxa_id)
        return ecotaxa_project
    }
    ensureInstrumentsMatch(ecotaxa_instrument: string, ecopart_instrument: string): void {
        // Get the list of valid EcoPart instruments for the given EcoTaxa instrument
        const valid_ecopart_instruments = this.instrument_mapping[ecotaxa_instrument] || [];

        // Check if the EcoPart instrument is within the allowed list
        if (!valid_ecopart_instruments.includes(ecopart_instrument)) {
            throw new Error(`Instruments do not match, EcoTaxa instrument: ${ecotaxa_instrument} is not compatible with EcoPart instrument: ${ecopart_instrument}`);
        }
    }
    async ecotaxa_account_belongs(user_id: number, ecotaxa_account_id: number): Promise<boolean> {
        const ecotaxa_account = await this.getOneEcotaxaAccount(ecotaxa_account_id, user_id);
        return ecotaxa_account?.ecotaxa_account_ecopart_user_id == user_id || false;
    }
    async createEcotaxaAccount(private_ecotaxa_account_to_create: EcotaxaAccountRequestCreationModel): Promise<number> {
        const refresh_token = private_ecotaxa_account_to_create.ecotaxa_account_refresh_token;
        return await this.ecotaxa_accountDataSource.create({
            ...private_ecotaxa_account_to_create,
            ecotaxa_account_token: this.tokenCipher.encrypt(private_ecotaxa_account_to_create.ecotaxa_account_token),
            ecotaxa_account_refresh_token: refresh_token ? this.tokenCipher.encrypt(refresh_token) : null,
        });
    }

    // Every account read from the data source goes through here, so callers always get usable tokens. A token
    // that cannot be decrypted (key changed or removed) becomes empty: EcoTaxa then refuses it like an expired one,
    // and the user logs in to EcoTaxa again, instead of every listing of accounts failing. The access token is
    // mapped to its account, so a call EcoTaxa refuses with it refreshes the session (see fetchWithAgent).
    private withReadableToken(ecotaxa_account: EcotaxaAccountResponseModel): EcotaxaAccountResponseModel {
        try {
            const token = this.tokenCipher.decrypt(ecotaxa_account.ecotaxa_account_token);
            const stored_refresh_token = ecotaxa_account.ecotaxa_account_refresh_token;
            const readable: EcotaxaAccountResponseModel = { ...ecotaxa_account, ecotaxa_account_token: token };
            if (stored_refresh_token) readable.ecotaxa_account_refresh_token = this.tokenCipher.decrypt(stored_refresh_token);
            if (token && !this.token_accounts.has(token)) {
                this.token_accounts.set(token, { ecotaxa_account_id: ecotaxa_account.ecotaxa_account_id });
            }
            return readable;
        } catch (error) {
            if (!this.unreadable_token_reported.has(ecotaxa_account.ecotaxa_account_id)) {
                this.unreadable_token_reported.add(ecotaxa_account.ecotaxa_account_id);
                console.log(new Date().toISOString(), `EcoTaxa account ${ecotaxa_account.ecotaxa_account_id}: token cannot be decrypted (${(error as Error).message}), the user must log in to EcoTaxa again`);
            }
            return { ...ecotaxa_account, ecotaxa_account_token: "", ecotaxa_account_refresh_token: null };
        }
    }

    // Run at startup: encrypts the tokens saved in clear (before a key was configured) and counts the accounts
    // whose tokens the current key cannot read. Without a key it only counts.
    async encryptStoredTokens(): Promise<{ encrypted: number; unreadable: number }> {
        let encrypted = 0;
        let unreadable = 0;
        const limit = 1000;
        for (let page = 1; ; page++) {
            const result = await this.ecotaxa_accountDataSource.getAll({ filter: [], sort_by: [], page, limit });
            for (const ecotaxa_account of result.items) {
                const stored = [ecotaxa_account.ecotaxa_account_token, ecotaxa_account.ecotaxa_account_refresh_token ?? null];
                const in_clear = stored.some((token) => token !== null && !this.tokenCipher.isEncrypted(token));
                try {
                    stored.forEach((token) => { if (token !== null && this.tokenCipher.isEncrypted(token)) this.tokenCipher.decrypt(token) });
                } catch {
                    unreadable++;
                    continue;
                }
                if (in_clear && this.tokenCipher.enabled) {
                    const [token, refresh_token] = stored.map((value) => value === null || this.tokenCipher.isEncrypted(value) ? value : this.tokenCipher.encrypt(value));
                    await this.ecotaxa_accountDataSource.updateTokens(ecotaxa_account.ecotaxa_account_id, token as string, refresh_token, ecotaxa_account.ecotaxa_account_expiration_utc_date_time);
                    encrypted++;
                }
            }
            if (page * limit >= result.total) break;
        }
        return { encrypted, unreadable };
    }

    // Called when an EcoPart user is deleted: their EcoTaxa tokens must not outlive the account. The generic
    // account is kept: it is found by its EcoTaxa e-mail, not by its owner, and EcoTaxa cleanups rely on it.
    async deleteEcotaxaAccountsOfUser(ecopart_user_id: number): Promise<number> {
        const accounts = await this.ecotaxa_accountDataSource.getAll({
            filter: [{ field: "ecotaxa_account_ecopart_user_id", operator: "=", value: ecopart_user_id }],
            sort_by: [],
            page: 1,
            limit: 10000,
        });
        let deleted = 0;
        for (const ecotaxa_account of accounts.items) {
            if (ecotaxa_account.ecotaxa_account_user_email === this.generic_ecotaxa_account_email) continue;
            deleted += await this.ecotaxa_accountDataSource.deleteOne({
                ecotaxa_account_id: ecotaxa_account.ecotaxa_account_id,
                ecotaxa_account_ecopart_user_id: ecopart_user_id,
            });
        }
        return deleted;
    }
    async connectToEcotaxaInstance(ecotaxa_account_to_create: PublicEcotaxaAccountRequestCreationModel): Promise<EcotaxaAccountModel> {
        const instance_url = await this.getInstanceURL(ecotaxa_account_to_create.ecotaxa_instance_id)

        // Connect to the ecotaxa instance login api
        const session = await this.api_ecotaxa_login(instance_url, ecotaxa_account_to_create)

        const me = await this.api_ecotaxa_me(instance_url, session.access_token)

        // Return the ecotaxa account model
        return {
            ecotaxa_account_ecotaxa_id: me.id,
            ecotaxa_token: session.access_token,
            ecotaxa_refresh_token: session.refresh_token,
            ecotaxa_user_name: me.name,
            ecotaxa_expiration_date: session.expiration_utc_date_time
        }
    }

    // ---- EcoTaxa sessions ---------------------------------------------------------
    // An access token from api/token lasts one hour (EcoTaxa default), its refresh token ten days. Every call
    // to EcoTaxa with a token goes through fetchWithAgent: when EcoTaxa refuses (401) the access token of a stored
    // account, the session is refreshed, both tokens are saved, and the call is sent again with the new token.
    // A caller holding the former token (a job polled for hours, a cached Explore access) gets the new one.
    // Every session is also renewed once a day (refreshEcotaxaAccountSessions), so it does not end unused.

    // Refreshes the session of an account now, e.g. from the "Reconnect" button of an expired account.
    // Fails with "Ecotaxa account session expired" when EcoTaxa refuses the refresh token, or there is none
    // (account logged in with the former api/login): the user must log in again.
    async refreshEcotaxaAccountSession(ecotaxa_account_id: number): Promise<EcotaxaAccountResponseModel> {
        await this.refreshAccessToken(ecotaxa_account_id, null);
        const ecotaxa_account = await this.getOneEcotaxaAccount(ecotaxa_account_id);
        if (!ecotaxa_account) throw new Error("Ecotaxa account not found");
        return ecotaxa_account;
    }

    // Run at startup then once a day: renews every session that has a refresh token and has not ended, so that a
    // refresh token (10 days on EcoTaxa) never expires while an account is not used, the generic account first.
    // One account at a time, through the same per-account lock as the calls refused by EcoTaxa.
    async refreshEcotaxaAccountSessions(): Promise<{ refreshed: number; ended: number; failed: number }> {
        const now = Date.now();
        const to_refresh: number[] = [];
        const limit = 1000;
        for (let page = 1; ; page++) {
            const result = await this.ecotaxa_accountDataSource.getAll({ filter: [], sort_by: [], page, limit });
            for (const ecotaxa_account of result.items) {
                if (ecotaxa_account.ecotaxa_account_refresh_token && new Date(ecotaxa_account.ecotaxa_account_expiration_utc_date_time).getTime() > now) {
                    to_refresh.push(ecotaxa_account.ecotaxa_account_id);
                }
            }
            if (page * limit >= result.total) break;
        }
        let refreshed = 0;
        let ended = 0;
        let failed = 0;
        for (const ecotaxa_account_id of to_refresh) {
            try {
                await this.refreshAccessToken(ecotaxa_account_id, null);
                refreshed++;
            } catch (error) {
                const message = (error as Error).message;
                // Removed since the listing: nothing to renew
                if (message === "Ecotaxa account not found") continue;
                if (message === "Ecotaxa account session expired") ended++;
                else failed++;
                console.log(new Date().toISOString(), `EcoTaxa account ${ecotaxa_account_id}: the daily renewal of the EcoTaxa session failed (${message})`);
            }
        }
        return { refreshed, ended, failed };
    }

    // The new access token of the account. One refresh at a time per account: the callers refused at the same
    // time all wait for it. refused_token null forces a refresh; otherwise a token already replaced (by a refresh
    // of this process that ended meanwhile, or of another one) is not refreshed again.
    private refreshAccessToken(ecotaxa_account_id: number, refused_token: string | null): Promise<string> {
        const pending = this.refreshing.get(ecotaxa_account_id);
        if (pending) return pending;
        const refresh = this.refreshSession(ecotaxa_account_id, refused_token)
            .finally(() => this.refreshing.delete(ecotaxa_account_id));
        this.refreshing.set(ecotaxa_account_id, refresh);
        return refresh;
    }

    private async refreshSession(ecotaxa_account_id: number, refused_token: string | null): Promise<string> {
        const ecotaxa_account = await this.getOneEcotaxaAccount(ecotaxa_account_id);
        if (!ecotaxa_account) throw new Error("Ecotaxa account not found");
        if (refused_token !== null && ecotaxa_account.ecotaxa_account_token && ecotaxa_account.ecotaxa_account_token !== refused_token) {
            this.rememberRefreshedToken(ecotaxa_account_id, refused_token, ecotaxa_account.ecotaxa_account_token);
            return ecotaxa_account.ecotaxa_account_token;
        }
        if (!ecotaxa_account.ecotaxa_account_refresh_token) throw new Error("Ecotaxa account session expired");

        const base_url = await this.getInstanceURL(ecotaxa_account.ecotaxa_account_instance_id);
        const session = await this.api_ecotaxa_refresh_token(base_url, ecotaxa_account.ecotaxa_account_refresh_token);
        if (!session) {
            // Refused: the session is over. Shown as expired until the user logs in again.
            await this.ecotaxa_accountDataSource.updateExpiration(ecotaxa_account_id, new Date().toISOString());
            throw new Error("Ecotaxa account session expired");
        }
        await this.ecotaxa_accountDataSource.updateTokens(
            ecotaxa_account_id,
            this.tokenCipher.encrypt(session.access_token),
            session.refresh_token ? this.tokenCipher.encrypt(session.refresh_token) : null,
            session.expiration_utc_date_time,
        );
        this.rememberRefreshedToken(ecotaxa_account_id, ecotaxa_account.ecotaxa_account_token, session.access_token);
        return session.access_token;
    }

    private rememberRefreshedToken(ecotaxa_account_id: number, replaced_token: string, new_token: string): void {
        const now = Date.now();
        for (const [token, owner] of this.token_accounts) {
            if (owner.replaced_at !== undefined && now - owner.replaced_at > REPLACED_TOKEN_KEPT_MS) this.token_accounts.delete(token);
        }
        if (replaced_token) this.token_accounts.set(replaced_token, { ecotaxa_account_id, replaced_at: now });
        this.token_accounts.set(new_token, { ecotaxa_account_id });
        this.latest_tokens.set(ecotaxa_account_id, new_token);
    }

    // The latest access token of the account a token belongs to (the token itself when it was never replaced).
    private currentToken(token: string): string {
        const owner = this.token_accounts.get(token);
        return (owner && this.latest_tokens.get(owner.ecotaxa_account_id)) || token;
    }

    // Ends the EcoTaxa session of an account that is removed from EcoPart. Best effort: the account is removed anyway.
    private async revokeSession(ecotaxa_account: EcotaxaAccountResponseModel): Promise<void> {
        if (!ecotaxa_account.ecotaxa_account_refresh_token) return;
        try {
            const base_url = await this.getInstanceURL(ecotaxa_account.ecotaxa_account_instance_id);
            await this.api_ecotaxa_revoke_token(base_url, ecotaxa_account.ecotaxa_account_refresh_token);
        } catch (error) {
            console.log(new Date().toISOString(), `EcoTaxa account ${ecotaxa_account.ecotaxa_account_id}: the EcoTaxa session could not be revoked (${(error as Error).message})`);
        }
    }
    async getOneEcotaxaAccount(ecotaxa_account_id: number, ecopart_user_id?: number, ecotaxa_instance_id?: number): Promise<EcotaxaAccountResponseModel | null> {
        const filters = [{ field: "ecotaxa_account_id", operator: "=", value: ecotaxa_account_id }];
        if (ecopart_user_id !== undefined) {
            filters.push({ field: "ecotaxa_account_ecopart_user_id", operator: "=", value: ecopart_user_id });
        }
        if (ecotaxa_instance_id !== undefined) {
            filters.push({ field: "ecotaxa_account_instance_id", operator: "=", value: ecotaxa_instance_id });
        }
        const options: PreparedSearchOptions = {
            filter: filters,
            sort_by: [],
            page: 1,
            limit: 1
        };
        const ecotaxa_account = await this.ecotaxa_accountDataSource.getAll(options);
        return ecotaxa_account.total === 0 ? null : this.withReadableToken(ecotaxa_account.items[0]);
    }
    formatEcotaxaAccountResponse(ecotaxa_account: EcotaxaAccountResponseModel): PublicEcotaxaAccountResponseModel {
        return {
            ecotaxa_account_id: ecotaxa_account.ecotaxa_account_id,
            ecotaxa_account_ecotaxa_id: ecotaxa_account.ecotaxa_account_ecotaxa_id,
            ecotaxa_user_name: ecotaxa_account.ecotaxa_account_user_name,
            ecotaxa_user_email: ecotaxa_account.ecotaxa_account_user_email,
            ecotaxa_expiration_date: ecotaxa_account.ecotaxa_account_expiration_utc_date_time,
            ecotaxa_account_instance_id: ecotaxa_account.ecotaxa_account_instance_id,
            ecotaxa_account_instance_name: ecotaxa_account.ecotaxa_account_instance_name
        }
    }
    async getInstanceURL(ecotaxa_instance_id: number): Promise<string> {
        const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
        if (!ecotaxa_instance) throw new Error("Ecotaxa instance not found : " + ecotaxa_instance_id);
        return ecotaxa_instance.ecotaxa_instance_url;
    }
    async getOneEcoTaxaInstance(ecotaxa_instance_id: number): Promise<EcotaxaInstanceModel | null> {
        const ecotaxa_instance = await this.ecotaxa_accountDataSource.getOneEcoTaxaInstance(ecotaxa_instance_id);
        return ecotaxa_instance;
    }
    async getAllEcoTaxaInstances(): Promise<EcotaxaInstanceModel[]> {
        return await this.ecotaxa_accountDataSource.getAllEcoTaxaInstances();
    }
    async createEcoTaxaInstance(instance: EcotaxaInstanceRequestCreationModel): Promise<number> {
        return await this.ecotaxa_accountDataSource.createEcoTaxaInstance(instance);
    }
    async ensureUserCanUseEcotaxaAccount(current_user: UserUpdateModel, ecotaxa_account_id: number): Promise<void> {
        if (!await this.ecotaxa_account_belongs(current_user.user_id, ecotaxa_account_id)) {
            throw new Error("User cannot use the provided ecotaxa account current user id: " + current_user.user_id + " ecotaxa account id: " + ecotaxa_account_id);
        }
    }
    async accountExists(ecotaxa_account: PublicEcotaxaAccountRequestCreationModel): Promise<boolean> {
        const options: PreparedSearchOptions = {
            filter: [
                { field: "ecotaxa_account_instance_id", operator: "=", value: ecotaxa_account.ecotaxa_instance_id },
                { field: "ecotaxa_account_user_email", operator: "=", value: ecotaxa_account.ecotaxa_user_login },
                { field: "ecotaxa_account_ecopart_user_id", operator: "=", value: ecotaxa_account.ecopart_user_id }
            ],
            sort_by: [],
            page: 1,
            limit: 99999
        }
        return this.ecotaxa_accountDataSource
            .getAll(options)
            .then(result => result.total > 0);
    }
    async deleteEcotaxaAccount(ecotaxa_account: EcotaxaAccountRequestModel): Promise<number> {
        // Logging out of EcoPart's link also ends the session on EcoTaxa
        const stored = await this.getOneEcotaxaAccount(ecotaxa_account.ecotaxa_account_id, ecotaxa_account.ecotaxa_account_ecopart_user_id);
        // Return the number of deleted rows
        const nb_of_deleted_rows = await this.ecotaxa_accountDataSource.deleteOne(ecotaxa_account);
        if (nb_of_deleted_rows === 0) {
            throw new Error("Ecotaxa account not found");
        }
        if (stored) await this.revokeSession(stored);
        return nb_of_deleted_rows;
    }

    async standardGetEcotaxaAccountsModels(options: PreparedSearchOptions): Promise<SearchResult<EcotaxaAccountResponseModel>> {
        // Can be filtered by 
        const filter_params_restricted: string[] = ["ecotaxa_account_ecopart_user_id"]

        // Can be sort_by 
        const sort_param_restricted: string[] = ["ecotaxa_account_expiration_utc_date_time"]

        return await this.getEcotaxaAccountModels(options, filter_params_restricted, sort_param_restricted, this.order_by_allow_params, this.filter_operator_allow_params)
    }

    async internalGetEcotaxaAccountsModels(options: PreparedSearchOptions): Promise<SearchResult<EcotaxaAccountResponseModel>> {
        // Can be filtered by 
        const filter_params_restricted: string[] = ["ecotaxa_account_ecopart_user_id", "ecotaxa_account_instance_id", "ecotaxa_account_user_email"]

        // Can be sort_by 
        const sort_param_restricted: string[] = ["ecotaxa_account_expiration_utc_date_time"]

        return await this.getEcotaxaAccountModels(options, filter_params_restricted, sort_param_restricted, this.order_by_allow_params, this.filter_operator_allow_params)
    }

    // //TODO MOVE TO SEARCH REPOSITORY
    private async getEcotaxaAccountModels(options: PreparedSearchOptions, filtering_params: string[], sort_by_params: string[], order_by_params: string[], filter_operator_params: string[]): Promise<SearchResult<EcotaxaAccountResponseModel>> {
        const unauthorizedParams: string[] = [];
        //TODO move to a search repository
        // Filter options.sort_by by sorting params 
        options.sort_by = options.sort_by.filter(sort_by => {
            let is_valid = true;
            if (!sort_by_params.includes(sort_by.sort_by)) {
                unauthorizedParams.push(`Unauthorized sort_by: ${sort_by.sort_by}`);
                is_valid = false;
            }
            if (!order_by_params.includes(sort_by.order_by)) {
                unauthorizedParams.push(`Unauthorized order_by: ${sort_by.order_by}`);
                is_valid = false;
            }
            return is_valid;
        });

        //TODO move to a search repository
        // Filter options.filters by filtering params
        options.filter = options.filter.filter(filter => {
            let is_valid = true;
            if (!filtering_params.includes(filter.field)) {
                unauthorizedParams.push(`Filter field: ${filter.field}`);
                is_valid = false;
            }
            if (!filter_operator_params.includes(filter.operator)) {
                unauthorizedParams.push(`Filter operator: ${filter.operator}`);
                is_valid = false;
            }
            return is_valid;
        });

        //TODO move to a search repository
        if (unauthorizedParams.length > 0) {
            throw new Error(`Unauthorized or unexisting parameters : ${unauthorizedParams.join(', ')}`);
        }

        const result = await this.ecotaxa_accountDataSource.getAll(options);
        return { ...result, items: result.items.map((ecotaxa_account) => this.withReadableToken(ecotaxa_account)) };
    }
    async ensureEcotaxaInstanceConsistency(public_project: PublicProjectRequestCreationModel | PublicProjectUpdateModel): Promise<void> {
        const { new_ecotaxa_project, ecotaxa_project_id, ecotaxa_instance_id, ecotaxa_account_id } = public_project;
        // If specified, ecotaxa instance should be valid
        if (ecotaxa_instance_id) {
            const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
            if (!ecotaxa_instance) {
                throw new Error("Ecotaxa instance not found.");
            }
        }
        // If new ecotaxa project, ecotaxa instance should be provided
        if (new_ecotaxa_project && !ecotaxa_instance_id) {
            throw new Error("Ecotaxa instance ID is required for a new Ecotaxa project.");
        }
        // If existing ecotaxa project, ecotaxa instance should be provided
        if (!new_ecotaxa_project && ecotaxa_project_id && !ecotaxa_instance_id) {
            throw new Error("Ecotaxa instance ID is required for an existing Ecotaxa project.");
        }
        // If existing ecotaxa project, ecotaxa instance should match the ecotaxa account's instance
        if (!new_ecotaxa_project && ecotaxa_project_id) {
            const ecotaxa_account = await this.getOneEcotaxaAccount(ecotaxa_account_id as number);
            if (!ecotaxa_account) {
                throw new Error("Ecotaxa account not found.");
            }
            if (ecotaxa_account.ecotaxa_account_instance_id !== ecotaxa_instance_id) {
                throw new Error("Mismatch: Ecotaxa instance ID does not match the Ecotaxa account's instance ID.");
            }
        }
    }

    async deleteEcopartUserFromEcotaxaProject(current_project: ProjectResponseModel, project_to_update_model: PublicProjectUpdateModel): Promise<void> {
        const ecotaxa_account_id = project_to_update_model.ecotaxa_account_id
        const ecotaxa_instance_id = current_project.ecotaxa_instance_id as number
        const ecotaxa_project_id = current_project.ecotaxa_project_id as number
        let ecotaxa_project: any

        // if no linked project, return
        if (!ecotaxa_project_id) return

        // get ecotaxa instance (needed regardless of whether we have an account in the payload)
        const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
        if (!ecotaxa_instance) {
            throw new Error("Ecotaxa instance not found");
        }

        // Resolve the EcoTaxa account to use.
        // For link/create payloads ecotaxa_account_id is provided.
        // For unlink-only payloads it is omitted, so fall back to the generic account for the instance.
        let ecotaxa_account: EcotaxaAccountResponseModel
        if (ecotaxa_account_id !== undefined && ecotaxa_account_id !== null) {
            const found = await this.getOneEcotaxaAccount(ecotaxa_account_id);
            if (!found) {
                throw new Error("Ecotaxa account not found");
            }
            ecotaxa_account = found
        } else {
            ecotaxa_account = await this.getEcotaxaGenericAccountForInstance(ecotaxa_instance_id);
        }

        // get ecotaxa project
        // TODO if not found delete the link to not block the project?
        try {
            ecotaxa_project = await this.api_get_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, ecotaxa_project_id)
        } catch (error) {
            if (error.message.includes("404")) {
                return
            } else {
                throw error
            }
        }

        // check that the ecotaxa account is manager in the ecotaxa project
        if (ecotaxa_project.highest_right !== "Manage") throw new Error("Given EcoTaxa account is not manager in the old EcoTaxa project and cannot remove created link. You should manage both old and new EcoTaxa projects");

        // remove the user from the project
        const ecotaxa_project_withour_generic_ecotaxa_user = await this.removeEcotaxaGenericAccountFromProject(ecotaxa_instance, ecotaxa_project)

        await this.api_patch_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, ecotaxa_project_id, {
            managers: ecotaxa_project_withour_generic_ecotaxa_user.managers,
            contact: ecotaxa_project_withour_generic_ecotaxa_user.contact,
        })
    }

    // ---- Helper: safe fetch with better errors ---------------------------------
    async http<T = any>(input: RequestInfo, init?: RequestInit): Promise<T> {
        const res = await this.fetchWithAgent(input, init);
        const text = await res.text(); // read once

        if (!res.ok) {
            // throw a helpful error (include status & body)
            throw new Error(
                `HTTP ${res.status} ${res.statusText} for ${typeof input === "string" ? input : (input as any).url}\n${text}`
            );
        }
        try {
            return text ? (JSON.parse(text) as T) : (undefined as unknown as T);
        } catch {
            // not JSON — return as any
            return text as any;
        }
    }

    // Every authenticated call to EcoTaxa. The token sent is the latest one of its account, and a 401 on the
    // token of a stored account refreshes its session then sends the call again, once (see refreshAccessToken).
    // When the session cannot be refreshed, the caller gets EcoTaxa's 401 as before.
    private async fetchWithAgent(input: RequestInfo, init: RequestInit = {}): Promise<Response> {
        const headers = init.headers;
        const authorization = headers && typeof headers === "object" && !Array.isArray(headers) && !(headers instanceof Headers)
            ? (headers as Record<string, string>).Authorization
            : undefined;
        const sent_token = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : undefined;
        if (!sent_token) return this.rawFetch(input, init);

        const withToken = (token: string): RequestInit => ({ ...init, headers: { ...(headers as Record<string, string>), Authorization: `Bearer ${token}` } });
        const token = this.currentToken(sent_token);
        const response = await this.rawFetch(input, withToken(token));
        const owner = this.token_accounts.get(token);
        if (response.status !== 401 || !owner) return response;

        let new_token: string;
        try {
            new_token = await this.refreshAccessToken(owner.ecotaxa_account_id, token);
        } catch (error) {
            console.log(new Date().toISOString(), `EcoTaxa account ${owner.ecotaxa_account_id}: the EcoTaxa session cannot be refreshed (${(error as Error).message})`);
            return response;
        }
        return this.rawFetch(input, withToken(new_token));
    }

    private rawFetch(input: RequestInfo, init: RequestInit = {}): Promise<Response> {
        return fetch(input, {
            ...init,
            agent: this.insecureHttpsAgent,
        });
    }

    // ---- Create (or get) folder in user files ----------------------------------
    /**
     * Ensures folder "from_EcoPart/<projectId>" exists under the EcoTaxa user files space.
     * Returns the **absolute server path** to the folder (required by upload & import).
     */
    async ensureUserFilesFolder(
        baseUrl: string,
        token: string,
        importFolderPrefix: string,
        projectId: number
    ): Promise<string> {
        const targetFolder = `${importFolderPrefix}/${projectId}/`;

        // Create the folder via form-urlencoded POST request
        const response = await this.fetchWithAgent(`${baseUrl}api/user_files/create/`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: `source_path=${encodeURIComponent(targetFolder)}`,
        });
        if (response.status === 422) {
            return targetFolder;
        }
        if (!response.ok) {
            let errorDetails;
            try {
                errorDetails = await response.text();
            } catch {
                errorDetails = "Unknown error";
            }
            throw new Error(`Failed to create folder ${targetFolder}: HTTP ${response.status} - ${errorDetails}`);
        }

        return targetFolder;
    }

    // ---- Upload local files into the user files folder -------------------------
    /**
     * Uploads files via POST /api/user_files/ (multipart/form-data)
     * API expects field: "file" (binary) and "path" (full path including filename)
     * Returns the server_path for each uploaded file
     */
    async uploadFilesToUserFolder(baseUrl: string, token: string, destFolderAbsPath: string, localPaths: string[], log: TaskLogger = async () => undefined): Promise<string[]> {
        const serverPaths: string[] = [];

        for (const [i, localPath] of localPaths.entries()) {
            // Extract filename from local path
            const fileName = localPath.split(path.sep).pop() as string;
            // Build full destination path including filename (API requires path to end with filename)
            const fullDestPath = `${destFolderAbsPath}${fileName}`;

            const formData = new FormData();

            const file = fileFromSync(localPath, "application/zip");
            formData.append("path", fullDestPath);
            formData.append("file", file);

            const response = await this.fetchWithAgent(`${baseUrl}api/user_files/`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                },
                body: formData,
            });

            if (!response.ok) {
                let errorDetails;
                try {
                    errorDetails = await response.text();
                } catch {
                    errorDetails = "Unknown error";
                }
                throw new Error(`Upload failed for ${localPath}: HTTP ${response.status} - ${errorDetails}`);
            }

            const serverPath = await response.json() as string;
            serverPaths.push(serverPath);
            await log(`${fileName} uploaded to ${destFolderAbsPath} (${formatBytes(file.size)}, ${i + 1}/${localPaths.length})`);
        }

        return serverPaths;
    }


    // ---- Trigger import from the uploaded folder -------------------------------
    /**
     * Kicks off an import job for the given project using the user-files folder.
     * Different EcoTaxa versions expose different endpoints. We try two common ones:
     *  1) POST /api/imports/from_userfiles
     *  2) POST /api/imports/from_folder
     * Replace with your canonical endpoint if known.
     */
    async startImportFromFolder(
        baseUrl: string,
        token: string,
        projectId: number,
        folderAbsPath: string
    ): Promise<{ job_id: number | string }> {
        // API file_import/{projectId}/
        // payload: {
        //   "source_path": "/import_test.zip",
        //   "taxo_mappings": {
        //     "23444": 76543
        //   },
        //   "skip_loaded_files": false,
        //   "skip_existing_objects": false,
        //   "update_mode": "Yes"
        // }
        const response = await this.http(`${baseUrl}api/file_import/${projectId}`, {
            method: "POST",
            headers: this.JSON_HEADERS(token),
            body: JSON.stringify({
                source_path: folderAbsPath, // TODO should be a .zip
                skip_loaded_files: false,
                skip_existing_objects: false
            })
        }).catch(async (e) => {
            throw new Error(`Failed to start import from folder. EcoTaxa HTTP Error: ${e.message}`);
        });
        return { job_id: response.job_id };
    }

    // ---- Poll a background job until completion --------------------------------
    async pollJobUntilDone(
        baseUrl: string,
        token: string,
        jobId: number | string,
        opts: { intervalMs?: number; stallMinutes?: number; onProgress?: (progress_pct: number | null, progress_msg: string | null) => Promise<void> } = {}
    ): Promise<any> {
        const intervalMs = opts.intervalMs ?? 2000;
        // No total duration cap: the job of a large sample can run for hours. It only fails when
        // EcoTaxa reports no progress for this long.
        const stallMs = (opts.stallMinutes ?? 30) * 60_000;
        let last_progress: string | undefined;
        let last_progress_at = Date.now();
        let last_reported: string | undefined;

        for (; ;) {
            // Common pattern: GET /api/jobs/{jobId}/
            let status1: any;
            try {
                status1 = await this.http(`${baseUrl}api/jobs/${jobId}/`, {
                    method: "GET",
                    headers: this.JSON_HEADERS(token),
                });
                //Finished
                if (status1?.state === "F") return status1;
                //Error
                if (status1?.state === "E") {
                    throw new Error(`Import job failed: ${JSON.stringify(status1)}`);
                }
            } catch (e) {
                throw new Error(`Failed to poll job status for job ${jobId}: ${e.message}`);
            }
            const reported = JSON.stringify([status1?.progress_pct, status1?.progress_msg]);
            if (opts.onProgress && reported !== last_reported) {
                last_reported = reported;
                await opts.onProgress(status1?.progress_pct ?? null, status1?.progress_msg ?? null);
            }
            const progress = JSON.stringify([status1?.state, status1?.progress_pct, status1?.progress_msg, status1?.updated_on]);
            if (progress !== last_progress) {
                last_progress = progress;
                last_progress_at = Date.now();
            } else if (Date.now() - last_progress_at >= stallMs) {
                throw new Error(`EcoTaxa job ${jobId} made no progress for ${opts.stallMinutes ?? 30} minutes (state ${status1?.state}, ${status1?.progress_pct ?? "?"}% ${status1?.progress_msg ?? ""}).`);
            }
            await new Promise((r) => setTimeout(r, intervalMs));
        }
    }

    // ---- Main API ---------------------------------------------------------------
    async importEcoTaxaSamplesInEcoTaxa(
        samples_to_import: PublicImportableEcoTaxaSampleResponseModel[],
        project: ProjectResponseModel,
        log: TaskLogger = async () => undefined,
        on_job_progress: (progress_pct: number | null, progress_msg: string | null) => Promise<void> = async () => undefined,
        on_job_started: (job_id: number | string) => Promise<void> = async () => undefined
    ): Promise<string[]> {
        const ecotaxa_instance_id = project.ecotaxa_instance_id as number;
        const ecotaxa_project_id = project.ecotaxa_project_id as number;
        const import_folder_prefix = "from_EcoPart"; // parent folder in user files

        if (!ecotaxa_project_id) throw new Error("No linked EcoTaxa project");

        // 1) Resolve account & instance
        const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
        if (!ecotaxa_instance) throw new Error("Ecotaxa instance not found");

        const ecotaxa_account = await this.getEcotaxaGenericAccountForInstance(ecotaxa_instance_id);
        if (!ecotaxa_account) throw new Error("Ecotaxa account not found");

        // 2) Get EcoTaxa project & check rights
        let ecotaxa_project: EcoTaxaProject;
        try {
            ecotaxa_project = await this.api_get_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, ecotaxa_project_id);
        } catch (error: any) {
            if (String(error?.message ?? error).includes("404")) {
                throw new Error("EcoTaxa project not found, cannot import samples");
            }
            throw error;
        }
        if (ecotaxa_project.highest_right !== "Manage") {
            throw new Error("Given EcoTaxa account is not manager in the EcoTaxa project and cannot import samples");
        }
        await log(`EcoTaxa project ${ecotaxa_project_id} on ${ecotaxa_instance.ecotaxa_instance_url}, the EcoPart account manages it`);

        // 3) Ensure user-files folder exists: from_EcoPart/<project_id>
        const destFolderAbsPath = await this.ensureUserFilesFolder(
            ecotaxa_instance.ecotaxa_instance_url,
            ecotaxa_account.ecotaxa_account_token,
            import_folder_prefix,
            project.project_id
        );
        // 4) Upload files for all samples
        const localPaths = samples_to_import.map((s) => s.local_folder_tsv_path);
        await this.uploadFilesToUserFolder(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, destFolderAbsPath, localPaths, log);
        // 5) Start import from that folder
        const { job_id } = await this.startImportFromFolder(
            ecotaxa_instance.ecotaxa_instance_url,
            ecotaxa_account.ecotaxa_account_token,
            ecotaxa_project_id,
            destFolderAbsPath
        );

        await log(`EcoTaxa import job ${job_id} started on the folder ${destFolderAbsPath}`);
        await on_job_started(job_id);

        // 6) Poll until done
        await this.pollJobUntilDone(ecotaxa_instance.ecotaxa_instance_url, ecotaxa_account.ecotaxa_account_token, job_id, { intervalMs: 2500, stallMinutes: 30, onProgress: on_job_progress });
        await log(`EcoTaxa import job ${job_id} done`);

        // Return uploaded filenames as a convenience
        const imported_sample_names = samples_to_import.map((s) => s.local_folder_tsv_path.split(path.sep).pop() as string);
        return imported_sample_names;
    }

    // Link an EcoTaxa project to an EcoPart project using transient admin credentials.
    // Logs in with the provided credentials, validates the project, adds the generic EcoPart
    // account as manager, then discards the token.
    async linkEcotaxaProjectWithTransientCredentials(
        ecotaxa_instance_id: number,
        ecotaxa_user_login: string,
        ecotaxa_user_password: string,
        ecotaxa_project_id: number,
        instrument_model: string
    ): Promise<{ ecotaxa_project_id: number; ecotaxa_project_name: string }> {
        // 1. Resolve instance
        const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
        if (!ecotaxa_instance) {
            throw new Error("Ecotaxa instance not found");
        }

        // 2. Login transiently — tokens are never persisted, and the EcoTaxa session is revoked once done
        const session = await this.api_ecotaxa_login(ecotaxa_instance.ecotaxa_instance_url, {
            ecopart_user_id: 0,
            ecotaxa_user_login,
            ecotaxa_user_password,
            ecotaxa_instance_id
        });
        try {
            return await this.linkEcotaxaProjectWithToken(ecotaxa_instance, session.access_token, ecotaxa_user_login, ecotaxa_project_id, instrument_model);
        } finally {
            if (session.refresh_token) {
                await this.api_ecotaxa_revoke_token(ecotaxa_instance.ecotaxa_instance_url, session.refresh_token).catch((error: Error) =>
                    console.log(new Date().toISOString(), `[linkEcotaxaProjectWithTransientCredentials] the transient EcoTaxa session could not be revoked (${error.message})`));
            }
        }
    }

    private async linkEcotaxaProjectWithToken(
        ecotaxa_instance: EcotaxaInstanceModel,
        token: string,
        ecotaxa_user_login: string,
        ecotaxa_project_id: number,
        instrument_model: string
    ): Promise<{ ecotaxa_project_id: number; ecotaxa_project_name: string }> {
        const ecotaxa_instance_id = ecotaxa_instance.ecotaxa_instance_id;

        // 3. Verify the EcoTaxa project exists and fetch it
        const ecotaxa_project = await this.api_get_ecotaxa_project(ecotaxa_instance.ecotaxa_instance_url, token, ecotaxa_project_id);
        if (!ecotaxa_project) {
            throw new Error("EcoTaxa project not found");
        }

        // 4. Check instrument compatibility
        this.ensureInstrumentsMatch(ecotaxa_project.instrument, instrument_model);

        // 5. Verify the provided account has manager rights or is an EcoTaxa admin
        if (ecotaxa_project.highest_right !== "Manage") {
            const me = await this.api_ecotaxa_me(ecotaxa_instance.ecotaxa_instance_url, token);
            const isEcotaxaAdmin = Array.isArray(me.can_do) && me.can_do.includes(3);
            if (!isEcotaxaAdmin) {
                console.log(new Date().toISOString(), `[linkEcotaxaProjectWithTransientCredentials] Account not manager and not admin: ecotaxa_user_login=${ecotaxa_user_login}, ecotaxa_project_id=${ecotaxa_project_id} (projid=${ecotaxa_project.projid}, title="${ecotaxa_project.title}"), highest_right="${ecotaxa_project.highest_right}", can_do=${JSON.stringify(me.can_do)}, instance_id=${ecotaxa_instance_id}`);
                throw new Error("EcoTaxa account is not manager in the ecotaxa project");
            }
        }

        // 6. Add the EcoPart generic account as manager and set CNN defaults
        await this.add_default_values_to_ecotaxa_project(ecotaxa_instance, { ecotaxa_account_token: token } as any, ecotaxa_project);

        return { ecotaxa_project_id: ecotaxa_project.projid as number, ecotaxa_project_name: ecotaxa_project.title as string };
    }

    // List all samples in an EcoTaxa project
    // GET /api/samples/search?project_ids={ecotaxa_project_id}&id_pattern=%25
    // id_pattern is required by the EcoTaxa API; "%" matches all sample names
    async api_ecotaxa_get_samples_in_project(baseUrl: string, token: string, ecotaxa_project_id: number): Promise<Array<{ sampleid: number; orig_id: string }>> {
        const samples = await this.http<Array<{ sampleid: number; orig_id: string }>>(
            `${baseUrl}api/samples/search?project_ids=${ecotaxa_project_id}&id_pattern=%25`,
            {
                method: "GET",
                headers: this.JSON_HEADERS(token),
            }
        );
        return samples ?? [];
    }

    // Get classification stats for a set of EcoTaxa samples
    // GET /api/samples/{sample_ids}/stats — returns one entry per sample id, with object counts by classification status
    async api_ecotaxa_get_taxa(baseUrl: string, token: string, taxon_ids: number[]): Promise<EcoTaxaTaxon[]> {
        if (taxon_ids.length === 0) return [];
        const taxa = await this.http<EcoTaxaTaxon[]>(
            `${baseUrl}api/taxon_set/query?ids=${taxon_ids.join("+")}`,
            { method: "GET", headers: this.JSON_HEADERS(token) }
        );
        return taxa ?? [];
    }

    async listManageableEcotaxaProjects(ecotaxa_account: EcotaxaAccountResponseModel, ecopart_instrument_model?: string): Promise<EcoTaxaSearchedProject[]> {
        const base_url = await this.getInstanceURL(ecotaxa_account.ecotaxa_account_instance_id);
        // EcoTaxa instrument of the EcoPart one (UVP6LP -> UVP6): an unknown instrument fits no project,
        // the same rule as ensureInstrumentsMatch when the link is saved.
        let ecotaxa_instrument: string | undefined;
        if (ecopart_instrument_model) {
            ecotaxa_instrument = Object.keys(this.instrument_mapping).find((key) => this.instrument_mapping[key].includes(ecopart_instrument_model));
            if (!ecotaxa_instrument) return [];
        }
        // for_managing: only the projects the account can manage (every project for an EcoTaxa admin).
        // fields: only what the picker shows; by default EcoTaxa returns every field (member lists,
        // free column mappings, classification settings) of every project, heavy for an admin account.
        const params = new URLSearchParams({ for_managing: "true", fields: "projid,title,status,instrument,objcount,pctvalidated" });
        if (ecotaxa_instrument) params.set("instrument_filter", ecotaxa_instrument);
        const projects = await this.http<EcoTaxaSearchedProject[]>(
            `${base_url}api/projects/search?${params.toString()}`,
            { method: "GET", headers: this.JSON_HEADERS(ecotaxa_account.ecotaxa_account_token) }
        );
        // instrument_filter matches a substring: keep the exact instrument only.
        return (projects ?? [])
            .filter((project) => !ecotaxa_instrument || project.instrument === ecotaxa_instrument)
            .map((project) => ({
                projid: project.projid,
                title: project.title,
                instrument: project.instrument ?? null,
                status: project.status ?? null,
                objcount: project.objcount ?? null,
                pctvalidated: project.pctvalidated ?? null,
            }));
    }

    async api_ecotaxa_query_object_set(baseUrl: string, token: string, ecotaxa_project_id: number, query: EcoTaxaObjectSetQuery): Promise<EcoTaxaObjectSetPage> {
        const params = new URLSearchParams();
        if (query.fields.length > 0) params.set("fields", query.fields.join(","));
        if (query.order_field) params.set("order_field", query.order_field);
        if (query.window_start !== undefined) params.set("window_start", String(query.window_start));
        if (query.window_size !== undefined) params.set("window_size", String(query.window_size));
        const page = await this.http<EcoTaxaObjectSetPage>(
            `${baseUrl}api/object_set/${ecotaxa_project_id}/query?${params.toString()}`,
            { method: "POST", headers: this.JSON_HEADERS(token), body: JSON.stringify(query.filters) }
        );
        return { total_ids: page?.total_ids ?? 0, object_ids: page?.object_ids ?? [], details: page?.details ?? [] };
    }

    async api_ecotaxa_get_sample_stats(baseUrl: string, token: string, ecotaxa_sample_ids: number[]): Promise<Array<{ sample_id: number; used_taxa: number[]; nb_unclassified: number; nb_validated: number; nb_dubious: number; nb_predicted: number; projid: number; }>> {
        if (ecotaxa_sample_ids.length === 0) return [];
        const ids = ecotaxa_sample_ids.join(",");
        const stats = await this.http<Array<{ sample_id: number; used_taxa: number[]; nb_unclassified: number; nb_validated: number; nb_dubious: number; nb_predicted: number; projid: number; }>>(
            // EcoTaxa route: sample_set/taxo_stats (the ids separated by any non-digit character).
            `${baseUrl}api/sample_set/taxo_stats?sample_ids=${ids}`,
            {
                method: "GET",
                headers: this.JSON_HEADERS(token),
            }
        );
        return stats ?? [];
    }

    // EcoTaxa reads id_pattern as a case-insensitive "contains" (`ilike '%name%'`): searching "omer2_1"
    // also answers "omer2_10". Only the samples named exactly as asked are kept, otherwise a deletion
    // or an export would reach the objects of other samples.
    private async resolveEcoTaxaSampleIds(baseUrl: string, token: string, ecotaxa_project_id: number, sample_names: string[]): Promise<{ sample_ids: number[], not_found: string[] }> {
        const sample_ids: number[] = [];
        const not_found: string[] = [];
        for (const name of sample_names) {
            const samples = await this.http<Array<{ sampleid: number; orig_id: string }>>(
                `${baseUrl}api/samples/search?project_ids=${ecotaxa_project_id}&id_pattern=${encodeURIComponent(name)}`,
                { method: "GET", headers: this.JSON_HEADERS(token) }
            );
            const matching = (samples ?? []).filter(s => s.orig_id === name);
            for (const s of matching) sample_ids.push(s.sampleid);
            if (matching.length === 0) not_found.push(name);
        }
        return { sample_ids, not_found };
    }

    // Query EcoTaxa objects by sample name in a project
    // GET /api/samples/search to resolve names → numeric IDs
    // POST /api/object_set/{project_id}/query with ProjectFilters.samples
    async api_ecotaxa_query_objects_by_sample(baseUrl: string, token: string, ecotaxa_project_id: number, sample_names: string[]): Promise<number[]> {
        // Step 1: resolve sample names to EcoTaxa numeric sample IDs
        const { sample_ids: sampleIds } = await this.resolveEcoTaxaSampleIds(baseUrl, token, ecotaxa_project_id, sample_names);
        if (sampleIds.length === 0) return [];

        // Step 2: query objects filtered by those sample IDs
        const queryResult = await this.http<{ object_ids: number[] }>(
            `${baseUrl}api/object_set/${ecotaxa_project_id}/query`,
            {
                method: "POST",
                headers: this.JSON_HEADERS(token),
                body: JSON.stringify({
                    samples: sampleIds.join(",")
                }),
            }
        );
        return queryResult?.object_ids ?? [];
    }

    // Delete EcoTaxa objects by their IDs
    // DELETE /api/object_set/ — body = list of object IDs
    async api_ecotaxa_delete_objects(baseUrl: string, token: string, objectIds: number[]): Promise<void> {
        await this.http(
            `${baseUrl}api/object_set/`,
            {
                method: "DELETE",
                headers: this.JSON_HEADERS(token),
                body: JSON.stringify(objectIds),
            }
        );
    }

    // Delete an EcoTaxa project
    // DELETE /api/projects/{project_id}
    async api_delete_ecotaxa_project(baseUrl: string, token: string, ecotaxa_project_id: number): Promise<void> {
        await this.http(
            `${baseUrl}api/projects/${ecotaxa_project_id}`,
            {
                method: "DELETE",
                headers: this.JSON_HEADERS(token),
            }
        );
    }

    // Export EcoTaxa objects via /object_set/export/general (project_id goes in the body).
    // When exclude_not_living=true, scope the export to descendants of biota
    // (taxo=ECOTAXA_BIOTA_TAXO_ID + taxochild=Y) so only living organisms are returned.
    // Downloads the produced file (TSV/zip) to dest_file_path.
    async exportObjectSetGeneral(project: ProjectResponseModel, sample_names: string[], exclude_not_living: boolean, dest_file_path: string, log: TaskLogger = async () => undefined): Promise<void> {
        const ecotaxa_instance_id = project.ecotaxa_instance_id as number;
        const ecotaxa_project_id = project.ecotaxa_project_id as number;
        if (!ecotaxa_project_id) throw new Error("No linked EcoTaxa project");
        if (!sample_names || sample_names.length === 0) throw new Error("No sample names provided for EcoTaxa export");

        const ecotaxa_instance = await this.getOneEcoTaxaInstance(ecotaxa_instance_id);
        if (!ecotaxa_instance) throw new Error("Ecotaxa instance not found");
        const baseUrl = ecotaxa_instance.ecotaxa_instance_url;

        const ecotaxa_account = await this.getEcotaxaGenericAccountForInstance(ecotaxa_instance_id);
        if (!ecotaxa_account) throw new Error("Ecotaxa account not found");
        const token = ecotaxa_account.ecotaxa_account_token;

        // Resolve sample names → EcoTaxa numeric sample ids
        const { sample_ids: sampleIds, not_found } = await this.resolveEcoTaxaSampleIds(baseUrl, token, ecotaxa_project_id, sample_names);
        if (sampleIds.length === 0) {
            throw new Error(`No EcoTaxa samples found in project ${ecotaxa_project_id} matching: ${sample_names.join(", ")}`);
        }
        await log(`${sample_names.length - not_found.length} of ${sample_names.length} sample(s) found in EcoTaxa project ${ecotaxa_project_id}${not_found.length > 0 ? `, not found and left out: ${not_found.join(", ")}` : ""}`);

        // Build the filters & request body for /object_set/export/general
        const filters: { [key: string]: string } = { samples: sampleIds.join(",") };
        if (exclude_not_living) {
            filters.taxo = `${ECOTAXA_BIOTA_TAXO_ID}`;
            filters.taxochild = "Y";
        }
        const body = {
            filters,
            request: {
                project_id: ecotaxa_project_id,
                split_by: "none",
                with_images: "none",
                with_internal_ids: false,
                with_types_row: false,
                only_annotations: false,
                out_to_ftp: false,
            }
        };

        const startResp = await this.http<{ job_id: number | string; errors?: string[] }>(
            `${baseUrl}api/object_set/export/general`,
            { method: "POST", headers: this.JSON_HEADERS(token), body: JSON.stringify(body) }
        );
        if (startResp.errors && startResp.errors.length > 0) {
            throw new Error(`EcoTaxa export rejected: ${startResp.errors.join("; ")}`);
        }
        const job_id = startResp.job_id;
        if (!job_id) throw new Error("EcoTaxa export did not return a job id");

        await log(`EcoTaxa export job ${job_id} started`);

        // Poll until the export job is done
        await this.pollJobUntilDone(baseUrl, token, job_id, { intervalMs: 2500, stallMinutes: 30 });
        await log(`EcoTaxa export job ${job_id} done, downloading its file`);

        // Download the produced file
        const fileResp = await this.fetchWithAgent(`${baseUrl}api/jobs/${job_id}/file`, {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!fileResp.ok) {
            const txt = await fileResp.text().catch(() => "");
            throw new Error(`Failed to download EcoTaxa export file for job ${job_id}: HTTP ${fileResp.status} - ${txt}`);
        }
        await fsPromises.mkdir(path.dirname(dest_file_path), { recursive: true });
        const buffer = Buffer.from(await fileResp.arrayBuffer());
        await fsPromises.writeFile(dest_file_path, buffer);
    }

}