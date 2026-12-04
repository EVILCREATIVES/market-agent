import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../auth";
import type { BrandReference, BrandSystem } from "./brand-builder-types";
import type { MediaJob, ProductWorkspace } from "./types";
import { PHOTOGRAPHY_INDEX, illustrationIndex, selectPhotographyReference, selectStudyReferences, type ArtworkStyle, type BrandArtworkCandidate } from "./brand-study-artwork.mjs";

export type ArtworkChoices = Record<string, ArtworkStyle>;
/** The two generated versions of one picture. */
export type ArtworkOptions = Partial<Record<ArtworkStyle, BrandReference>>;

export type ArtworkFormat = "png" | "svg";
export type GeneratedArtwork = { index: number; format: ArtworkFormat; job: MediaJob };
/** A mock-up composed by the model as HTML and CSS. `round` counts the look-and-revise passes it has had. */
export type MockupLayout = { index: number; frame: string; html: string; round: number; final: boolean; headline: string; copy: string };
export type ArtworkCatalog = { candidates?: BrandArtworkCandidate[]; generated?: GeneratedArtwork[]; suppliedLogo?: BrandReference; layouts?: MockupLayout[] };

export interface BrandArtwork {
  cover?: BrandReference;
  logo?: BrandReference;
  references: BrandReference[];
  applicationImages: (BrandReference | undefined)[];
  /** Per application study, the realistic and illustrated versions on offer; empty when a library image is used. */
  applicationOptions: ArtworkOptions[];
  photographyOptions: ArtworkOptions;
}

export function selectBrandArtwork(system: BrandSystem, catalog?: ArtworkCatalog, choices: ArtworkChoices = {}): BrandArtwork {
  const { candidates, generated = [], suppliedLogo } = catalog || {};
  const saved = system.design?.references || [];
  const current = candidates && new Set(candidates.map(({ id }) => id));
  const references = saved.filter(({ id }) => !current || current.has(id));
  const known = new Map(references.map((reference) => [reference.id, reference]));
  const pool = (candidates || []).map(({ id, name, source, role }) => known.get(id) || { id, name, source, observation: role });
  const uploads = pool.filter(({ source }) => source === "library");
  const existingCover = references.find(({ source }) => source === "library") || uploads[0] || references[0] || pool[0];
  function generatedReference(index: number) {
    const produced = generated.filter((item) => item.index === index && item.job.status === "complete" && item.job.assetUrl.startsWith("/api/media-asset?") && item.job.mimeType.startsWith("image/"))
      .sort((a, b) => b.job.updatedAt.localeCompare(a.job.updatedAt))[0]?.job;
    if (produced) {
      return { id: produced.id, name: index === PHOTOGRAPHY_INDEX || index === illustrationIndex(PHOTOGRAPHY_INDEX) ? "Imagery example" : produced.title, source: "generated" as const, observation: "Generated artwork", url: produced.assetUrl };
    }
  }
  const options = (index: number): ArtworkOptions => ({ photo: generatedReference(index), illustration: generatedReference(illustrationIndex(index)) });
  const chosen = (index: number, offered: ArtworkOptions) => offered[choices[index]] || offered.photo || offered.illustration;
  const assigned = selectStudyReferences(system, candidates);
  const applicationOptions = assigned.map((reference, index) => reference ? {} : options(index));
  const applicationImages = assigned.map((reference, index) => reference || chosen(index, applicationOptions[index]));
  const suppliedPhotography = selectPhotographyReference(system, candidates);
  const photographyOptions = suppliedPhotography ? {} : options(PHOTOGRAPHY_INDEX);
  const photography = suppliedPhotography || chosen(PHOTOGRAPHY_INDEX, photographyOptions);
  const cover = existingCover || photography || applicationImages.find(Boolean);
  const additions = [photography, cover, ...applicationImages].filter((item): item is BrandReference => Boolean(item));
  return { cover, logo: suppliedLogo, applicationImages, applicationOptions, photographyOptions, references: [...new Map([...additions, ...references].map((reference) => [reference.id, reference])).values()] };
}

export async function loadLibraryImage(id: string, signal?: AbortSignal) {
  const path = "/api/project-asset?id=" + encodeURIComponent(id);
  const bounded = (ms: number) => signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  const response = await apiFetch(path, { signal: bounded(9000) }).catch(() => undefined);
  if (response?.ok) return response;
  if (signal?.aborted) return;
  const preview = await apiFetch(path + "&mode=preview-url", { signal: bounded(5000) });
  if (!preview.ok) return;
  const { url } = await preview.json();
  if (typeof url === "string" && /^https:\/\//i.test(url)) {
    return fetch(url, { signal: bounded(12000), credentials: "omit", referrerPolicy: "no-referrer" });
  }
}

export async function loadBrandArtwork(projectId: string, version: number, signal?: AbortSignal) {
  const query = new URLSearchParams({ projectId, mode: "artwork", version: String(version) });
  const response = await apiFetch("/api/brand-builder?" + query, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Could not load saved project images.");
  return await response.json() as ArtworkCatalog;
}

export function useBrandArtwork(system: BrandSystem | null | undefined, workspace: ProductWorkspace, version: number, choices?: ArtworkChoices) {
  const enabled = Boolean(system);
  const key = `${workspace.id}:${version}`;
  const [loaded, setLoaded] = useState<{ key: string; catalog: ArtworkCatalog }>();
  const [previews, setPreviews] = useState<{ projectId: string; urls: Record<string, string> }>();
  const refreshArtwork = useCallback(async (signal?: AbortSignal) => {
    const catalog = await loadBrandArtwork(workspace.id, version, signal);
    if (!signal?.aborted) setLoaded({ key, catalog });
    return catalog;
  }, [key, version, workspace.id]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void refreshArtwork(controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [enabled, refreshArtwork, workspace.updatedAt]);
  const catalog = loaded?.key === key ? loaded.catalog : undefined;
  const waiting = Boolean(catalog?.generated?.some(({ job }) => ["approved", "running"].includes(job.status)));
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    const interval = window.setInterval(() => void refreshArtwork(controller.signal).catch(() => undefined), 8000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, [waiting, refreshArtwork]);
  const artwork = useMemo(() => system && selectBrandArtwork(system, catalog, choices), [system, catalog, choices]);
  // Library pictures the owner can put into a mock-up; their previews are loaded with the ones in use.
  const library = useMemo<BrandReference[]>(() => (catalog?.candidates || []).filter(({ mimeType }) => !String(mimeType || "").startsWith("image/svg"))
    .slice(0, 12).map(({ id, name, source, role }) => ({ id, name, source, observation: role || "" })), [catalog]);
  const libraryIds = JSON.stringify([...new Set([...(artwork?.references || []), artwork?.logo, ...library]
    .flatMap((item) => item?.source === "library" ? [item.id] : []))].sort());
  useEffect(() => {
    const ids = JSON.parse(libraryIds) as string[];
    if (!ids.length) return;
    const controller = new AbortController();
    const urls: string[] = [];
    setPreviews({ projectId: workspace.id, urls: {} });
    for (const id of ids) void (async () => {
      try {
        const response = await loadLibraryImage(id, controller.signal);
        if (!response?.ok) return;
        const blob = await response.blob();
        if (!blob.type.startsWith("image/") || controller.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        setPreviews((current) => current?.projectId === workspace.id ? { ...current, urls: { ...current.urls, [id]: url } } : current);
      } catch { /* Other images can still load if this file is unavailable. */ }
    })();
    return () => { controller.abort(); urls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [libraryIds, workspace.id]);

  const urlFor = (reference: BrandReference) => reference.source === "library"
    ? previews?.projectId === workspace.id ? previews.urls[reference.id] : undefined
    : reference.source === "generated" ? reference.url : workspace.sourceMedia.find(({ id, url }) => id === reference.id && /^https:\/\//i.test(url))?.url;
  return { artwork, urlFor, generated: catalog?.generated || [], layouts: catalog?.layouts, library, refreshArtwork };
}
