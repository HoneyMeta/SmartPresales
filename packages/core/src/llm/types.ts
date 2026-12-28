export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] }

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  /** ask for a JSON object; the reply is still validated by the caller */
  json?: boolean;
  signal?: AbortSignal;
  /** called with each piece of text as it arrives */
  onDelta?: (text: string) => void;
}

export interface ChatResult { text: string; model: string; usage?: { prompt: number; completion: number }; firstTokenMs: number; ms: number }

export interface LlmClient {
  /** "<provider>/<model>" */
  id: string;
  /** the model accepts images */
  vision: boolean;
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<ChatResult>;
}

/** Error with a reason the user can act on. */
export class ApiError extends Error {
  /** auth | quota | rate_limit | not_found | bad_request | network | timeout | server | cancelled */
  code: string;
  status?: number;
  constructor(code: string, message: string, status?: number) { super(message); this.name = 'ApiError'; this.code = code; this.status = status; }
}
