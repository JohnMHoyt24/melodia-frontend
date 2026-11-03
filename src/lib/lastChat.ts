const LAST_CHAT_KEY = "melodia.lastChat";

// The chat page records the conversation it's showing, so leaving for an artist, the
// library or the profile and coming back returns to that conversation rather than a new
// one (see BackLink). Per tab (sessionStorage), like browser history.
export function rememberChat(threadId: string | undefined) {
  try {
    if (threadId) sessionStorage.setItem(LAST_CHAT_KEY, threadId);
    else sessionStorage.removeItem(LAST_CHAT_KEY);
  } catch {
    // storage unavailable (private mode etc.); the link just falls back to a new chat
  }
}

export function lastChatId(): string | null {
  try {
    return sessionStorage.getItem(LAST_CHAT_KEY);
  } catch {
    return null;
  }
}
