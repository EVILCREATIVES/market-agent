export type BrandFace = "both" | "neither" | "first" | "second" | "first-contradiction" | "second-contradiction";
export type BrandLayout = "split" | "poster" | "editorial";
export type BrandTypeStyle = "modern" | "serif" | "condensed" | "mono";

export interface BrandTheme {
  paper: string;
  ink: string;
  accent: string;
  layout: BrandLayout;
  typeStyle: BrandTypeStyle;
  direction: string;
}

export interface BrandPreview {
  headline: string;
  copy: string;
  action: string;
  imagery: string;
}

export interface BrandDirection {
  id: string;
  title: string;
  thesis: string;
  payoff: string;
  tradeoff: string;
  proof: string;
  focus: BrandFace;
  preview: BrandPreview;
  theme: BrandTheme;
}

export interface BrandSourceRecord {
  id: string;
  label: string;
  url: string;
  excerpt: string;
  kind: "project" | "market";
}

export interface BrandFoundation {
  origin: string;
  belief: string;
  character: string;
  commitment: string;
  openQuestion: string;
  axis: BrandDiscovery["axis"];
  readings: { face: BrandFace; interpretation: string; consequence: string }[];
}

export interface BrandDiscovery {
  brandName: string;
  audience: string;
  reality: string;
  unknown: string;
  axis: { domain: string; first: string; second: string; notFirst: string; notSecond: string };
  directions: BrandDirection[];
  sources: BrandSourceRecord[];
  marketSearched?: boolean;
}

export interface BrandSection {
  id: string;
  text: string;
  example: string;
  sourceIds: string[];
  meaning?: BrandMeaning;
}

export interface BrandMeaning {
  face: BrandFace;
  consequence: string;
}

export interface BrandCubeFace {
  face: BrandFace;
  name?: string;
  story: string;
  boundary: string;
  preview: BrandPreview;
}

export interface BrandWord {
  id: string;
  face: BrandFace;
  word: string;
  meaning: string;
  application: string;
  kind?: "word" | "sign";
  term?: BrandTerm;
  form?: "frame" | "repeat" | "line" | "field" | "cluster" | "gesture";
  links: { id: string; reason: string; relation?: string }[];
}

export type BrandTerm = "first" | "second" | "notFirst" | "notSecond";
export type PaletteRole = "primary" | "secondary" | "accent" | "paper" | "ink";

export interface BrandReference {
  id: string;
  name: string;
  source: "connected" | "library" | "generated";
  observation: string;
  url?: string;
}

export interface BrandVisualSystem {
  style: string;
  rationale: string;
  logo: { clearSpace: string; minimumSize: string; placement: string; background: string; misuse: string };
  palette: { role: PaletteRole; value: string; origin: "confirmed" | "saved" | "proposed"; use: string }[];
  typography: { role: string; family: string; origin: "saved" | "proposed"; use: string; weight: number; size: number; lineHeight: number }[];
  photography: { subject: string; lighting: string; framing: string; treatment: string; avoid: string; /** One example picture, described for an image model. */ scene?: string };
  references: BrandReference[];
  composition: { grid: string; spacing: string; hierarchy: string; graphics: string; columns: number; gutter: number; margin: number };
  motion: { timing: string; transition: string; avoid: string };
  /** Choices the writer left to the owner. */
  openDecisions?: { question: string; why: string; options?: string[] }[];
  applications: { /** The picture, described for an image model, and what must not appear in it. */ scene?: string; avoidInScene?: string; audience?: string; context?: string; format: string; headline: string; copy: string; rule: string; layout: BrandLayout; referenceId: string; artworkKind?: "photo" | "illustration" | "vector" }[];
}

export interface BrandSystem {
  name: string;
  idea: string;
  mission?: string;
  manifesto?: string;
  messaging?: {
    primary: string;
    nameUse: string;
    audiences: { audience: string; promise: string; proof: string; sourceIds: string[] }[];
  };
  review?: { observation: string; why: string; proposal: string }[];
  /** Questions only the owner can settle, asked in the Studio. Answers feed the next draft. */
  openDecisions?: { id: string; area: string; question: string; why: string; options?: string[] }[];
  design?: BrandVisualSystem;
  depth?: { first: string; second: string; vertices: { term: BrandTerm; depth: "first" | "second"; name: string; expression: string }[] };
  theme: BrandTheme;
  sections: BrandSection[];
  faces: BrandCubeFace[];
  words: BrandWord[];
  guidelines: {
    logo: string;
    palette: string;
    type: string;
    imagery: string;
    layout: string;
    avoid: string;
    motion: string;
  };
  guidelineMeanings?: { rule: keyof BrandSystem["guidelines"]; meaning: BrandMeaning }[];
  checks: string[];
}

export interface BrandFocus {
  face: BrandFace;
  context: string;
  reason: string;
  author: string;
  at: string;
  version: number;
}

export interface BrandLesson {
  id: string;
  section: string;
  context: string;
  verdict: "keep" | "avoid";
  example: string;
  reason: string;
  at: string;
}

export interface BrandApproval {
  version: number;
  directionId: string;
  by: string;
  at: string;
  system: BrandSystem;
  axis: BrandDiscovery["axis"];
  sources: BrandSourceRecord[];
  foundation?: BrandFoundation;
  /** Answers given to the "Before it goes out" questions at approval. Skipped questions are absent. */
  checks?: { question: string; answer: string }[];
}

export interface BrandDraft {
  brief: string;
  directionId: string;
  discovery: BrandDiscovery | null;
  system: BrandSystem | null;
  artDirectionId?: string;
  dirty: boolean;
  reviewed: string[];
  corrections?: Record<string, { text: string; example: string; mission?: string; manifesto?: string }>;
  foundation?: BrandFoundation;
  /** When the current draft was written. */
  builtAt?: string;
}

export interface BrandMethod {
  section: string;
  version: number;
  instructions: string;
  good: string;
  bad: string;
  reject: string;
}

export interface BrandBuilderData {
  revision: number;
  draft: BrandDraft;
  approved: BrandApproval | null;
  history: { version: number; by: string; at: string; idea: string }[];
  focus: BrandFocus[];
  focusHistory?: BrandFocus[];
  memory: BrandLesson[];
  /** For each picture (by slot index), whether the owner chose the realistic or the illustrated version. */
  artChoices?: Record<string, "photo" | "illustration">;
  /** The owner's answers to open decisions. */
  decisions?: { question: string; answer: string; at: string }[];
  /** Links of Figma references removed from the guidelines. */
  styleReference?: string; hiddenReferences?: string[];
  guide?: {
    flow?: "interview" | "revision";
    status: "question" | "ready" | "building" | "done";
    question: string;
    answers: { question: string; answer: string }[];
  } | null;
  workspaceRevision?: number;
  workspacePatch?: Partial<ProductWorkspace>;
}

import type { ProductWorkspace } from "./types";
