/**
 * 서버에서만 Gemini를 호출합니다.
 * 암호 이름은 GEMINI_API_KEY 입니다. 값은 코드에 두지 않습니다.
 */

const MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const MAX_SYSTEM = 4_000;
const MAX_SCRIPT = 24_000;

export type GeminiResult =
  | { kind: 'text'; text: string }
  | { kind: 'empty' }
  | { kind: 'fail'; detail: string; statusCode?: number };

export function clampPrompt(system: string, script: string): { system: string; script: string } {
  return {
    system: system.trim().slice(0, MAX_SYSTEM),
    script: script.trim().slice(0, MAX_SCRIPT),
  };
}

export async function generateGeminiJson(input: {
  apiKey: string;
  system: string;
  script: string;
  schema: Record<string, unknown> | null;
}): Promise<GeminiResult> {
  const { system, script } = clampPrompt(input.system, input.script);
  if (!system || !script) {
    return { kind: 'fail', detail: '질문이 비어 있습니다.' };
  }
  let lastFail: GeminiResult | null = null;
  for (const model of MODELS) {
    const rich = await postModel(model, system, script, input.apiKey, input.schema);
    if (rich.kind === 'text' && rich.text.trim()) return rich;
    if (rich.kind === 'fail') lastFail = rich;
    const plain = await postModel(model, system, script, input.apiKey, null);
    if (plain.kind === 'text' && plain.text.trim()) return plain;
    if (plain.kind === 'fail') lastFail = plain;
  }
  return lastFail ?? { kind: 'empty' };
}

async function postModel(
  model: string,
  system: string,
  script: string,
  apiKey: string,
  schema: Record<string, unknown> | null,
): Promise<GeminiResult> {
  const url = `${ENDPOINT}/${model}:generateContent`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: script }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 2048,
          ...(schema
            ? {
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingBudget: 0 },
                responseSchema: schema,
              }
            : {}),
        },
      }),
    });
  } catch {
    return { kind: 'fail', detail: '인공지능 주소에 연결하지 못했습니다.' };
  }
  if (!response.ok) {
    return {
      kind: 'fail',
      statusCode: response.status,
      detail:
        response.status === 400
          ? '인공지능이 질문 형식을 거절했습니다.'
          : '인공지능 연결이 거절되었습니다.',
    };
  }
  const payload = (await response.json()) as unknown;
  const text = readCandidateText(payload).trim();
  return text ? { kind: 'text', text } : { kind: 'empty' };
}

function readCandidateText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return '';
  const first = candidates[0];
  if (!first || typeof first !== 'object') return '';
  const content = (first as { content?: unknown }).content;
  if (!content || typeof content !== 'object') return '';
  const parts = (content as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return '';
  const visible = parts.flatMap((part) => {
    if (!part || typeof part !== 'object') return [];
    const row = part as { text?: unknown; thought?: unknown };
    if (row.thought === true) return [];
    return typeof row.text === 'string' ? [row.text] : [];
  });
  return visible.join('\n');
}
