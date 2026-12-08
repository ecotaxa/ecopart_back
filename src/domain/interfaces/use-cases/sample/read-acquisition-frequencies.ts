import { PublicTaskResponseModel } from "../../../entities/task";
import { UserUpdateModel } from "../../../entities/user";

export interface ReadAcquisitionFrequenciesRequestModel {
    project_ids?: number[];     // empty or absent: every project
    force?: boolean;            // also read again the samples that already have their frequency
}

export interface ReadAcquisitionFrequenciesUseCase {
    execute(current_user: UserUpdateModel, request: ReadAcquisitionFrequenciesRequestModel): Promise<PublicTaskResponseModel>;
}
