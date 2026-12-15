import { BinnedExportBinMode, BinnedExportSizeClasses } from "../../../entities/binned-export";
import { ExportTableFormat } from "../../../entities/export";
import { PublicTaskResponseModel } from "../../../entities/task";
import { UserUpdateModel } from "../../../entities/user";

export interface ExportBinnedDataRequestModel {
    sample_ids: number[];
    bin_mode?: BinnedExportBinMode;    // default "auto"
    bin_size_m?: number;               // depth step, default 5 m
    bin_size_h?: number;               // time step, default 1 h
    // Same opt-out of the visual-QC gate as the raw export.
    skip_not_validated?: boolean;
    // Format of the particle table: "tsv" (default) or "parquet". The metadata tables are always TSV.
    format?: ExportTableFormat;
    // Adds the black_count_ and black_intensity_ blocks: the objects of the black images by size class.
    black_blocks?: boolean;
    // Size classes of the particle table: "detailed" (default, 45 classes) or "reduced" (15 classes).
    size_classes?: BinnedExportSizeClasses;
}

export interface ExportBinnedDataUseCase {
    execute(current_user: UserUpdateModel, request: ExportBinnedDataRequestModel): Promise<PublicTaskResponseModel>;
}
