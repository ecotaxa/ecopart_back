import { EcoTaxaImportStatusModel, EcoTaxaImportStatusRequestModel, EcoTaxaSampleSummary, MinimalSampleRequestModel, PrivateSampleUpdateModel, PublicSampleModel, SampleIdModel, SampleRequestCreationModel, SampleTypeModel, SampleTypeRequestModel, SampleUpdateModel, VisualQualityCheckStatusModel, VisualQualityCheckStatusRequestModel, } from "../../../domain/entities/sample";
import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";
import { EcoTaxaHistogramState, EcoTaxaImportedSample, ExploreSampleQuery, ExploreSampleRow, StoredEcoTaxaHistogram, StoredEcoTaxaStats } from "../../../domain/entities/explore";
import { ProjectStatsSampleRow } from "../../../domain/entities/project-stats";
//import { PreparedSearchOptions, SearchResult } from "../../../domain/entities/search";
//SampleTypeModel, SampleTypeRequestModel, SampleRequestModel, SampleUpdateModel, SampleResponseModel, QualityCheckStatusRequestModel, QualityCheckStatusModel 
export interface SampleDataSource {
    createOne(sample: SampleRequestCreationModel): Promise<number>;
    createMany(samples: SampleRequestCreationModel[]): Promise<number[]>;
    getOne(sample: MinimalSampleRequestModel): Promise<PublicSampleModel | null>;
    deleteOne(sample: SampleIdModel): Promise<number>;
    getAll(options: PreparedSearchOptions): Promise<SearchResult<PublicSampleModel>>;
    getEcoTaxaSampleSummaries(options: PreparedSearchOptions): Promise<SearchResult<EcoTaxaSampleSummary>>;
    updateOne(sample: PrivateSampleUpdateModel): Promise<number>;
    updateMany(sampleData: Partial<SampleUpdateModel>, filter: MinimalSampleRequestModel): Promise<number>;
    getSampleType(sampleType: SampleTypeRequestModel): Promise<SampleTypeModel | null>;
    getVisualQCStatus(visualQCStatus: VisualQualityCheckStatusRequestModel): Promise<VisualQualityCheckStatusModel | null>;
    getEcoTaxaImportStatus(ecotaxaImportStatus: EcoTaxaImportStatusRequestModel): Promise<EcoTaxaImportStatusModel | null>;
    deleteOneEcoTaxaSample(sample: SampleIdModel): Promise<number>;
    // The light rows of the Explore selection, every matching sample, ordered by id.
    getExploreSamples(query: ExploreSampleQuery): Promise<ExploreSampleRow[]>;
    // Every sample of the project, as the light rows of its statistics, ordered by id.
    getProjectStatsSamples(project_id: number): Promise<ProjectStatsSampleRow[]>;
    // Samples per project (one GROUP BY); null covers every project. Projects without samples are absent.
    countSamplesPerProject(project_ids: number[] | null): Promise<Map<number, number>>;
    // EcoTaxa classification counts kept per sample (table sample_ecotaxa_stats).
    getEcoTaxaStats(sample_ids: number[]): Promise<StoredEcoTaxaStats[]>;
    upsertEcoTaxaStats(stats: StoredEcoTaxaStats[]): Promise<void>;
    // Every sample imported in EcoTaxa, with the date its stats were last read (null when never).
    listEcoTaxaImportedSamples(): Promise<(EcoTaxaImportedSample & { fetched_utc_date_time: string | null })[]>;
    // EcoTaxa objects counted per category and depth bin (table sample_ecotaxa_histogram).
    getEcoTaxaHistograms(sample_ids: number[]): Promise<StoredEcoTaxaHistogram[]>;
    upsertEcoTaxaHistogram(histogram: StoredEcoTaxaHistogram): Promise<void>;
    // Every sample imported in EcoTaxa, with its stats counts and what its histogram was read with (no bins).
    listEcoTaxaHistogramStates(): Promise<EcoTaxaHistogramState[]>;
}