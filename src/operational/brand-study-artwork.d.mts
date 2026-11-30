import type { BrandReference, BrandSystem, BrandVisualSystem } from "./brand-builder-types";

export type BrandArtworkCandidate = Pick<BrandReference, "id" | "name" | "source"> & { role: string; tags: string[]; mimeType?: string };
export function brandStudyFormat(study: BrandVisualSystem["applications"][number]): "png" | "svg";
export function selectStudyReferences(system: BrandSystem, candidates?: BrandArtworkCandidate[]): (BrandReference | undefined)[];
