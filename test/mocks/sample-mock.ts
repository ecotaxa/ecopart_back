import { EcoTaxaSampleSummary, SampleRequestCreationModel, PublicHeaderSampleResponseModel, PublicSampleModel, SampleTypeModel, Uvp5WorkFilesCheckModel, VisualQualityCheckStatusModel } from "../../src/domain/entities/sample";
import { PerImageColumns, SampleSourceQcMetadata } from "../../src/domain/entities/sample-qc-graph";
import { SearchResult } from "../../src/domain/entities/search";
import { EcoTaxaHistogramState, EcoTaxaImportedSample, ExploreSampleRow, StoredEcoTaxaHistogram, StoredEcoTaxaStats } from "../../src/domain/entities/explore";
import { ProjectStatsSampleRow } from "../../src/domain/entities/project-stats";
import { CtdRows } from "../../src/domain/entities/ctd";
import { Uvp5PivotReport } from "../../src/domain/entities/pivot";
import { PivotImageRecord } from "../../src/domain/entities/binned-export";
import { PivotImages, SampleRepository } from "../../src/domain/interfaces/repositories/sample-repository";

export class MockSampleRepository implements SampleRepository {
    formatSampleToImport(): Promise<SampleRequestCreationModel> {
        throw new Error("Method not implemented for formatSampleToImport");
    }
    createSample(): Promise<number> {
        throw new Error("Method not implemented  for createSample");
    }
    createManySamples(): Promise<number[]> {
        throw new Error("Method not implemented for createManySamples");
    }
    ensureFolderExists(): Promise<void> {
        throw new Error("Method not implemented for ensureFolderExists");
    }
    listImportableSamples(): Promise<PublicHeaderSampleResponseModel[]> {
        throw new Error("Method not implemented for listImportableSamples");
    }
    explainNotImportableSamples(): Promise<Map<string, string>> {
        throw new Error("Method not implemented for explainNotImportableSamples");
    }
    UVP6copySamplesToImportFolder(): Promise<void> {
        throw new Error("Method not implemented for UVP6copySamplesToImportFolder");
    }
    UVP5copySamplesToImportFolder(): Promise<void> {
        throw new Error("Method not implemented for UVP5copySamplesToImportFolder");
    }
    deleteSamplesFromImportFolder(): Promise<string[]> {
        throw new Error("Method not implemented for deleteSamplesFromImportFolder");
    }
    getSample(): Promise<PublicSampleModel | null> {
        throw new Error("Method not implemented for getSample");
    }
    deleteSample(): Promise<number> {
        throw new Error("Method not implemented for deleteSample");
    }
    deleteSampleFromStorage(): Promise<number> {
        throw new Error("Method not implemented for deleteSampleFromStorage");
    }
    standardGetSamples(): Promise<SearchResult<PublicSampleModel>> {
        throw new Error("Method not implemented for standardGetSamples");
    }
    standardGetEcoTaxaSampleSummaries(): Promise<SearchResult<EcoTaxaSampleSummary>> {
        throw new Error("Method not implemented for standardGetEcoTaxaSampleSummaries");
    }
    getSampleType(): Promise<SampleTypeModel | null> {
        throw new Error("Method not implemented for getSampleType");
    }
    getVisualQCStatus(): Promise<VisualQualityCheckStatusModel | null> {
        throw new Error("Method not implemented for getVisualQCStatus");
    }
    deleteEcoTaxaSamplesFromDb(): Promise<number> {
        throw new Error("Method not implemented for deleteEcoTaxaSamplesFromDb");
    }
    listImportableEcoTaxaSamples(): Promise<any[]> {
        throw new Error("Method not implemented for listImportableEcoTaxaSamples");
    }
    createManyEcoTaxaSamples(): Promise<number> {
        throw new Error("Method not implemented for createManyEcoTaxaSamples");
    }
    setEcoTaxaImportState(): Promise<number> {
        throw new Error("Method not implemented for setEcoTaxaImportState");
    }
    listImportableCTDSamples(): Promise<import("../../src/domain/entities/sample").ImportableCTDSampleModel[]> {
        throw new Error("Method not implemented for listImportableCTDSamples");
    }
    importCTDSamples(): Promise<void> {
        throw new Error("Method not implemented for importCTDSamples");
    }
    deleteImportedCTDSamplesFromDb(): Promise<void> {
        throw new Error("Method not implemented for deleteImportedCTDSamplesFromDb");
    }
    standardUpdateManySamples(): Promise<number> {
        throw new Error("Method not implemented for standardUpdateManySamples");
    }
    getSamplesByIds(): Promise<PublicSampleModel[]> {
        throw new Error("Method not implemented for getSamplesByIds");
    }
    listRawFilesForSample(): Promise<string[]> {
        throw new Error("Method not implemented for listRawFilesForSample");
    }
    getCTDFileAbsolutePath(): string {
        throw new Error("Method not implemented for getCTDFileAbsolutePath");
    }
    countSamplesPerProject(): Promise<Map<number, number>> {
        throw new Error("Method not implemented for countSamplesPerProject");
    }
    countEcotaxaSamplesPerProject(): Promise<Map<number, number>> {
        throw new Error("Method not implemented for countEcotaxaSamplesPerProject");
    }
    countBlackParticulesUvp6(): Promise<number> {
        throw new Error("Method not implemented for countBlackParticulesUvp6");
    }
    getPerImageRecords(): Promise<PerImageColumns> {
        throw new Error("Method not implemented for getPerImageRecords");
    }
    getPerImageRecordsFromSource(): Promise<PerImageColumns> {
        throw new Error("Method not implemented for getPerImageRecordsFromSource");
    }
    getSourceFilterMetadata(): Promise<SampleSourceQcMetadata> {
        throw new Error("Method not implemented for getSourceFilterMetadata");
    }
    checkUvp6SourceMetadataIni(): Promise<string[]> {
        throw new Error("Method not implemented for checkUvp6SourceMetadataIni");
    }
    getSourceMaxPressure(): Promise<number | null> {
        throw new Error("Method not implemented for getSourceMaxPressure");
    }
    checkUvp5WorkFiles(): Promise<Uvp5WorkFilesCheckModel> {
        throw new Error("Method not implemented for checkUvp5WorkFiles");
    }
    setSampleVisualQc(): Promise<number> {
        throw new Error("Method not implemented for setSampleVisualQc");
    }
    generateUvp5Pivot(): Promise<Uvp5PivotReport> {
        throw new Error("Method not implemented for generateUvp5Pivot");
    }
    getPivotConverterVersion(): Promise<string | null> {
        throw new Error("Method not implemented for getPivotConverterVersion");
    }
    getPivotImages(): Promise<PivotImages> {
        throw new Error("Method not implemented for getPivotImages");
    }
    readPivotImages(): AsyncIterable<PivotImageRecord> {
        throw new Error("Method not implemented for readPivotImages");
    }
    getExploreSamples(): Promise<ExploreSampleRow[]> {
        throw new Error("Method not implemented for getExploreSamples");
    }
    getProjectStatsSamples(): Promise<ProjectStatsSampleRow[]> {
        throw new Error("Method not implemented for getProjectStatsSamples");
    }
    getPivotFileStamp(): Promise<string | null> {
        throw new Error("Method not implemented for getPivotFileStamp");
    }
    getCtdFileStamp(): Promise<string | null> {
        throw new Error("Method not implemented for getCtdFileStamp");
    }
    getCtdRows(): Promise<CtdRows> {
        throw new Error("Method not implemented for getCtdRows");
    }
    updateParticleStats(): Promise<number> {
        throw new Error("Method not implemented for updateParticleStats");
    }
    readAcquisitionFrequency(): Promise<number | null> {
        throw new Error("Method not implemented for readAcquisitionFrequency");
    }
    updateAcquisitionFrequency(): Promise<number> {
        throw new Error("Method not implemented for updateAcquisitionFrequency");
    }
    getEcoTaxaStats(): Promise<StoredEcoTaxaStats[]> {
        throw new Error("Method not implemented for getEcoTaxaStats");
    }
    saveEcoTaxaStats(): Promise<void> {
        throw new Error("Method not implemented for saveEcoTaxaStats");
    }
    listEcoTaxaImportedSamples(): Promise<(EcoTaxaImportedSample & { fetched_utc_date_time: string | null })[]> {
        throw new Error("Method not implemented for listEcoTaxaImportedSamples");
    }
    getEcoTaxaHistograms(): Promise<StoredEcoTaxaHistogram[]> {
        throw new Error("Method not implemented for getEcoTaxaHistograms");
    }
    saveEcoTaxaHistogram(): Promise<void> {
        throw new Error("Method not implemented for saveEcoTaxaHistogram");
    }
    listEcoTaxaHistogramStates(): Promise<EcoTaxaHistogramState[]> {
        throw new Error("Method not implemented for listEcoTaxaHistogramStates");
    }
}

// export class DeleteSample implements DeleteSampleUseCase