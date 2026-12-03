import type { BrandReference, BrandSystem, BrandVisualSystem } from "./brand-builder-types";

export type BrandArtworkCandidate = Pick<BrandReference, "id" | "name" | "source"> & { role: string; tags: string[]; mimeType?: string };
export const PHOTOGRAPHY_INDEX: -1;
export const STORYBOARD_INDEX: -5;
export const PHOTOGRAPHY_ILLUSTRATION_INDEX: -6;
export type ArtworkStyle = "photo" | "illustration";
export function illustrationIndex(index: number): number;
export function artworkSlot(index: number): { base: number; style: ArtworkStyle };
export const LOGO_CONCEPTS: { index: number; name: string; direction: string }[];
export function brandStudyFormat(study: BrandVisualSystem["applications"][number]): "png" | "svg";
export function selectStudyReferences(system: BrandSystem, candidates?: BrandArtworkCandidate[]): (BrandReference | undefined)[];
export function selectPhotographyReference(system: BrandSystem, candidates?: BrandArtworkCandidate[]): BrandReference | undefined;
