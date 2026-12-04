import { instruction } from "./ai-prompts.mjs";
import { mediaSetting, modelFor, providerFor, tokenLimit } from "./ai-model-catalog.mjs";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { get, put } from "@vercel/blob";
import { getPool, loadApprovedBrandForProject } from "./db.mjs";
import { approvedBrandInstructions } from "./brand-canon.mjs";
import { getMediaBudgetSummary, getUserMediaBudgetCents, updateUserMediaBudget } from "./media-budget.mjs";
import { assertSafeSvgMarkup } from "./svg-safety.mjs";
import { googleCreditMessage, googleHeaders, googleInteractionsUrl, googleModelUrl, imageStepsFromContent, normalizeGoogleProject, usesGoogleCloud } from "./google-api.mjs";

// Maximum estimates in cents. Google publishes per-image prices by resolution. OpenAI bills image tokens
// and publishes no per-image table for these models, so its ceilings are deliberately generous; the
// recorded actual cost always comes from the provider's reported usage.
const GOOGLE_IMAGE_CENTS = { "1K": 5, "2K": 7, "4K": 14 };
const OPENAI_QUALITY_CENTS = { low: 3, medium: 8, high: 20, xhigh: 35, max: 50 };
const OPENAI_RESOLUTION_FACTOR = { "1K": 1, "2K": 2.5, "4K": 5 };
const VIDEO_CENTS_PER_SECOND = { "360p": 2.3, "720p": 7, "1080p": 10.4, "4k": 20.9 };
const VECTOR_ESTIMATE_CENTS = 50;

export async function listMediaJobs(userId, projectId, env = process.env) {
  const safeProjectId = requiredText(projectId, "Choose a project first.", 200);
  const result = await getPool(env).query(
    `SELECT * FROM market_agent_media_jobs
     WHERE user_id = $1 AND project_id = $2 AND COALESCE(usage ? 'hidden', false) = false
     ORDER BY created_at DESC
     LIMIT 100`,
    [userId, safeProjectId],
  );

  const jobs = [];
  for (const row of result.rows) {
    if (row.status === "running" && row.external_id && row.kind === "video") {
      jobs.push(await syncVideoJob(row, env));
    } else {
      jobs.push(serializeJob(row, env));
    }
  }

  return {
    jobs,
    summary: await getMediaBudgetSummary(userId, env),
    configured: !textOnlyAccess(env) && Boolean(env.GOOGLE_GENERATIVE_AI_API_KEY || env.OPENAI_API_KEY),
    videoConfigured: !textOnlyAccess(env) && Boolean(env.GOOGLE_GENERATIVE_AI_API_KEY) && (!usesGoogleCloud(env) || Boolean(normalizeGoogleProject(env.GOOGLE_CLOUD_PROJECT))),
  };
}

export async function prepareMediaJob(userId, payload, env = process.env, artwork) {
  if (textOnlyAccess(env)) throw httpError(403, artwork ? "Connect your own image-generation API to create brand artwork." : "Image and video creation require your own connected API. The demo and managed plan are text-only.");
  const projectId = requiredText(payload?.projectId, "Choose a project first.", 200);
  const kind = payload?.kind === "video" ? "video" : payload?.kind === "image" ? "image" : "";
  if (!kind) throw httpError(400, "Choose image or video.");
  const vector = artwork?.format === "svg";
  if (artwork && !env.OPENAI_API_KEY && !env.GOOGLE_GENERATIVE_AI_API_KEY && !(vector && env.ANTHROPIC_API_KEY)) throw httpError(403, "Connect your own image-generation API first.");

  const recentRuns = Array.isArray(payload?.recentRuns) ? payload.recentRuns.slice(0, 3) : [];
  const direction = String(payload?.direction || "").trim().slice(0, 1500);
  const sourceAssetId = String(payload?.sourceAssetId || "").trim().slice(0, 100);
  if (sourceAssetId) {
    const source = await getPool(env).query(
      `SELECT id FROM market_agent_project_assets
       WHERE id = $1 AND user_id = $2 AND project_id = $3 AND asset_kind = 'image' LIMIT 1`,
      [sourceAssetId, userId, projectId],
    );
    if (!source.rows[0]) throw httpError(400, "The source image could not be used for this adaptation.");
  }
  const prompt = artwork?.prompt || buildMediaPrompt(kind, { ...(payload?.workspace || {}), creativeBrand: await loadApprovedBrandForProject(userId, projectId, env) }, recentRuns, direction, env);
  const previous = artwork && (await getPool(env).query(
    `SELECT * FROM market_agent_media_jobs WHERE user_id = $1 AND project_id = $2
      AND usage->'brandArtwork'->>'signature' = $3 AND usage->'brandArtwork'->>'format' = $4 ORDER BY created_at DESC LIMIT 1`,
    [userId, projectId, artwork.signature, artwork.format],
  )).rows[0];
  // Asked for by hand ("Regenerate"), a finished picture is made again; only work still under way is returned as is.
  const settled = previous && ["cancelled", "failed", ...(artwork.automatic ? [] : ["complete"])].includes(previous.status);
  if (previous && (!settled || artwork.automatic && previous.status === "failed")) return { job: serializeJob(previous, env) };
  const artworkId = artwork && createHash("sha256").update(JSON.stringify([userId, projectId, artwork.signature, artwork.format, previous?.id || ""])).digest("hex");
  const metadata = artwork ? { brandArtwork: { signature: artwork.signature, format: artwork.format, ...(Number.isInteger(artwork.slot) ? { slot: artwork.slot } : {}) } } : {};
  const imageTask = sourceAssetId ? "media.edit" : "media.image";
  const job = {
    id: artworkId || randomUUID(),
    userId,
    projectId,
    kind,
    title: artwork?.title || (kind === "image" ? "Campaign-ready image" : "Short campaign video"),
    prompt,
    aspectRatio: artwork?.aspectRatio || (kind === "image" ? "4:5" : "9:16"),
    resolution: kind === "video" ? mediaSetting(env, "media.video", "resolution") : vector ? "1K" : mediaSetting(env, imageTask, "resolution"),
    durationSeconds: kind === "video" ? mediaSetting(env, "media.video", "durationSeconds") : null,
    sourceAssetId,
  };
  job.estimatedCostCents = vector ? VECTOR_ESTIMATE_CENTS : kind === "image" ? imageEstimateCents(env, imageTask, job.resolution) : videoEstimateCents(job.resolution, job.durationSeconds);

  const result = await getPool(env).query(
    `INSERT INTO market_agent_media_jobs
      (id, user_id, project_id, kind, title, prompt, aspect_ratio, resolution,
       duration_seconds, estimated_cost_cents, source_asset_id, usage)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
     ON CONFLICT (id) DO NOTHING
     RETURNING *`,
    [job.id, job.userId, job.projectId, job.kind, job.title, job.prompt, job.aspectRatio,
      job.resolution, job.durationSeconds, job.estimatedCostCents, job.sourceAssetId, JSON.stringify(metadata)],
  );
  const row = result.rows[0] || (await getPool(env).query("SELECT * FROM market_agent_media_jobs WHERE id=$1 AND user_id=$2", [job.id, userId])).rows[0];
  return { job: serializeJob(row, env), summary: await getMediaBudgetSummary(userId, env) };
}

export async function brandArtworkJobs(userId, projectId, signatures, env = process.env) {
  if (!signatures.length) return [];
  await getPool(env).query(
    `UPDATE market_agent_media_jobs SET status='failed', error='Artwork generation timed out. Retry to start a new attempt.', updated_at=NOW()
      WHERE user_id=$1 AND project_id=$2 AND status='running' AND updated_at < NOW() - INTERVAL '10 minutes'
        AND usage->'brandArtwork'->>'signature'=ANY($3::text[])`,
    [userId, projectId, signatures],
  );
  const { rows } = await getPool(env).query(
    `SELECT DISTINCT ON (usage->'brandArtwork'->>'signature', usage->'brandArtwork'->>'format') *
      FROM market_agent_media_jobs WHERE user_id=$1 AND project_id=$2 AND usage->'brandArtwork'->>'signature'=ANY($3::text[])
        AND COALESCE(usage ? 'hidden', false) = false
      ORDER BY usage->'brandArtwork'->>'signature', usage->'brandArtwork'->>'format', created_at DESC`,
    [userId, projectId, signatures],
  );
  return rows.map((row) => ({ ...row.usage.brandArtwork, job: serializeJob(row, env) }));
}

// Records which picture of the brand book each job was made for (study 0, the imagery example, ...),
// so the picture can be found again after the draft is rewritten and its signature changes.
export async function rememberArtworkSlots(userId, projectId, entries, env = process.env) {
  if (!entries.length) return;
  await getPool(env).query(
    `UPDATE market_agent_media_jobs job SET usage = jsonb_set(job.usage, '{brandArtwork,slot}', to_jsonb(known.slot))
      FROM unnest($3::text[], $4::int[]) AS known(signature, slot)
      WHERE job.user_id=$1 AND job.project_id=$2 AND job.usage->'brandArtwork'->>'signature' = known.signature
        AND NOT (job.usage->'brandArtwork' ? 'slot')`,
    [userId, projectId, entries.map(({ signature }) => signature), entries.map(({ slot }) => slot)],
  );
}

// The newest finished picture for each slot, whatever draft it was made for.
export async function reusableBrandArtwork(userId, projectId, slots, env = process.env) {
  if (!slots.length) return [];
  const { rows } = await getPool(env).query(
    `SELECT DISTINCT ON (usage->'brandArtwork'->>'slot', usage->'brandArtwork'->>'format') *
      FROM market_agent_media_jobs WHERE user_id=$1 AND project_id=$2 AND status='complete' AND asset_url <> ''
        AND usage->'brandArtwork'->>'slot' = ANY($3::text[]) AND COALESCE(usage ? 'hidden', false) = false
      ORDER BY usage->'brandArtwork'->>'slot', usage->'brandArtwork'->>'format', created_at DESC`,
    [userId, projectId, slots.map(String)],
  );
  return rows.map((row) => ({ slot: Number(row.usage.brandArtwork.slot), format: row.usage.brandArtwork.format, job: serializeJob(row, env) }));
}

// Removes a finished or failed asset from the library. The spend it caused stays counted.
export async function deleteMediaJob(userId, payload, env = process.env) {
  const id = requiredText(payload?.id, "The media request is missing.", 100);
  const { rows: [row] } = await getPool(env).query(
    `UPDATE market_agent_media_jobs SET usage = COALESCE(usage, '{}'::jsonb) || '{"hidden":true}'::jsonb, updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status IN ('complete', 'failed', 'cancelled') RETURNING project_id`,
    [id, userId],
  );
  if (!row) throw httpError(409, "Only a finished asset can be deleted.");
  return listMediaJobs(userId, row.project_id, env);
}

export async function generateBrandArtwork(userId, payload, env, artwork, { defer = false } = {}) {
  const { job } = await prepareMediaJob(userId, { ...payload, kind: "image" }, env, artwork);
  if (job.status !== "awaiting_budget") return job;
  try {
    return (await approveMediaJob(userId, { id: job.id, approvedBudgetCents: job.estimatedCostCents }, env, { defer })).job;
  } catch (error) {
    const { rows: [current] } = await getPool(env).query("SELECT * FROM market_agent_media_jobs WHERE id=$1 AND user_id=$2", [job.id, userId]);
    if (current && ["approved", "running", "complete", "failed"].includes(current.status)) return serializeJob(current, env);
    await cancelMediaJob(userId, { id: job.id }, env).catch(() => undefined);
    throw error;
  }
}

export async function approveMediaJob(userId, payload, env = process.env, { defer = false } = {}) {
  if (textOnlyAccess(env)) throw httpError(403, "Image and video creation require your own connected API. The demo and managed plan are text-only.");
  const id = requiredText(payload?.id, "The media request is missing.", 100);
  const approvedBudgetCents = Number(payload?.approvedBudgetCents);
  const pool = getPool(env);
  const client = await pool.connect();
  let row;
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT * FROM market_agent_media_jobs
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [id, userId],
    );
    row = result.rows[0];
    if (!row) throw httpError(404, "Media request not found.");
    if (row.kind === "image" && !env.GOOGLE_GENERATIVE_AI_API_KEY && !env.OPENAI_API_KEY) {
      throw httpError(503, "Connect OpenAI or Gemini under Connections before creating images.");
    }
    if (row.kind === "video" && !env.GOOGLE_GENERATIVE_AI_API_KEY) {
      throw httpError(503, "Connect Gemini under Connections before creating video.");
    }
    if (row.status !== "awaiting_budget") throw httpError(409, "This media request is no longer waiting for approval.");
    if (!Number.isInteger(approvedBudgetCents) || approvedBudgetCents !== Number(row.estimated_cost_cents)) {
      throw httpError(400, "Approve the exact maximum estimate shown for this request.");
    }

    const monthlyCapCents = await getUserMediaBudgetCents(userId, env, client, true);
    const total = await client.query(
      `SELECT
        (SELECT COALESCE(SUM(approved_budget_cents), 0) FROM market_agent_media_jobs
          WHERE user_id = $1 AND approved_at >= date_trunc('month', NOW()) AND status <> 'cancelled')
        +
        (SELECT COALESCE(SUM(approved_budget_cents), 0) FROM market_agent_asset_proposals
          WHERE user_id = $1 AND approved_at >= date_trunc('month', NOW()) AND status <> 'cancelled')
        AS cents`,
      [userId],
    );
    if (Number(total.rows[0]?.cents || 0) + approvedBudgetCents > monthlyCapCents) {
      throw httpError(409, `This would exceed your $${(monthlyCapCents / 100).toFixed(2)} monthly creative-production limit.`);
    }

    const updated = await client.query(
      `UPDATE market_agent_media_jobs
       SET status = 'approved', approved_budget_cents = $3, approved_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [id, userId, approvedBudgetCents],
    );
    row = updated.rows[0];
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const job = defer ? serializeJob(row, env) : await executeApprovedJob(row, env);
  return { job, summary: await getMediaBudgetSummary(userId, env) };
}

export async function runQueuedBrandArtworkJob({ jobId, userId, projectId }, env, isStillNeeded) {
  const { rows: [row] } = await getPool(env).query(
    `SELECT * FROM market_agent_media_jobs WHERE id=$1 AND user_id=$2 AND project_id=$3 AND usage ? 'brandArtwork'`,
    [jobId, userId, projectId],
  );
  if (row?.status !== "approved") return;
  const configured = !textOnlyAccess(env) && (env.OPENAI_API_KEY || env.GOOGLE_GENERATIVE_AI_API_KEY
    || row.usage.brandArtwork.format === "svg" && env.ANTHROPIC_API_KEY);
  if (!configured || !await isStillNeeded(row.usage.brandArtwork.signature)) {
    await getPool(env).query("UPDATE market_agent_media_jobs SET status='cancelled', updated_at=NOW() WHERE id=$1 AND status='approved'", [row.id]);
    return;
  }
  try { await executeApprovedJob(row, env); } catch (error) {
    const { rows: [current] } = await getPool(env).query("SELECT status FROM market_agent_media_jobs WHERE id=$1", [row.id]);
    if (current?.status === "approved") throw error;
  }
}

function textOnlyAccess(env) {
  return env.MARKET_AGENT_TEXT_ONLY === "true" || env.MARKET_AGENT_MEDIA_BILLING_OWNER !== "user";
}

export async function cancelMediaJob(userId, payload, env = process.env) {
  const id = requiredText(payload?.id, "The media request is missing.", 100);
  const result = await getPool(env).query(
    `UPDATE market_agent_media_jobs
     SET status = 'cancelled', updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status = 'awaiting_budget'
     RETURNING *`,
    [id, userId],
  );
  if (!result.rows[0]) throw httpError(409, "Only an unapproved media request can be cancelled.");
  return {
    job: serializeJob(result.rows[0], env),
    summary: await getMediaBudgetSummary(userId, env),
  };
}

export async function setMediaBudget(userId, payload, env = process.env) {
  await updateUserMediaBudget(userId, payload?.monthlyCapCents, env);
  return { summary: await getMediaBudgetSummary(userId, env) };
}

async function executeApprovedJob(row, env) {
  const claimed = await getPool(env).query(
    `UPDATE market_agent_media_jobs
     SET status = 'running', updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status = 'approved'
       AND approved_budget_cents >= estimated_cost_cents
     RETURNING *`,
    [row.id, row.user_id],
  );
  const job = claimed.rows[0];
  if (!job) throw httpError(409, "This media request was not approved for its full maximum cost.");

  try {
    const response = job.kind === "image"
      ? await createImage(job, env)
      : await createVideo(job, env);
    if (["queued", "in_progress"].includes(response.status) && response.id) {
      const result = await getPool(env).query(
        `UPDATE market_agent_media_jobs
         SET external_id = $3, updated_at = NOW()
         WHERE id = $1 AND user_id = $2
         RETURNING *`,
        [job.id, job.user_id, response.id],
      );
      return serializeJob(result.rows[0], env);
    }
    return await finalizeMedia(job, response, env);
  } catch (error) {
    const message = safeProviderError(error, env);
    const result = await getPool(env).query(
      `UPDATE market_agent_media_jobs
       SET status = 'failed', error = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [job.id, job.user_id, message],
    );
    return serializeJob(result.rows[0], env);
  }
}

export async function createImage(job, env) {
  if (job.usage?.brandArtwork?.format === "svg") {
    if (env.OPENAI_API_KEY) {
      try {
        return await openAIImage(job, env, "svg");
      } catch (error) {
        if (![400, 403, 404].includes(error.providerStatus)
          || !/\b(?:svg|(?:vector|image) model|output.format|model_not_found|gpt-image-[\d.]+[-\w]*)\b/i.test(error.message)) throw error;
      }
    }
    const author = providerFor(env, "media.vectorAuthor");
    if (author === "anthropic") return createClaudeVector(job, env);
    if (author === "openai") return createOpenAIVector(job, env);
    if (author === "google") return createGeminiVector(job, env);
    throw new Error("Connect an API that can draw vector artwork.");
  }
  const sourceImage = job.source_asset_id ? await loadSourceImage(job, env) : null;
  const task = sourceImage ? "media.edit" : "media.image";
  const provider = providerFor(env, task);
  if (provider === "openai") return sourceImage ? openAIImageEdit(job, sourceImage, env) : openAIImage(job, env);
  if (usesGoogleCloud(env)) {
    // Google Cloud generates images through generateContent.
    return imageStepsFromContent(await googleContent(modelFor(env, task, "google"), {
      contents: [{ role: "user", parts: [{ text: job.prompt }, ...(sourceImage ? [{ inlineData: { mimeType: sourceImage.mimeType, data: sourceImage.bytes.toString("base64") } }] : [])] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: job.aspect_ratio, imageSize: job.resolution } },
    }, env));
  }
  return googleInteraction({
    model: modelFor(env, task, "google"),
    input: [{ type: "text", text: job.prompt }, ...(sourceImage ? [{ type: "image", data: sourceImage.bytes.toString("base64"), mime_type: sourceImage.mimeType }] : [])],
    // Leave the output encoding unset so the provider can return its native format.
    response_format: {
      type: "image",
      aspect_ratio: job.aspect_ratio,
      image_size: job.resolution,
    },
    store: false,
  }, env);
}

const vectorSchema = { type: "object", properties: { svg: { type: "string" } }, required: ["svg"], additionalProperties: false };


async function createGeminiVector(job, env) {
  if (usesGoogleCloud(env)) {
    const reply = await googleContent(modelFor(env, "media.vectorAuthor", "google"), {
      contents: [{ role: "user", parts: [{ text: vectorAuthorPrompt(job.prompt, "google", env).input }] }],
      generationConfig: { maxOutputTokens: tokenLimit(env, "media.vectorAuthor", 6500), responseMimeType: "application/json", responseJsonSchema: vectorSchema },
    }, env);
    const drawn = (reply.candidates || []).flatMap((candidate) => candidate.content?.parts || []).map((part) => part.text || "").join("");
    return vectorOutput(drawn, {});
  }
  const data = await googleInteraction({
    model: modelFor(env, "media.vectorAuthor", "google"),
    input: vectorAuthorPrompt(job.prompt, "google", env).input,
    response_format: { type: "text", mime_type: "application/json", schema: vectorSchema },
    generation_config: { max_output_tokens: tokenLimit(env, "media.vectorAuthor", 6500) },
    store: false,
  }, env);
  const text = data.output_text || (data.steps || []).flatMap(({ content }) => content || []).filter((part) => part.type === "text").map(({ text }) => text).join("");
  return vectorOutput(text, data.usage);
}

async function createClaudeVector(job, env) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
    body: JSON.stringify({
      model: modelFor(env, "media.vectorAuthor", "anthropic"),
      system: vectorAuthorPrompt(job.prompt, "anthropic", env).instructions,
      max_tokens: tokenLimit(env, "media.vectorAuthor", 6500),
      messages: [{ role: "user", content: job.prompt }],
      output_config: { format: { type: "json_schema", schema: vectorSchema } },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(response.status, data);
  if (data.stop_reason === "max_tokens") throw new Error("The vector generator ran out of room to finish the drawing.");
  const text = (data.content || []).filter((part) => part.type === "text").map(({ text }) => text).join("");
  return vectorOutput(text, data.usage);
}

async function createOpenAIVector(job, env) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: modelFor(env, "media.vectorAuthor", "openai"),
      ...vectorAuthorPrompt(job.prompt, "openai", env),
      max_output_tokens: tokenLimit(env, "media.vectorAuthor", 6500),
      text: { format: { type: "json_schema", name: "vector_drawing", strict: true, schema: vectorSchema } },
      store: false,
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(response.status, data);
  const text = (data.output || []).flatMap(({ content }) => content || []).filter((part) => part.type === "output_text").map(({ text }) => text).join("");
  return vectorOutput(text, data.usage);
}

function vectorOutput(text, usage) {
  let svg;
  try { svg = JSON.parse(text)?.svg; } catch { /* A truncated response must not be published as an SVG. */ }
  if (typeof svg !== "string" || !svg.trim()) throw new Error("The vector generator did not return a usable drawing.");
  // `authored` marks a drawing written by a text model, whose usage is text tokens and not image tokens.
  return { authored: true, steps: [{ content: [{ type: "image", data: Buffer.from(svg.trim()).toString("base64"), mime_type: "image/svg+xml" }] }], usage: usage || {} };
}

async function openAIImageEdit(job, sourceImage, env) {
  const form = new FormData();
  form.append("model", modelFor(env, "media.edit", "openai"));
  form.append("prompt", job.prompt);
  form.append("size", imageSize(job.aspect_ratio, job.resolution));
  form.append("quality", mediaSetting(env, "media.edit", "quality"));
  form.append("output_format", "png");
  form.append("image", new Blob([sourceImage.bytes], { type: sourceImage.mimeType }), sourceImage.name);
  const response = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(285_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(response.status, data);
  const image = data.data?.[0];
  if (!image?.b64_json) throw new Error("Adapted image output was not returned.");
  return { steps: [{ content: [{ type: "image", data: image.b64_json, mime_type: "image/png" }] }], usage: data.usage || {} };
}

async function loadSourceImage(job, env) {
  const result = await getPool(env).query(
    `SELECT name, blob_path, mime_type FROM market_agent_project_assets
     WHERE id = $1 AND user_id = $2 AND project_id = $3 AND asset_kind = 'image'
       AND LOWER(mime_type) <> 'image/svg+xml' LIMIT 1`,
    [job.source_asset_id, job.user_id, job.project_id],
  );
  const row = result.rows[0];
  if (!row?.blob_path) return null;
  const blob = await get(row.blob_path, { access: "private" });
  if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
  return { name: row.name || "source-image.png", mimeType: blob.blob.contentType || row.mime_type || "image/png", bytes: Buffer.from(await new Response(blob.stream).arrayBuffer()) };
}

async function openAIImage(job, env, format = "png") {
  const vector = format === "svg";
  const response = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: modelFor(env, vector ? "media.vector" : "media.image", "openai"),
      prompt: job.prompt,
      size: imageSize(job.aspect_ratio, vector ? "1K" : job.resolution),
      quality: mediaSetting(env, vector ? "media.vector" : "media.image", "quality"),
      output_format: format,
      n: 1,
    }),
    signal: AbortSignal.timeout(285_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(response.status, data);
  const image = data.data?.[0];
  if (!image?.b64_json) throw new Error("Image output was not returned.");
  return {
    steps: [{ content: [{ type: "image", data: image.b64_json, mime_type: vector ? "image/svg+xml" : "image/png" }] }],
    usage: data.usage || {},
  };
}

// 1K keeps the three standard sizes every GPT image model accepts. Larger outputs use exact aspect
// ratios; each edge is a multiple of 16 and 2K stays inside the non-experimental 2560x1440 pixel budget.
const LARGE_IMAGE_SIZES = {
  "2K": { "1:1": "1920x1920", "4:5": "1600x2000", "2:3": "1536x2304", "9:16": "1440x2560", "3:2": "2304x1536", "16:9": "2560x1440" },
  "4K": { "1:1": "2880x2880", "4:5": "2560x3200", "2:3": "2304x3456", "9:16": "2160x3840", "3:2": "3456x2304", "16:9": "3840x2160" },
};

export function imageSize(aspect, resolution = "1K") {
  const large = LARGE_IMAGE_SIZES[resolution]?.[aspect];
  if (large) return large;
  if (["4:5", "9:16", "2:3"].includes(aspect)) return "1024x1536";
  return ["3:2", "16:9"].includes(aspect) ? "1536x1024" : "1024x1024";
}

export function buildVideoPrompt(prompt, seconds, env) {
  return instruction(env, "media.video", { job: prompt, job2: seconds, job3: seconds });
}

export function vectorAuthorPrompt(prompt, provider, env) {
  const instructions = instruction(env, "media.svg");
  return provider === "google" ? { input: prompt + "\n" + instructions } : { instructions, input: prompt };
}

async function createVideo(job, env) {
  const format = {
    type: "video",
    aspect_ratio: job.aspect_ratio,
    resolution: job.resolution,
    ...(job.duration_seconds ? { duration: `${Number(job.duration_seconds)}s` } : {}),
  };
  return googleInteraction({
    model: modelFor(env, "media.video", "google"),
    input: buildVideoPrompt(job.prompt, job.duration_seconds, env),
    // Google Cloud delivers a URI only into a Cloud Storage bucket, so it returns the clip inline instead.
    response_format: usesGoogleCloud(env) ? [{ ...format, delivery: "inline" }] : { ...format, delivery: "uri" },
    generation_config: { video_config: { task: "text_to_video" } },
    background: true,
    store: true,
  }, env);
}

async function googleInteraction(body, env) {
  return googleRequest(googleInteractionsUrl(env), body, env);
}

async function googleContent(model, body, env) {
  return googleRequest(googleModelUrl(env, model), body, env);
}

async function googleRequest(url, body, env) {
  const response = await fetch(url, {
    method: "POST",
    headers: googleHeaders(env),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(285_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(response.status, data);
  return data;
}

async function syncVideoJob(row, env) {
  try {
    const response = await fetch(googleInteractionsUrl(env, row.external_id), {
      headers: { "x-goog-api-key": env.GOOGLE_GENERATIVE_AI_API_KEY },
      signal: AbortSignal.timeout(25_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw providerError(response.status, data);
    if (["queued", "in_progress"].includes(data.status)) return serializeJob(row, env);
    if (data.status === "completed") return finalizeMedia(row, data, env);
    const message = String(data.error?.message || "Video creation did not complete.").slice(0, 500);
    const failed = await getPool(env).query(
      `UPDATE market_agent_media_jobs
       SET status = 'failed', error = $3, usage = $4::jsonb, updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [row.id, row.user_id, message, JSON.stringify(data.usage || {})],
    );
    return serializeJob(failed.rows[0], env);
  } catch (error) {
    return { ...serializeJob(row, env), error: safeProviderError(error, env) };
  }
}

async function finalizeMedia(job, response, env) {
  const media = findMediaOutput(response, job.kind);
  if (!media) throw new Error(`${job.kind === "image" ? "Image" : "Video"} output was not returned.`);
  const { bytes, mimeType } = await mediaBytes(media, env);
  const vector = mimeType === "image/svg+xml";
  if (vector) {
    const markup = bytes.toString("utf8");
    assertSafeSvgMarkup(markup);
    if (/<\s*(?:[\w.-]+:)?image\b/i.test(markup) || !/<\s*(?:path|rect|circle|ellipse|line|polygon|polyline)\b/i.test(markup) || !/<\/svg\s*>\s*$/i.test(markup)) {
      throw new Error("The generator did not return a complete drawing with editable vector paths.");
    }
  }
  const extension = vector ? "svg" : mimeType.includes("webp") ? "webp" : mimeType.includes("jpeg") ? "jpg" : mimeType.includes("video") ? "mp4" : "png";
  const blob = await put(`market-agent-media/${job.user_id}/${job.project_id}/${job.id}.${extension}`, bytes, {
    access: "private",
    addRandomSuffix: true,
    contentType: mimeType,
    cacheControlMaxAge: 31_536_000,
  });
  const actualCostCents = response.authored ? null : calculateActualCost(job.kind, response.usage, Number(job.estimated_cost_cents), env);
  const result = await getPool(env).query(
    `UPDATE market_agent_media_jobs
     SET status = 'complete', asset_url = $3, mime_type = $4,
         actual_cost_cents = $5, usage = $6::jsonb || usage, error = '', updated_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING *`,
    [job.id, job.user_id, blob.pathname, mimeType, actualCostCents, JSON.stringify(response.usage || {})],
  );
  return serializeJob(result.rows[0], env);
}

function findMediaOutput(response, kind) {
  for (const step of response?.steps || []) {
    for (const content of step?.content || []) {
      if (content?.type === kind && (content.data || content.uri)) return content;
    }
  }
  if (kind === "image" && response?.output_image?.data) return response.output_image;
  return null;
}

async function mediaBytes(media, env) {
  if (media.data) {
    return { bytes: Buffer.from(media.data, "base64"), mimeType: media.mime_type || "application/octet-stream" };
  }
  const response = await fetch(media.uri, {
    headers: { "x-goog-api-key": env.GOOGLE_GENERATIVE_AI_API_KEY },
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error("The completed media file could not be saved.");
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    mimeType: media.mime_type || response.headers.get("content-type") || "application/octet-stream",
  };
}

// Prices in dollars per million tokens, from each provider's published rate card.
export function calculateActualCost(kind, usage = {}, fallback, env = {}) {
  const cents = (dollars) => Math.max(1, Math.ceil(dollars * 100));
  const modalities = Array.isArray(usage.output_tokens_by_modality) ? usage.output_tokens_by_modality : [];
  const tokens = (name) => Number(modalities.find((entry) => String(entry.modality).toLowerCase() === name)?.tokens || 0);
  if (kind === "image") {
    if (usage.output_tokens != null) {
      const details = usage.input_tokens_details || {};
      const imageInput = Number(details.image_tokens || 0);
      const textInput = Number(details.text_tokens ?? Math.max(0, Number(usage.input_tokens || 0) - imageInput));
      return cents((textInput * 5 + imageInput * 8 + Number(usage.output_tokens) * 30) / 1_000_000);
    }
    if (!tokens("image")) return fallback;
    return cents((Number(usage.total_input_tokens || 0) * 1.5 + tokens("image") * 30 + tokens("text") * 7.5) / 1_000_000);
  }
  if (!tokens("video")) return fallback;
  const videoRate = /omni-1\.1/.test(modelFor(env, "media.video", "google")) ? 17.5 : 12;
  return cents((Number(usage.total_input_tokens || 0) * 1.5 + tokens("video") * videoRate + tokens("text") * 9) / 1_000_000);
}

export function buildMediaPrompt(kind, workspace, recentRuns, direction, env) {
  const brand = workspace.brand && typeof workspace.brand === "object" ? workspace.brand : {};
  const latestContent = recentRuns
    .map((run) => String(run?.output || "").slice(0, 2500))
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 5000);
  const projectName = clean(workspace.name, "the project");
  const visualDirection = clean(brand.lookAndFeel || brand.imageryStyle, "polished, distinctive, contemporary campaign photography");
  return instruction(env, "media.campaignArtwork", {
    kind,
    projectName,
    approvedBrandInstructions: approvedBrandInstructions(workspace, direction, env),
    clean: clean(workspace.description, projectName),
    clean5: clean(workspace.segmentation || workspace.audience, "the most relevant audience supported by the brand context"),
    clean6: clean(workspace.positioning || workspace.valueProposition, "communicate the brand's strongest supported differentiation"),
    clean7: clean(workspace.manifesto, "not established"),
    clean8: clean(workspace.voice, "clear, confident, and human"),
    clean9: clean(brand.primaryColor, "not established"),
    clean10: clean(brand.secondaryColor, "not established"),
    clean11: clean(brand.accentColor, "not established"),
    clean12: clean(brand.neutralLightColor, "#ffffff"),
    clean13: clean(brand.neutralDarkColor, "#222222"),
    clean14: clean(brand.typography, "clean editorial typography"),
    Array: Array.isArray(brand.fontFamilies) && brand.fontFamilies.length ? brand.fontFamilies.map((family) => clean(family, "")).filter(Boolean).join(", ") : "none connected",
    Array16: Array.isArray(brand.typographySystems) && brand.typographySystems.length ? clean(JSON.stringify(brand.typographySystems), "not established") : "not established",
    visualDirection,
    clean18: clean(brand.photographyStyle || brand.imageryStyle, "not established"),
    clean19: clean(brand.imageryStyle, "not established"),
    clean20: clean(brand.notes, "none"),
    latestContent: latestContent || "No recent campaign pack exists. Choose the strongest honest visual concept from the saved Brand.",
    direction: direction || "Choose the strongest concept yourself. Make the subject and benefit immediately understandable in a social feed.",
  });
}

function clean(value, fallback) {
  const text = String(value || "").trim();
  return text ? text.slice(0, 1600) : fallback;
}

function serializeJob(row, env) {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    title: row.title,
    prompt: row.prompt,
    status: row.status,
    aspectRatio: row.aspect_ratio,
    resolution: row.resolution,
    durationSeconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
    estimatedCostCents: Number(row.estimated_cost_cents),
    approvedBudgetCents: Number(row.approved_budget_cents),
    actualCostCents: row.actual_cost_cents == null ? null : Number(row.actual_cost_cents),
    currency: row.currency,
    assetUrl: row.asset_url ? signedAssetUrl(row, env) : "",
    mimeType: row.mime_type,
    error: row.error,
    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function serveMediaAsset(req, res, env = process.env) {
  const id = String(req.query?.id || "").trim();
  const expires = Number(req.query?.expires);
  const signature = String(req.query?.signature || "").trim();
  if (!id || !Number.isInteger(expires) || expires < Math.floor(Date.now() / 1000) || !signature) {
    return res.status(401).json({ error: "This media link has expired." });
  }
  const result = await getPool(env).query(
    `SELECT id, asset_url, mime_type FROM market_agent_media_jobs
     WHERE id = $1 AND status = 'complete'
     LIMIT 1`,
    [id],
  );
  const row = result.rows[0];
  if (!row?.asset_url || !validAssetSignature(id, row.asset_url, expires, signature, env)) {
    return res.status(404).json({ error: "Media not found." });
  }
  const blob = await get(row.asset_url, {
    access: "private",
    ifNoneMatch: req.headers?.["if-none-match"] || undefined,
  });
  if (!blob) return res.status(404).json({ error: "Media not found." });
  if (blob.statusCode === 304) {
    res.statusCode = 304;
    res.setHeader("ETag", blob.blob.etag);
    res.setHeader("Cache-Control", "private, no-cache");
    return res.end();
  }
  if (blob.statusCode !== 200 || !blob.stream) return res.status(404).json({ error: "Media not found." });
  res.statusCode = 200;
  res.setHeader("Content-Type", blob.blob.contentType || row.mime_type || "application/octet-stream");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (row.mime_type === "image/svg+xml") res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader("Cache-Control", "private, no-cache");
  res.setHeader("ETag", blob.blob.etag);
  return Readable.fromWeb(blob.stream).pipe(res);
}

function signedAssetUrl(row, env) {
  const expires = Math.floor(Date.now() / 1000) + 60 * 60;
  const signature = assetSignature(row.id, row.asset_url, expires, env);
  return `/api/media-asset?id=${encodeURIComponent(row.id)}&expires=${expires}&signature=${encodeURIComponent(signature)}`;
}

function validAssetSignature(id, pathname, expires, signature, env) {
  const expected = assetSignature(id, pathname, expires, env);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function assetSignature(id, pathname, expires, env) {
  const key = env.CONNECTION_ENCRYPTION_KEY || env.CRON_SECRET;
  if (!key) throw httpError(503, "Secure media delivery is not configured yet.");
  return createHmac("sha256", key).update(`${id}.${pathname}.${expires}`).digest("base64url");
}

function imageEstimateCents(env, task, resolution) {
  if (providerFor(env, task) !== "openai") return GOOGLE_IMAGE_CENTS[resolution] || GOOGLE_IMAGE_CENTS["2K"];
  const base = OPENAI_QUALITY_CENTS[mediaSetting(env, task, "quality")] * (OPENAI_RESOLUTION_FACTOR[resolution] || 1);
  return Math.ceil(base + (task === "media.edit" ? 3 : 0));
}

function videoEstimateCents(resolution, seconds) {
  return Math.ceil((VIDEO_CENTS_PER_SECOND[resolution] || VIDEO_CENTS_PER_SECOND["1080p"]) * Number(seconds || 8) * 1.15);
}

function requiredText(value, message, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw httpError(400, message);
  return text.slice(0, maxLength);
}

function providerError(status, data) {
  const message = data?.error?.message || data?.message || "Media creation failed.";
  const error = new Error(String(message).slice(0, 500));
  error.providerStatus = status;
  error.statusCode = status >= 400 && status < 500 ? 400 : 502;
  return error;
}

function safeProviderError(error, env = {}) {
  const value = String(error?.message || "Media creation failed.");
  if (/prepay|credits? (?:are|is) depleted/i.test(value)) return googleCreditMessage(env);
  if (/insufficient.quota|billing hard limit/i.test(value)) return "Your OpenAI account has no credit left. Add credit in the OpenAI billing settings, or change the connection in Integrations.";
  if (/api key|credential|authentication|permission/i.test(value)) return "Media creation is not fully configured for this project.";
  if (/model.*(?:not found|not supported|not authorized|does not exist|not available)|unsupported.*output format/i.test(value)) return "The connected API does not currently support this artwork format.";
  return value.slice(0, 500);
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}
