import { randomUUID } from 'node:crypto';

export function createSession(ws) {
  return {
    id: randomUUID(),
    ws,
    listening: false,
    pttEnabled: false,
    pttPressed: false,
    pendingMeta: null,
    pendingUtterance: null,
    processing: false,
    currentAbortController: null,
    history: [],
  };
}

export function getQueueDepth(session) {
  let depth = 0;

  if (session.processing) {
    depth += 1;
  }

  if (session.pendingUtterance) {
    depth += 1;
  }

  return depth;
}

export function rememberTurn(session, userText, assistantText, maxContextTurns) {
  session.history.push({
    user: userText,
    assistant: assistantText,
  });

  if (session.history.length > maxContextTurns) {
    session.history = session.history.slice(-maxContextTurns);
  }
}

export function buildInputMessages(session, userText, maxContextTurns, systemPrompt) {
  const input = [
    {
      role: 'system',
      content: systemPrompt,
    },
  ];

  for (const turn of session.history.slice(-maxContextTurns)) {
    input.push({
      role: 'user',
      content: turn.user,
    });

    input.push({
      role: 'assistant',
      content: turn.assistant,
    });
  }

  input.push({
    role: 'user',
    content: userText,
  });

  return input;
}
