import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

const handler = new WebWorkerMLCEngineHandler();

self.onmessage = (msg: MessageEvent) => {
  try {
    handler.onmessage(msg);
  } catch (err) {
    console.error('[Buyo WebLLM Worker] Failed to handle message:', err);
  }
};
