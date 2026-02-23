import { useState, useRef } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { SettingsModal } from './SettingsModal';
import { useArchitect } from './useArchitect';
import { FileExplorer } from './components/FileExplorer';
import { ChatHeader } from './components/ChatHeader';
import { MessageList } from './components/MessageList';
import { ChatInputArea } from './components/ChatInputArea';
import { useAppStore } from './store';

export default function App(): React.ReactElement {
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showFileExplorer, setShowFileExplorer] = useState(false);

  const {
    prompt, setPrompt, isLoading, streamingMessage, queuedMessages, messages, handleSubmit, apiKey, continuationTurn,
    pendingImages, handleImageSelect, removePendingImage,
    clearMessages, contextUsage, contextLimit, providerType,
  } = useArchitect(excalidrawAPI, setShowSettings);

  const { fileContexts, removeFileContext, clearFileContexts } = useAppStore();

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleClearMessages = () => {
    clearMessages();
    clearFileContexts();
  };

  return (
    <div className="flex h-screen w-screen bg-bg-dark text-gray-100 overflow-hidden font-sans">
      <div className="flex-1 relative border-r border-border-dark shadow-[0_0_40px_rgba(0,0,0,0.5)] z-10 flex flex-col">
        <div className="absolute inset-0">
          <Excalidraw
            excalidrawAPI={setExcalidrawAPI}
            theme="dark"
            UIOptions={{
              canvasActions: { loadScene: false, export: false, saveAsImage: false }
            }}
          />
        </div>
      </div>

      <div className="w-[400px] flex flex-col bg-bg-panel z-20">
        <ChatHeader
          providerType={providerType}
          hasMessages={messages.length > 0}
          isLoading={isLoading}
          contextUsage={contextUsage}
          contextLimit={contextLimit}
          onClearMessages={handleClearMessages}
          onShowSettings={() => setShowSettings(true)}
        />

        <MessageList
          messages={messages}
          queuedMessages={queuedMessages}
          isLoading={isLoading}
          streamingMessage={streamingMessage}
          continuationTurn={continuationTurn}
          messagesEndRef={messagesEndRef}
        />

        <ChatInputArea
          prompt={prompt}
          setPrompt={setPrompt}
          handleSubmit={handleSubmit}
          fileInputRef={fileInputRef}
          handleImageSelect={handleImageSelect}
          pendingImages={pendingImages}
          removePendingImage={removePendingImage}
          fileContexts={fileContexts}
          removeFileContext={removeFileContext}
          providerType={providerType}
          apiKey={apiKey}
          onShowFileExplorer={() => setShowFileExplorer(true)}
        />
      </div>

      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {showFileExplorer && <FileExplorer onClose={() => setShowFileExplorer(false)} />}
    </div>
  );
}
