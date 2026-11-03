import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { lastChatId } from "../lib/lastChat";

// Returns to the conversation the user was last in, or a new chat if there isn't one.
export function BackLink() {
  const threadId = lastChatId();
  return (
    <Link to={threadId ? `/chat/${threadId}` : "/"} className="back-link">
      <ArrowLeft size={16} aria-hidden="true" />
      {threadId ? "Back to chat" : "Back to Melodia"}
    </Link>
  );
}
