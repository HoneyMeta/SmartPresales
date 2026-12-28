// Knowledge base and question answering.
//
//   const models = createLocalModels({ workerPath, embedDir, rerankDir });
//   const kb = openKnowledgeBase({ file, embedder: models.embedder, reranker: models.reranker, terms, synonyms });
//   await kb.add([{ kind: 'file', path, origin: 'pack:smartmom' }], onProgress);
//   const answer = await createAnswerer({ kb, llm }).ask('报工可以用手机吗', { qa, context, history, onSentence });
export * from './types.ts';
export { openKnowledgeBase, type OpenOptions } from './kb.ts';
export { createAnswerer, DEFAULT_SENSITIVE } from './answerer.ts';
export { createLocalModels, isModelDir, type LocalModelOptions, type LocalModels } from './models/local.ts';
export { createApiEmbedder, createApiReranker, type ApiModelConfig } from './models/api.ts';
export { createLlmOcr, SUPPORTED_EXTENSIONS } from './parse/index.ts';
export { setPdfjsDir, setVecExtensionPath } from './paths.ts';
