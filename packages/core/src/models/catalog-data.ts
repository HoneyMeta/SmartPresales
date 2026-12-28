// Generated: file lists and hashes of the original publishers' files. Mirrors were kept only where the content is identical.
import type { LocalModel } from './catalog.ts';

export const CATALOG: LocalModel[] = [
 {
  "id": "bge-small-zh-v1.5",
  "kind": "embed",
  "name": "BGE 中文向量模型（小）",
  "note": "知识库按意思检索用。",
  "license": "MIT",
  "dir": "bge-small-zh-v1.5",
  "recommended": true,
  "files": [
   {
    "path": "onnx/model_int8.onnx",
    "size": 23903394,
    "sha256": "b9837c19ce154ff0726d398ee77abbc03a7faf0476c6f93016c84e531be7ebb5",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-small-zh-v1.5/resolve/master/onnx/model_int8.onnx",
     "https://hf-mirror.com/Xenova/bge-small-zh-v1.5/resolve/main/onnx/model_int8.onnx",
     "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main/onnx/model_int8.onnx"
    ]
   },
   {
    "path": "tokenizer.json",
    "size": 439125,
    "sha256": "48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-small-zh-v1.5/resolve/master/tokenizer.json",
     "https://hf-mirror.com/Xenova/bge-small-zh-v1.5/resolve/main/tokenizer.json",
     "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main/tokenizer.json"
    ]
   },
   {
    "path": "config.json",
    "size": 716,
    "sha256": "d4193ead3a810fd694fa8a31d7fc72fbaebc0668b603e398734bf2f6538ff42f",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-small-zh-v1.5/resolve/master/config.json",
     "https://hf-mirror.com/Xenova/bge-small-zh-v1.5/resolve/main/config.json",
     "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main/config.json"
    ]
   },
   {
    "path": "tokenizer_config.json",
    "size": 367,
    "sha256": "e6f3b96db926a37d4039995fbf5ad17de158dfb8f6343d607e4dbaad18d75f5a",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-small-zh-v1.5/resolve/master/tokenizer_config.json",
     "https://hf-mirror.com/Xenova/bge-small-zh-v1.5/resolve/main/tokenizer_config.json",
     "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main/tokenizer_config.json"
    ]
   }
  ]
 },
 {
  "id": "bge-reranker-base",
  "kind": "rerank",
  "name": "BGE 重排模型",
  "note": "把检索结果按相关程度重新排一遍，回答更准。",
  "license": "MIT",
  "dir": "bge-reranker-base",
  "recommended": true,
  "files": [
   {
    "path": "onnx/model_int8.onnx",
    "size": 278825308,
    "sha256": "2059d8ef0b6e935b4845e11b38c9af9e9e2e7b91f69fc99efe03254e0a7da8d3",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-reranker-base/resolve/master/onnx/model_int8.onnx",
     "https://hf-mirror.com/Xenova/bge-reranker-base/resolve/main/onnx/model_int8.onnx",
     "https://huggingface.co/Xenova/bge-reranker-base/resolve/main/onnx/model_int8.onnx"
    ]
   },
   {
    "path": "tokenizer.json",
    "size": 17098079,
    "sha256": "48564c5c7d3fa64d85d95e65414a542385f88b0f128fd8d4163fd7a57f2be05c",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-reranker-base/resolve/master/tokenizer.json",
     "https://hf-mirror.com/Xenova/bge-reranker-base/resolve/main/tokenizer.json",
     "https://huggingface.co/Xenova/bge-reranker-base/resolve/main/tokenizer.json"
    ]
   },
   {
    "path": "config.json",
    "size": 782,
    "sha256": "b6575b9d5be20d6747417c8e20c5a0db1636356e0b6d422d7244c628423c4d4c",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-reranker-base/resolve/master/config.json",
     "https://hf-mirror.com/Xenova/bge-reranker-base/resolve/main/config.json",
     "https://huggingface.co/Xenova/bge-reranker-base/resolve/main/config.json"
    ]
   },
   {
    "path": "tokenizer_config.json",
    "size": 443,
    "sha256": "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
    "urls": [
     "https://modelscope.cn/models/Xenova/bge-reranker-base/resolve/master/tokenizer_config.json",
     "https://hf-mirror.com/Xenova/bge-reranker-base/resolve/main/tokenizer_config.json",
     "https://huggingface.co/Xenova/bge-reranker-base/resolve/main/tokenizer_config.json"
    ]
   }
  ]
 },
 {
  "id": "sense-voice",
  "kind": "asr",
  "name": "SenseVoice 语音识别",
  "note": "语音提问用，支持中文、英文、粤语、日语、韩语。",
  "license": "FunASR Model License",
  "dir": "sense-voice",
  "recommended": true,
  "files": [
   {
    "path": "model.int8.onnx",
    "size": 239233841,
    "sha256": "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51",
    "urls": [
     "https://modelscope.cn/models/pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue/resolve/master/model.int8.onnx",
     "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx",
     "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx"
    ]
   },
   {
    "path": "tokens.txt",
    "size": 315894,
    "sha256": "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc",
    "urls": [
     "https://modelscope.cn/models/pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue/resolve/master/tokens.txt",
     "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt",
     "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt"
    ]
   },
   {
    "path": "LICENSE",
    "size": 71,
    "sha256": "221c6df10b0931a5629adad671ea48fb7747e034c414b6d2bfa275bc3dd4ea17",
    "urls": [
     "https://modelscope.cn/models/pengzhendong/sherpa-onnx-sense-voice-zh-en-ja-ko-yue/resolve/master/LICENSE",
     "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/LICENSE",
     "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/LICENSE"
    ]
   }
  ]
 },
 {
  "id": "kokoro-zh-en",
  "kind": "tts",
  "name": "Kokoro 中文语音",
  "note": "离线讲解语音，12 个音色。生成比播放慢，适合提前生成讲解，不适合现场答疑。",
  "license": "Apache-2.0",
  "dir": "kokoro-zh-en",
  "recommended": false,
  "voices": [
   {
    "id": 3,
    "name": "女声 1",
    "gender": "female"
   },
   {
    "id": 10,
    "name": "女声 2",
    "gender": "female"
   },
   {
    "id": 18,
    "name": "女声 3",
    "gender": "female"
   },
   {
    "id": 26,
    "name": "女声 4",
    "gender": "female"
   },
   {
    "id": 36,
    "name": "女声 5",
    "gender": "female"
   },
   {
    "id": 47,
    "name": "女声 6",
    "gender": "female"
   },
   {
    "id": 55,
    "name": "女声 7",
    "gender": "female"
   },
   {
    "id": 58,
    "name": "男声 1",
    "gender": "male"
   },
   {
    "id": 62,
    "name": "男声 2",
    "gender": "male"
   },
   {
    "id": 70,
    "name": "男声 3",
    "gender": "male"
   },
   {
    "id": 80,
    "name": "男声 4",
    "gender": "male"
   },
   {
    "id": 95,
    "name": "男声 5",
    "gender": "male"
   }
  ],
  "files": [
   {
    "path": "model.int8.onnx",
    "size": 114203914,
    "sha256": "05d793700b0b507f760c183c0e39bdd6a97b43d32fdc7bf7b54a5179f1b11222",
    "urls": [
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/model.int8.onnx",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/model.int8.onnx"
    ]
   },
   {
    "path": "voices.bin",
    "size": 53790720,
    "sha256": "e64a5a581d8c2a350d848f51c3121657cd83aa07ed6109172177345874a7244c",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/voices.bin",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/voices.bin",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/voices.bin"
    ]
   },
   {
    "path": "dict/idf.utf8",
    "size": 5998717,
    "sha256": "dbd1e03d72b2263cc8d84a4304ed77677eed9e7deaf43a1a5133bbba9733b535",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/idf.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/idf.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/idf.utf8"
    ]
   },
   {
    "path": "lexicon-us-en.txt",
    "size": 5956885,
    "sha256": "7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/lexicon-us-en.txt",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/lexicon-us-en.txt",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/lexicon-us-en.txt"
    ]
   },
   {
    "path": "dict/jieba.dict.utf8",
    "size": 5071204,
    "sha256": "3043b77068e09c9904f27cad82f12b6ebe9dbdb5aeff3b25e45ab7f9c1122b55",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/jieba.dict.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/jieba.dict.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/jieba.dict.utf8"
    ]
   },
   {
    "path": "lexicon-zh.txt",
    "size": 2120131,
    "sha256": "fea060803db3e59193987f1a3436f56917bda09f3b3595b6588e46ae60cebf93",
    "urls": [
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/lexicon-zh.txt",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/lexicon-zh.txt"
    ]
   },
   {
    "path": "dict/pos_dict/prob_emit.utf8",
    "size": 1687686,
    "sha256": "c33c4cb7edf3b3a5947df7209b6e9f267eae1f21335d9e2bd2521ea07105457a",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/pos_dict/prob_emit.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/prob_emit.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/prob_emit.utf8"
    ]
   },
   {
    "path": "espeak-ng-data/cmn_dict",
    "size": 1566335,
    "sha256": "109aaa7708d3727382acb3ae41d8e2094a7e2bb9f651a81835be22a6f08071fe",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/cmn_dict",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/cmn_dict",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/cmn_dict"
    ]
   },
   {
    "path": "dict/user.dict.utf8",
    "size": 829194,
    "sha256": "5faabcd0c52adf512de77fd7eee3d556da8c98b50f493b47c66a981b3a24959c",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/user.dict.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/user.dict.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/user.dict.utf8"
    ]
   },
   {
    "path": "espeak-ng-data/phondata",
    "size": 550424,
    "sha256": "4e0288957874029a8c3c9f41a8f517ad4bf18127046decbdd4b9d1d6807ce3a3",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/phondata",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phondata",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phondata"
    ]
   },
   {
    "path": "dict/hmm_model.utf8",
    "size": 519739,
    "sha256": "f17790586ac86dd048c8adffed052c4bd2b28ed0682972c1275e59040c0589a7",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/hmm_model.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/hmm_model.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/hmm_model.utf8"
    ]
   },
   {
    "path": "dict/pos_dict/char_state_tab.utf8",
    "size": 327139,
    "sha256": "28b7be1dd7369766a51445af4d42e9a2ba4bf374c13be5bc1ca7721e27271dbb",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/pos_dict/char_state_tab.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/char_state_tab.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/char_state_tab.utf8"
    ]
   },
   {
    "path": "espeak-ng-data/en_dict",
    "size": 166944,
    "sha256": "71bd330ba8a2e3e8076e631508208ef49449d6147c17b7bd2b4b1e1468292e35",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/en_dict",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/en_dict",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/en_dict"
    ]
   },
   {
    "path": "dict/pos_dict/prob_trans.utf8",
    "size": 124159,
    "sha256": "f22363e2307408293d180c6f9f6b5cb75879d52f722f7764fa2d3d0ae2400236",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/pos_dict/prob_trans.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/prob_trans.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/prob_trans.utf8"
    ]
   },
   {
    "path": "phone-zh.fst",
    "size": 88630,
    "sha256": "1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/phone-zh.fst",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/phone-zh.fst",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/phone-zh.fst"
    ]
   },
   {
    "path": "number-zh.fst",
    "size": 64482,
    "sha256": "743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/number-zh.fst",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/number-zh.fst",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/number-zh.fst"
    ]
   },
   {
    "path": "date-zh.fst",
    "size": 59154,
    "sha256": "eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/date-zh.fst",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/date-zh.fst",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/date-zh.fst"
    ]
   },
   {
    "path": "espeak-ng-data/phontab",
    "size": 55796,
    "sha256": "886f3fa402cb0ba73d483aa8ad000af47a6b7cc06293c75a97913fba68a530f6",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/phontab",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phontab",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phontab"
    ]
   },
   {
    "path": "espeak-ng-data/phonindex",
    "size": 39074,
    "sha256": "3ca7b8fa3b42624e4b0f152707e7a39245fce569aa99ea47c055d9e622fcf0c4",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/phonindex",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phonindex",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phonindex"
    ]
   },
   {
    "path": "espeak-ng-data/phondata-manifest",
    "size": 21821,
    "sha256": "7b387af0702c7cf0b61f0bead68feded0bd8e1620729b0b252e76acbc30d3813",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/phondata-manifest",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phondata-manifest",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/phondata-manifest"
    ]
   },
   {
    "path": "LICENSE",
    "size": 11358,
    "sha256": "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    "urls": [
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/LICENSE",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/LICENSE"
    ]
   },
   {
    "path": "dict/stop_words.utf8",
    "size": 8974,
    "sha256": "b788b8a939d2e2fe079abd579ea98f12f9fb84370bfd0dddd81bb9381f7ab42c",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/stop_words.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/stop_words.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/stop_words.utf8"
    ]
   },
   {
    "path": "dict/pos_dict/prob_start.utf8",
    "size": 4347,
    "sha256": "13623ea0e9300bdb597cb2da28770b7b385d6c0098d66e516083fb01b6bd5d96",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/pos_dict/prob_start.utf8",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/prob_start.utf8",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/pos_dict/prob_start.utf8"
    ]
   },
   {
    "path": "espeak-ng-data/intonations",
    "size": 2040,
    "sha256": "3f8af65fd3eda9759a10f021d61361c120871f463515229c925995c7f90918cc",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/intonations",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/intonations",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/intonations"
    ]
   },
   {
    "path": "tokens.txt",
    "size": 1111,
    "sha256": "931ab2df2400cd65d580a22402024c2347ced8ae9ea300e545144b1aacc48e14",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/tokens.txt",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/tokens.txt",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/tokens.txt"
    ]
   },
   {
    "path": "espeak-ng-data/lang/sit/cmn",
    "size": 686,
    "sha256": "a130a38e3b622735c2401cb37f6719f46995e84a133729185cef9a543ec0b072",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/lang/sit/cmn",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/lang/sit/cmn",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/lang/sit/cmn"
    ]
   },
   {
    "path": "dict/README.md",
    "size": 683,
    "sha256": "8bcc7c2ed7dff082d9a99c09de0bfd72249bf3b5c4298a3af328da40cbd8cfd1",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/README.md",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/README.md",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/README.md"
    ]
   },
   {
    "path": "dict/generate_user_dict.py",
    "size": 545,
    "sha256": "24541017b4b60d8e1ad94a5165f7097d2fd107d4ceecbf13583dd37682fdd2a7",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/dict/generate_user_dict.py",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/generate_user_dict.py",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/dict/generate_user_dict.py"
    ]
   },
   {
    "path": "espeak-ng-data/lang/gmw/en-US",
    "size": 257,
    "sha256": "41534c2a22df5dd4f1052ff9e1a33a3ea7bff5a26b5c02bdad5ba8ddb7524704",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/lang/gmw/en-US",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/lang/gmw/en-US",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/lang/gmw/en-US"
    ]
   },
   {
    "path": "espeak-ng-data/lang/gmw/en",
    "size": 140,
    "sha256": "4605d5330801de3641c6e366d15f129ea1f5ffbce8722642aba01ace07ab9c83",
    "urls": [
     "https://modelscope.cn/models/liaowenbin/kokoro-int8-multi-lang-v1_1/resolve/master/espeak-ng-data/lang/gmw/en",
     "https://hf-mirror.com/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/lang/gmw/en",
     "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_1/resolve/main/espeak-ng-data/lang/gmw/en"
    ]
   }
  ]
 }
];
