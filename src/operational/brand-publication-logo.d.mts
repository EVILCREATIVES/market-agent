import type { BrandReference } from "./brand-builder-types";
import type { BrandIdentity, BrandLogoVariant, ProductWorkspace, ProjectAsset } from "./types";

export function publicationLogos(brand?: Partial<BrandIdentity>): BrandLogoVariant[];
export function libraryBrandLogo(workspace: ProductWorkspace, assets: ProjectAsset[]): BrandReference | undefined;
