import OpenAI, { toFile } from 'openai';

export function createOpenAIClient(apiKey) {
  return new OpenAI({ apiKey });
}

export async function transcribeAudio({
  client,
  audioBuffer,
  mime,
  model,
  language,
  signal,
}) {
  const normalizedMime = mime || 'audio/webm';
  const extension = normalizedMime.includes('mp4') ? 'mp4' : 'webm';
  const upload = await toFile(audioBuffer, `utterance-${Date.now()}.${extension}`, {
    type: normalizedMime,
  });

  const transcription = await client.audio.transcriptions.create(
    {
      file: upload,
      model,
      language,
      response_format: 'json',
    },
    { signal },
  );

  return transcription.text?.trim() ?? '';
}

export async function streamAssistantResponse({
  client,
  model,
  input,
  maxOutputTokens,
  signal,
  onStart,
  onDelta,
}) {
  const stream = await client.responses.create(
    {
      model,
      input,
      stream: true,
      max_output_tokens: maxOutputTokens,
      temperature: 0.2,
    },
    { signal },
  );

  let responseId = null;
  let fullText = '';
  let usage = null;

  for await (const event of stream) {
    if (event.type === 'response.created') {
      responseId = event.response.id;
      onStart(responseId);
      continue;
    }

    if (event.type === 'response.output_text.delta') {
      fullText += event.delta;
      onDelta(responseId, event.delta);
      continue;
    }

    if (event.type === 'response.completed') {
      usage = event.response.usage ?? null;
      if (!responseId) {
        responseId = event.response.id;
      }
      continue;
    }

    if (event.type === 'response.failed') {
      throw new Error(event.response.error?.message || 'OpenAI response.failed');
    }

    if (event.type === 'error') {
      throw new Error(event.message || 'OpenAI stream error');
    }
  }

  return {
    responseId,
    fullText,
    usage,
  };
}
