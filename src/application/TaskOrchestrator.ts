import { useAppStore, type QueuedMessage } from '../store';
import type { ICanvasAdapter } from '../domain/ICanvasAdapter';
import type { IAIProvider, ProviderConfig, FileContext } from '../domain/IAIProvider';
import { extractCanvasUpdate, cleanAssistantResponse } from '../utils/aiParsing';

const MAX_RETRY_ATTEMPTS = 2;
const MAX_CONTINUATION_TURNS = 10;
const CONTINUATION_MARKER = '<!-- CONTINUE -->';

interface TurnContext {
  prompt: string;
  type: 'initial' | 'continuation' | 'validation';
  stepCount: number;
  userImages: string[];
  fileContexts: FileContext[];
}

export class TaskOrchestrator {
  private processing = false;
  private provider: IAIProvider;
  private adapter: ICanvasAdapter | null;
  private config: ProviderConfig;

  constructor(
    provider: IAIProvider,
    adapter: ICanvasAdapter | null,
    config: ProviderConfig
  ) {
    this.provider = provider;
    this.adapter = adapter;
    this.config = config;
  }

  public async startNextTask(): Promise<void> {
    if (this.processing) return;
    
    const store = useAppStore.getState();
    const task = store.queuedMessages[0];
    
    if (!task) return;
    
    // Dequeue immediately before starting
    store.dequeueMessage();

    this.processing = true;
    store.setIsLoading(true);
    store.setContinuationTurn(0);

    try {
      await this.executeTask(task);
    } catch (error: unknown) {
      store.addMessage({ 
        role: 'assistant', 
        content: `**Error:** ${error instanceof Error ? error.message : String(error)}` 
      });
    } finally {
      const finalStore = useAppStore.getState();
      finalStore.setIsLoading(false);
      finalStore.setContinuationTurn(0);
      this.processing = false;

      if (finalStore.queuedMessages.length > 0) {
        Promise.resolve().then(() => this.startNextTask());
      }
    }
  }

  private async executeTask(task: QueuedMessage): Promise<void> {
    let turnCount = 0;
    let shouldContinue = true;
    let isFirstTurn = true;
    let anyCanvasUpdate = false;

    while (shouldContinue && turnCount < MAX_CONTINUATION_TURNS) {
      turnCount++;
      useAppStore.getState().setContinuationTurn(turnCount);
      useAppStore.getState().setIsLoading(true);

      const turnPrompt = isFirstTurn
        ? task.prompt
        : `[System: Your previous canvas_update (step ${turnCount - 1}) has been applied successfully. You are now on step ${turnCount}/${MAX_CONTINUATION_TURNS}. Here is a fresh screenshot and JSON of the updated canvas. Continue building the architecture — add the next batch of elements. Remember: do NOT re-output elements you already placed unless modifying them.]`;

      const result = await this.processTurn({
        prompt: turnPrompt,
        type: isFirstTurn ? 'initial' : 'continuation',
        stepCount: turnCount,
        userImages: isFirstTurn ? task.images : [],
        fileContexts: isFirstTurn ? task.fileContexts : [],
      });

      shouldContinue = result.shouldContinue;
      if (result.hadCanvasUpdate) anyCanvasUpdate = true;

      isFirstTurn = false;

      if (shouldContinue) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    if (anyCanvasUpdate) {
      await new Promise(resolve => setTimeout(resolve, 500));
      useAppStore.getState().setContinuationTurn(turnCount + 1);
      useAppStore.getState().setIsLoading(true);

      const valPrompt = `[System: All canvas updates have been applied. Here is a fresh screenshot of the final result. Please validate: are all components visible, properly spaced, and correctly connected? Are labels readable? Is the layout clean? If you see any issues, output a corrective \`\`\`json canvas_update\`\`\` block. If everything looks good, briefly confirm to the user that the diagram is complete.]`;

      await this.processTurn({
        prompt: valPrompt,
        type: 'validation',
        stepCount: turnCount + 1,
        userImages: [],
        fileContexts: [],
      });
    }
  }

  private async processTurn(ctx: TurnContext): Promise<{ shouldContinue: boolean; hadCanvasUpdate: boolean }> {
    if (!this.adapter) return { shouldContinue: false, hadCanvasUpdate: false };

    const { imageBase64, canvasJson, viewportContext } = await this.adapter.getSnapshot();

    if (ctx.type === 'validation' && !imageBase64) {
      return { shouldContinue: false, hadCanvasUpdate: false };
    }

    const store = useAppStore.getState();
    const currentMessages = store.messages;

    store.addMessage({
      role: 'user',
      content: ctx.prompt,
      metadata: {
        imageBase64: imageBase64 || undefined,
        userImages: ctx.type === 'initial' && ctx.userImages.length > 0 ? ctx.userImages : undefined,
        isContinuation: ctx.type !== 'initial',
        continuationStep: ctx.stepCount,
      },
    });

    store.setStreamingMessage({ content: "", reasoning: null, activities: [] });

    const { content: responseText, reasoning, usage, activities } = await this.provider.sendMessage({
      prompt: ctx.prompt,
      imageBase64,
      canvasJson,
      viewportContext,
      history: currentMessages,
      onUpdate: (update) => {
        store.setIsLoading(false);
        store.setStreamingMessage(update);
      },
      userImages: ctx.type === 'initial' && ctx.userImages.length > 0 ? ctx.userImages : undefined,
      fileContexts: ctx.type === 'initial' && ctx.fileContexts.length > 0 ? ctx.fileContexts : undefined,
    }, this.config);

    store.setStreamingMessage(null);
    store.setIsLoading(true);

    if (usage) {
      store.setContextUsage(usage);
    }

    const latestMessages = useAppStore.getState().messages;
    const { warning: canvasWarning, hadUpdate: hadCanvasUpdate } = await this.tryApplyCanvasUpdate(
      responseText, latestMessages
    );

    const shouldContinue = responseText.includes(CONTINUATION_MARKER);
    const cleanedContent = cleanAssistantResponse(responseText);
    const strippedContent = cleanedContent.replace(CONTINUATION_MARKER, '').trim();
    const defaultMsg = ctx.type === 'validation' ? '*Validated the canvas.*' : '*Updated the canvas.*';
    const displayContent = canvasWarning
      ? `${strippedContent || defaultMsg}\n\n${canvasWarning}`
      : (strippedContent || defaultMsg);

    let taskStatus: 'continuing' | 'completed' | 'validating' | undefined;
    if (ctx.type === 'validation') {
      taskStatus = 'completed';
    } else if (shouldContinue) {
      taskStatus = 'continuing';
    } else if (ctx.type === 'continuation' && !shouldContinue) {
      taskStatus = 'completed';
    } else if (ctx.type === 'initial' && !shouldContinue) {
      taskStatus = 'completed';
    }

    store.addMessage({
      role: 'assistant',
      content: displayContent,
      reasoning: reasoning || undefined,
      metadata: {
        rawContent: responseText,
        isContinuation: ctx.type !== 'validation' && (ctx.type !== 'initial' || shouldContinue),
        continuationStep: ctx.type === 'validation' ? undefined : ctx.stepCount,
        continuationTotal: taskStatus === 'completed' ? ctx.stepCount : undefined,
        taskStatus,
        activities,
      },
    });

    return { shouldContinue, hadCanvasUpdate };
  }

  private async tryApplyCanvasUpdate(
    responseText: string,
    messages: ReturnType<typeof useAppStore.getState>['messages'],
  ): Promise<{ warning: string; hadUpdate: boolean; fixedResponse?: string }> {
    const updateResult = extractCanvasUpdate(responseText);

    if (updateResult === null) return { warning: '', hadUpdate: false };

    if (updateResult.ok && this.adapter) {
      const applyResult = this.adapter.applyUpdate(updateResult.elements);
      if (applyResult.applied) return { warning: '', hadUpdate: true };

      const retryStatus = await this.retryCanvasUpdate(responseText, applyResult.error || 'Unknown hydration error', messages);
      return {
        warning: retryStatus.warning,
        hadUpdate: true,
        fixedResponse: retryStatus.fixedResponse,
      };
    }

    const retryError = !updateResult.ok ? updateResult.error : 'Unknown parsing error';
    const retryStatus = await this.retryCanvasUpdate(responseText, retryError, messages);
    return {
      warning: retryStatus.warning,
      hadUpdate: true,
      fixedResponse: retryStatus.fixedResponse,
    };
  }

  private async retryCanvasUpdate(
    initialMalformedResponse: string,
    initialErrorDetail: string,
    messages: ReturnType<typeof useAppStore.getState>['messages'],
  ): Promise<{ warning: string; fixedResponse?: string }> {
    let currentMalformed = initialMalformedResponse;
    let currentError = initialErrorDetail;

    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      try {
        const { content: retryText } = await this.provider.retryMessage(messages, currentMalformed, currentError, this.config);
        const retryResult = extractCanvasUpdate(retryText);

        if (retryResult === null) {
          currentError = `Retry ${attempt}: No canvas_update block found in response`;
          currentMalformed = retryText;
          continue;
        }

        if (!retryResult.ok) {
          currentError = `Retry ${attempt}: ${retryResult.error}`;
          currentMalformed = retryText;
          continue;
        }

        if (this.adapter) {
          const applyResult = this.adapter.applyUpdate(retryResult.elements);

          if (applyResult.applied) {
            return { warning: '', fixedResponse: retryText };
          }

          currentError = `Retry ${attempt}: ${applyResult.error}`;
        }
        
        currentMalformed = retryText;
      } catch (retryError: unknown) {
        currentError = `Retry ${attempt} failed: ${retryError instanceof Error ? retryError.message : String(retryError)}`;
      }
    }

    return { warning: `*(Warning: Failed to apply canvas update after ${MAX_RETRY_ATTEMPTS + 1} attempts. Last error: ${currentError})*` };
  }
}
