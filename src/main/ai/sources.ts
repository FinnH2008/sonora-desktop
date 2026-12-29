import type { AiModelId } from '../../shared/ai.js';

/** Eine Datei aus dem Netz, deren Inhalt feststeht. */
export interface PinnedFile {
  url: string;
  bytes: number;
  sha256: string;
}

export interface AiSources {
  /** `llama-server` aus dem Projekt llama.cpp, als ZIP für Windows. */
  engine: PinnedFile & { version: string };
  models: Record<AiModelId, PinnedFile>;
}

const model = (
  repository: string,
  revision: string,
  file: string,
  bytes: number,
  sha256: string,
): PinnedFile => ({
  url: `https://huggingface.co/${repository}/resolve/${revision}/${file}`,
  bytes,
  sha256,
});

/**
 * Alles kommt von den Projekten selbst und ist auf eine Fassung festgelegt.
 * Ändert dort jemand eine Datei, lädt Sonora sie nicht.
 */
export const AI_SOURCES: AiSources = {
  engine: {
    version: 'b13793',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13793/llama-b13793-bin-win-vulkan-x64.zip',
    bytes: 31_223_423,
    sha256: '28b10b5de1dda70fd482254c165fc43b081ff696482aab792651de31e6ef547d',
  },
  models: {
    'qwen-4b': model(
      'unsloth/Qwen3-4B-Instruct-2507-GGUF',
      'a06e946bb6b655725eafa393f4a9745d460374c9',
      'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
      2_497_281_120,
      '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
    ),
    'gemma-e2b': model(
      'ggml-org/gemma-4-E2B-it-GGUF',
      '2a8538c2e2d4687953a86c422c7c623cfd022880',
      'gemma-4-E2B-it-Q4_0.gguf',
      2_841_481_184,
      '8e30dff3ac4c8434c49a7036fa15564bdbb6044e42bf04550bf1a096ad7e6a52',
    ),
    'gemma-e4b': model(
      'ggml-org/gemma-4-E4B-it-GGUF',
      '8903cb408c7df39cde2ed15fac397e6d7be92951',
      'gemma-4-E4B-it-Q4_0.gguf',
      4_590_807_392,
      'a555b900214b477d8880e7832e0b8925e139b0159640036b09fe472b6f2097f2',
    ),
    'gemma-12b': model(
      'ggml-org/gemma-4-12B-it-GGUF',
      '501d13dba70e3c02b1b12c78fd9e6b08ad413960',
      'gemma-4-12B-it-Q4_0.gguf',
      7_219_673_216,
      '3712b9bd32cae83a22f67ee7a4466d8d7a4f21646ac8a07d19bf9418e8767a70',
    ),
  },
};
