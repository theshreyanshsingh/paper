export const SUPPORTED_VECTOR_DIMENSIONS = [1536, 3072] as const;

export type VectorDimension = (typeof SUPPORTED_VECTOR_DIMENSIONS)[number];
