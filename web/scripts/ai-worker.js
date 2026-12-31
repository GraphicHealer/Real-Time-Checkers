import { chooseMove } from './ai.js';

self.onmessage = event => {
  const { requestId, state, difficultyConfig } = event.data;
  try {
    const result = chooseMove(state, difficultyConfig);
    self.postMessage({ requestId, ...result });
  } catch (error) {
    self.postMessage({
      requestId,
      error: error instanceof Error ? error.message : String(error)
    });
  }
};
