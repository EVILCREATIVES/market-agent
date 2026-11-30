import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../auth";
import type { BrandReference, BrandSystem } from "./brand-builder-types";
import type { MediaJob, ProductWorkspace } from "./types";
import { PHOTOGRAPHY_INDEX, selectPhotographyReference, selectStudyReferences, type BrandArtworkCandidate } from "./brand-study-artwork.mjs";

export type ArtworkFormat = "png" | "svg";
export type GeneratedArtwork = { index: number; format: ArtworkFormat; job: MediaJob };
export type ArtworkCatalog = { candidates?: BrandArtworkCandidate[]; generated?: GeneratedArtwork[]; suppliedLogo?: BrandReference };

export interface BrandArtwork {
  cover?: BrandReference;
  logo?: BrandReference;
  references: BrandReference[];
  applicationImages: (BrandReference | undefined)[];
}

export function selectBrandArtwork(system: BrandSystem, catalog?: ArtworkCatalog): BrandArtwork {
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
      return { id: produced.id, name: index === PHOTOGRAPHY_INDEX ? "Photography study" : produced.title, source: "generated" as const, observation: "Generated artwork", url: produced.assetUrl };
    }
  }
  const applicationImages = selectStudyReferences(system, candidates).map((reference, index) => reference || generatedReference(index));
  const photography = selectPhotographyReference(system, candidates) || generatedReference(PHOTOGRAPHY_INDEX);
  const cover = existingCover || photography || applicationImages.find(Boolean);
  const additions = [photography, cover, ...applicationImages].filter((item): item is BrandReference => Boolean(item));
  return { cover, logo: suppliedLogo, applicationImages, references: [...new Map([...additions, ...references].map((reference) => [reference.id, reference])).values()] };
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

export function useBrandArtwork(system: BrandSystem | null | undefined, workspace: ProductWorkspace, version: number) {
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
  const artwork = useMemo(() => system && selectBrandArtwork(system, catalog), [system, catalog]);
  const libraryIds = JSON.stringify([...new Set([...(artwork?.references || []), artwork?.logo]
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
  return { artwork, urlFor, generated: catalog?.generated || [], refreshArtwork };
}
