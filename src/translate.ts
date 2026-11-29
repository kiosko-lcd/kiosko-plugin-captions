/**
 * Translation with a local LLM: any OpenAI-compatible server on this machine
 * (Ollama `http://127.0.0.1:11434/v1`, llama.cpp's `llama-server`,
 * LM Studio, vLLM) or, if allowed, the local network. Only the text of each
 * finished utterance is sent, never audio. Whisper's own translation
 * (`translateWith: whisper`) needs nothing else, but only into English.
 */
export interface LlmOptions {
  url: string;
  model: string;
  /** Target language, as a name in English ("Spanish"). */
  to: string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

export async function llmTranslate(text: string, o: LlmOptions): Promise<string> {
  const res = await (o.fetch ?? fetch)(`${o.url.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: o.model,
      temperature: 0,
      stream: false,
      messages: [
        { role: 'system', content: `You translate live captions. Translate the user's text into ${o.to}. Answer with the translation only, no quotes, notes or explanations. If it is already in ${o.to}, repeat it.` },
        { role: 'user', content: text },
      ],
    }),
    ...(o.signal ? { signal: o.signal } : {}),
  });
  const j = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } | string };
  if (!res.ok) throw new Error(`LLM: ${typeof j.error === 'string' ? j.error : (j.error?.message ?? `HTTP ${res.status}`)}`);
  const out = j.choices?.[0]?.message?.content ?? '';
  // Thinking models: drop their reasoning.
  return out.replace(/<think>[\s\S]*?<\/think>/g, '').trim().replace(/^["“「]|["”」]$/g, '');
}
