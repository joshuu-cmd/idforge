import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

type FieldType = "text" | "date" | "photo";

type AnalyzedField = {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
};

if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
  const localEnvironmentFiles = [
    fileURLToPath(new URL("../.env.local", import.meta.url)),
    fileURLToPath(new URL("../../web/.env.local", import.meta.url)),
  ];

  for (const file of localEnvironmentFiles) {
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function analyzeTemplate(request: Request) {
  if (request.method !== "POST") {
    return jsonResponse({ message: "Method not allowed." }, 405);
  }

  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return jsonResponse({ message: "Please sign in to analyze a template." }, 401);
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY
    ?? process.env.VITE_SUPABASE_ANON_KEY
    ?? process.env.SUPABASE_ANON_KEY;
  const geminiApiKey = process.env.GEMINI_API_KEY;
  if (!supabaseUrl || !supabaseKey) {
    console.error("Template analysis is missing Supabase environment variables.");
    return jsonResponse({ message: "Template analysis is temporarily unavailable." }, 503);
  }
  if (!geminiApiKey) {
    console.error("Template analysis is missing the GEMINI_API_KEY environment variable.");
    return jsonResponse({ message: "AI template analysis is not configured yet." }, 503);
  }

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return jsonResponse({ message: "The analysis request was invalid." }, 400);
  }

  const templateId =
    isRecord(requestBody) && typeof requestBody.templateId === "string"
      ? requestBody.templateId
      : "";
  if (!/^[0-9a-f-]{36}$/i.test(templateId)) {
    return jsonResponse({ message: "Choose a valid saved template." }, 400);
  }

  const userClient = createClient(supabaseUrl, supabaseKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user }, error: userError } = await userClient.auth.getUser();
  if (userError || !user) {
    return jsonResponse({ message: "Please sign in again to analyze this template." }, 401);
  }

  const { data: template, error: templateError } = await userClient
    .from("templates")
    .select("image_path")
    .eq("id", templateId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (templateError) {
    console.error("Template lookup failed:", templateError.message);
    return jsonResponse({ message: "Could not load the selected template." }, 500);
  }
  if (!template) {
    return jsonResponse({ message: "The selected template was not found." }, 404);
  }

  const { data: image, error: imageError } = await userClient.storage
    .from("template-images")
    .download(template.image_path);
  if (imageError || !image) {
    console.error("Template image download failed:", imageError?.message ?? "No image returned.");
    return jsonResponse({ message: "Could not load the selected template image." }, 500);
  }

  if (image.size > 10 * 1024 * 1024) {
    return jsonResponse({ message: "Template images must be 10 MB or smaller for AI analysis." }, 413);
  }

  const mimeType = image.type.toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
    return jsonResponse({ message: "AI analysis supports JPEG, PNG, and WebP template images." }, 415);
  }

  const imageBase64 = bytesToBase64(new Uint8Array(await image.arrayBuffer()));
  let geminiResponse: Response;
  try {
    geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiApiKey,
        },
        body: JSON.stringify({
          contents: [{
            parts: [
              {
                text: [
                  "Inspect this blank ID-card or badge template and identify only the fields a user should fill in.",
                  "Do not infer personal data. Include printed labels only when they indicate a fillable field.",
                  "For each field, give a short label, whether it is normally required, and its type: text, date, or photo.",
                  "Describe the fillable rectangle using normalized top-left x/y and width/height values from 0 to 1, relative to the full image.",
                  "If there is no clear fillable rectangle for a field, estimate a reasonable area near its printed label.",
                  "Return no more than 20 fields, and return an empty array if none can be identified.",
                ].join(" "),
              },
              { inline_data: { mime_type: mimeType, data: imageBase64 } },
            ],
          }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                fields: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      label: { type: "STRING" },
                      type: { type: "STRING", enum: ["text", "date", "photo"] },
                      required: { type: "BOOLEAN" },
                      x: { type: "NUMBER" },
                      y: { type: "NUMBER" },
                      width: { type: "NUMBER" },
                      height: { type: "NUMBER" },
                    },
                    required: ["label", "type", "required", "x", "y", "width", "height"],
                  },
                },
              },
              required: ["fields"],
            },
          },
        }),
      },
    );
  } catch (error) {
    console.error("Gemini request failed:", error);
    return jsonResponse({ message: "Could not reach Gemini. Please try again." }, 502);
  }

  if (!geminiResponse.ok) {
    console.error("Gemini template analysis failed with status:", geminiResponse.status);
    return jsonResponse({ message: "AI could not analyze this template. Please try again." }, 502);
  }

  let geminiResult: unknown;
  try {
    geminiResult = await geminiResponse.json();
  } catch {
    return jsonResponse({ message: "AI returned an invalid response." }, 502);
  }

  const candidates = isRecord(geminiResult) ? geminiResult.candidates : null;
  const firstCandidate = Array.isArray(candidates) ? candidates[0] : null;
  const content = isRecord(firstCandidate) ? firstCandidate.content : null;
  const parts = isRecord(content) ? content.parts : null;
  const textPart = Array.isArray(parts)
    ? parts.find((part) => isRecord(part) && typeof part.text === "string")
    : null;
  const text = isRecord(textPart) ? textPart.text : null;
  if (typeof text !== "string") {
    return jsonResponse({ message: "AI returned no field list for this template." }, 502);
  }

  let analysis: unknown;
  try {
    analysis = JSON.parse(text);
  } catch {
    return jsonResponse({ message: "AI returned an invalid field list." }, 502);
  }

  const rawFields = isRecord(analysis) ? analysis.fields : null;
  if (!Array.isArray(rawFields)) {
    return jsonResponse({ message: "AI returned an invalid field list." }, 502);
  }

  const fields: AnalyzedField[] = rawFields.slice(0, 20).flatMap((field: unknown) => {
    if (!isRecord(field)) return [];
    const type = field.type;
    const x = field.x;
    const y = field.y;
    const width = field.width;
    const height = field.height;
    if (
      typeof field.label !== "string"
      || !field.label.trim()
      || (type !== "text" && type !== "date" && type !== "photo")
      || typeof field.required !== "boolean"
      || typeof x !== "number" || !Number.isFinite(x)
      || typeof y !== "number" || !Number.isFinite(y)
      || typeof width !== "number" || !Number.isFinite(width)
      || typeof height !== "number" || !Number.isFinite(height)
    ) {
      return [];
    }

    return [{
      id: crypto.randomUUID(),
      label: field.label.trim().slice(0, 80),
      type,
      required: field.required,
      x: clamp(x, 0, 0.95),
      y: clamp(y, 0, 0.95),
      width: clamp(width, 0.05, 1),
      height: clamp(height, 0.02, 1),
    }];
  });

  return jsonResponse({ fields });
}

const app = {
  async fetch(request: Request) {
    const pathname = new URL(request.url).pathname;
    if (pathname !== "/api/analyze-id-template" && pathname !== "/analyze-id-template") {
      return jsonResponse({ message: "Not found." }, 404);
    }

    try {
      return await analyzeTemplate(request);
    } catch (error) {
      console.error("Template analysis failed:", error);
      return jsonResponse({ message: "Could not analyze this template. Please try again." }, 500);
    }
  },
};

export default app;

if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
  const port = Number(process.env.PORT ?? 3001);
  createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }

      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === "string") headers.set(name, value);
        else if (Array.isArray(value)) headers.set(name, value.join(", "));
      }

      const method = incoming.method ?? "GET";
      const request = new Request(
        new URL(incoming.url ?? "/", `http://${headers.get("host") ?? `localhost:${port}`}`),
        {
          method,
          headers,
          ...(["GET", "HEAD"].includes(method) ? {} : { body: Buffer.concat(chunks).toString("utf8") }),
        },
      );
      const response = await app.fetch(request);
      outgoing.statusCode = response.status;
      response.headers.forEach((value, name) => outgoing.setHeader(name, value));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error("Local API server request failed:", error);
      outgoing.statusCode = 500;
      outgoing.end(JSON.stringify({ message: "Could not analyze this template. Please try again." }));
    }
  }).listen(port, () => {
    console.log(`IDForge API server listening on http://localhost:${port}`);
  });
}