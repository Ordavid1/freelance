// Script-side `generate` for the external classifier, same call settings as generateWithVertex in src/lib/ai.ts
// (that file is server-only, so it is mirrored here, not imported). Refuses to run unless the model and the project are
// set explicitly in the environment: a script must never fall back to a default model or an ambient project.
import { GoogleGenAI } from '@google/genai';
import type { ClassifyGenerate } from '../../src/lib/external/classify.ts';
import { DEFAULT_MAX_OUTPUT_TOKENS, VertexIncompleteError } from '../../src/lib/vertex-incomplete.ts';

export function vertexSettings(): { model: string; project: string; location: string } {
  const model = process.env.VERTEX_MODEL_ID?.trim();
  const project = process.env.GOOGLE_CLOUD_PROJECT?.trim();
  if (!model || !project) {
    process.stderr.write('Refusing to run: set VERTEX_MODEL_ID and GOOGLE_CLOUD_PROJECT explicitly in the environment.\n');
    process.exit(2);
  }
  return { model, project, location: process.env.GOOGLE_CLOUD_LOCATION || 'global' };
}

export function makeScriptGenerate(): { generate: ClassifyGenerate; model: string } {
  const { model, project, location } = vertexSettings();
  process.stdout.write(`Vertex model: ${model} (project ${project}, location ${location})\n`);
  const ai = new GoogleGenAI({ vertexai: true, enterprise: true, project, location });
  const generate: ClassifyGenerate = async (prompt, options) => {
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        responseMimeType: 'application/json', systemInstruction: options.systemInstruction,
        responseJsonSchema: options.responseJsonSchema, maxOutputTokens: options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        httpOptions: { timeout: 45_000, retryOptions: { attempts: 1 } },
      },
    });
    const candidate = response.candidates?.[0];
    options.onDiagnostics?.({
      modelVersion: response.modelVersion, inputTokens: response.usageMetadata?.promptTokenCount,
      outputTokens: response.usageMetadata?.candidatesTokenCount, thoughtTokens: response.usageMetadata?.thoughtsTokenCount,
      totalTokens: response.usageMetadata?.totalTokenCount,
    });
    if (candidate?.finishReason !== 'STOP') throw new VertexIncompleteError({ finishReason: candidate?.finishReason, inputTokens: response.usageMetadata?.promptTokenCount,
      outputTokens: response.usageMetadata?.candidatesTokenCount, thoughtTokens: response.usageMetadata?.thoughtsTokenCount, totalTokens: response.usageMetadata?.totalTokenCount });
    const text = response.text?.trim();
    if (!text) throw new Error('Vertex AI returned an empty response.');
    return JSON.parse(text) as unknown;
  };
  return { generate, model };
}
