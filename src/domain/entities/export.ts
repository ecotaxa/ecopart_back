// Format of a table EcoPart generates in an export archive. Only the particle table of the binned
// export is offered in both: the metadata tables of every product are always TSV. The files copied
// as imported (particle archives, vignettes, instrument configuration, CTD files, EcoTaxa archives)
// are not tables.
export type ExportTableFormat = "tsv" | "parquet";
