export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface StoredMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
}

export interface Conversation {
  id: number;
  channel: "web" | "voice";
  title: string;
  createdAt: number;
  updatedAt: number;
}
