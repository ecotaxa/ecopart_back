// Terms of the NERC Vocabulary Server (NVS) describing the parameters EcoPart computes: P02 is the
// SeaDataNet parameter discovery vocabulary, P03 the broader groups. The matching was proposed by Léo
// (December 2026); its use for the biovolume is to be confirmed. The front keeps its own copy for the Explore graphs (`parameterVocabulary.ts`).
export interface VocabularyTerm {
    collection: "P02" | "P03";
    code: string;
    label: string;                      // preferred label in NVS, kept verbatim
}

export interface ParameterVocabulary {
    parameter: VocabularyTerm;
    group: VocabularyTerm;
}

// Not P02 TVLT, of the same group: it is the raw output (voltages, counts) of optical sensors.
export const PARTICLE_VOCABULARY: ParameterVocabulary = {
    parameter: { collection: "P02", code: "ABAG", label: "Suspended particulate material aggregates" },
    group: { collection: "P03", code: "G015", label: "Suspended particulate material" },
};

export const vocabularyUrn = (term: VocabularyTerm): string => `SDN:${term.collection}::${term.code}`;

export const vocabularyUrl = (term: VocabularyTerm): string => `https://vocab.nerc.ac.uk/collection/${term.collection}/current/${term.code}/`;
