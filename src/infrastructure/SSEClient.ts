import { extractThinking } from '../utils/aiParsing';
import { parseOpenCodeTokens } from '../providers/types';
import type { AIResponse, ActivityItem } from '../domain/IAIProvider';
import type { ContextUsage } from '../store';

export class SSEClient {
  private readonly textParts = new Map<string, string>();
  private readonly reasoningParts = new Map<string, string>();
  private readonly activityParts = new Map<string, ActivityItem>();
  private readonly partToMessage = new Map<string, string>();
  private readonly knownUserMsgIds = new Set<string>();
  private readonly partTypes = new Map<string, string>();

  private usage: ContextUsage | null = null;
  private assistantMessageId: string | null = null;

  private abortController = new AbortController();
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  private sessionId: string;
  private onUpdate: (chunk: { content: string; reasoning: string | null; activities?: ActivityItem[] }) => void;
  private onComplete: (response: AIResponse) => void;
  private onError: (error: Error) => void;

  constructor(
    sessionId: string,
    onUpdate: (chunk: { content: string; reasoning: string | null; activities?: ActivityItem[] }) => void,
    onComplete: (response: AIResponse) => void,
    onError: (error: Error) => void
  ) {
    this.sessionId = sessionId;
    this.onUpdate = onUpdate;
    this.onComplete = onComplete;
    this.onError = onError;
  }

  public get signal(): AbortSignal {
    return this.abortController.signal;
  }

  public cleanup(): void {
    this.abortController.abort();
    if (this.reader) this.reader.cancel().catch(() => {});
  }

  public getFullContent(): string {
    return Array.from(this.textParts.values()).join('\n\n');
  }

  public buildUpdate(): AIResponse {
    const content = this.getFullContent();
    const reasoning = Array.from(this.reasoningParts.values()).join('\n\n');
    const activities = Array.from(this.activityParts.values());
    return { ...extractThinking(content, reasoning || null), activities, usage: this.usage };
  }

  public emitUpdate(): void {
    const update = this.buildUpdate();
    this.onUpdate({ content: update.content, reasoning: update.reasoning, activities: update.activities });
  }

  public handleError(err?: Error): void {
    this.cleanup();
    const content = this.getFullContent();
    if (content) {
      this.onComplete(this.buildUpdate());
    } else {
      this.onError(err || new Error('Lost connection to OpenCode server'));
    }
  }

  public async start(serverUrl: string): Promise<void> {
    try {
      const res = await fetch(`${serverUrl}/event`, { signal: this.signal });
      if (!res.ok) throw new Error(`Failed to connect to SSE: ${res.status}`);
      if (!res.body) throw new Error('No SSE body');

      this.reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await this.reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.trim() === '') continue;
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim();
            if (!dataStr) continue;
            try {
              const parsed = JSON.parse(dataStr);
              const payload = parsed.payload ?? parsed;
              this.handlePayload(payload);
            } catch {
              // Ignore JSON parse errors
            }
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      this.handleError(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private purgePartsForMessage(messageID: string): void {
    let purged = false;
    for (const [partID, msgID] of Array.from(this.partToMessage.entries())) {
      if (msgID === messageID) {
        if (this.textParts.delete(partID)) purged = true;
        if (this.reasoningParts.delete(partID)) purged = true;
        if (this.activityParts.delete(partID)) purged = true;
        this.partTypes.delete(partID);
        this.partToMessage.delete(partID);
      }
    }
    if (purged) this.emitUpdate();
  }

  private handlePayload(payload: any): void {
    if (payload.type === 'message.updated') {
      const info = payload.properties?.info;
      if (!info || info.sessionID !== this.sessionId) return;

      if (info.role === 'assistant') {
        this.assistantMessageId = info.id;
        if (info.tokens) this.usage = parseOpenCodeTokens(info.tokens);
        if (info.time?.completed) {
          this.cleanup();
          this.onComplete(this.buildUpdate());
        }
      } else {
        this.knownUserMsgIds.add(info.id);
        this.purgePartsForMessage(info.id);
      }
    }

    if (payload.type === 'message.part.updated') {
      const part = payload.properties?.part;
      if (!part || part.sessionID !== this.sessionId) return;

      const msgID: string = part.messageID;
      if (this.knownUserMsgIds.has(msgID)) return;

      this.partToMessage.set(part.id, msgID);
      const partType = part.type as string;
      this.partTypes.set(part.id, partType);

      const propsDelta: string | undefined = payload.properties?.delta;
      switch (partType) {
        case 'text':
          if (propsDelta) {
            const prev = this.textParts.get(part.id) ?? '';
            this.textParts.set(part.id, prev + propsDelta);
          } else {
            this.textParts.set(part.id, part.text ?? '');
          }
          this.emitUpdate();
          break;
        case 'reasoning':
          if (propsDelta) {
            const prev = this.reasoningParts.get(part.id) ?? '';
            this.reasoningParts.set(part.id, prev + propsDelta);
          } else {
            this.reasoningParts.set(part.id, part.text ?? '');
          }
          this.emitUpdate();
          break;
        case 'tool': {
          const state = part.state;
          this.activityParts.set(part.id, {
            type: 'tool', id: part.id,
            name: part.tool ?? 'unknown', title: state?.title, status: state?.status ?? 'pending',
          });
          this.emitUpdate();
          break;
        }
        case 'subtask':
          this.activityParts.set(part.id, { type: 'subtask', id: part.id, agent: part.agent, description: part.description });
          this.emitUpdate();
          break;
        case 'step-start':
          this.activityParts.set(part.id, { type: 'step-start', id: part.id });
          this.emitUpdate();
          break;
        case 'step-finish':
          this.activityParts.set(part.id, { type: 'step-finish', id: part.id, reason: part.reason, cost: part.cost, tokens: part.tokens });
          this.emitUpdate();
          break;
        case 'patch':
          this.activityParts.set(part.id, { type: 'patch', id: part.id, files: part.files ?? [] });
          this.emitUpdate();
          break;
        case 'retry':
          this.activityParts.set(part.id, { type: 'retry', id: part.id, attempt: part.attempt, error: part.error });
          this.emitUpdate();
          break;
      }
    }

    if (payload.type === 'message.part.delta') {
      const props = payload.properties;
      if (!props || props.sessionID !== this.sessionId) return;

      const partID: string = props.partID;
      const msgID: string = props.messageID;

      if (this.knownUserMsgIds.has(msgID)) return;

      if (!this.partToMessage.has(partID)) {
        this.partToMessage.set(partID, msgID);
      }

      const field: string = props.field ?? 'text';
      const delta: string = props.delta ?? '';

      const knownType = this.partTypes.get(partID);
      if (knownType === 'reasoning' || field === 'reasoning') {
        this.partTypes.set(partID, 'reasoning');
        const prev = this.reasoningParts.get(partID) ?? '';
        this.reasoningParts.set(partID, prev + delta);
      } else {
        if (!this.partTypes.has(partID)) this.partTypes.set(partID, 'text');
        const prev = this.textParts.get(partID) ?? '';
        this.textParts.set(partID, prev + delta);
      }
      this.emitUpdate();
    }

    if (payload.type === 'session.idle') {
      if (payload.properties?.sessionID === this.sessionId && this.assistantMessageId) {
        this.cleanup();
        this.onComplete(this.buildUpdate());
      }
    }

    if (payload.type === 'session.error') {
      if (payload.properties?.sessionID === this.sessionId) {
        this.cleanup();
        const errData = payload.properties?.error;
        this.onError(new Error(errData?.data?.message || 'OpenCode session error'));
      }
    }
  }
}
