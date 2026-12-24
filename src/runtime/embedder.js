import { foldText } from "../text.js";

/**
 * Turns texts into vectors whose closeness stands for closeness in meaning.
 *
 * @typedef {object} Embedding
 * @property {string} model      Vectors of different models cannot be compared.
 * @property {number} floor      Similarity below this is noise for this model.
 * @property {Float32Array[]} vectors  One per text, each of length 1.
 *
 * @typedef {object} Embedder
 * @property {(texts: string[]) => Promise<Embedding>} embed
 */

const NGRAM_SIZE = 1024;
const NGRAM_FLOOR = 0.3; // unrelated texts still share some letter groups
const MODEL_FLOOR = 0.3; // measured with the default model: unrelated texts stay below, also across languages
const MAX_CHARS = 2000; // the model reads about 512 tokens; the start of a message says what it is about

/**
 * Needs no model: counts letter groups of three. Finds other spellings and word endings of the same
 * words, which helps with a language like Turkish, but knows nothing about meaning.
 * @implements {Embedder}
 */
export class NgramEmbedder {
  async embed(texts) {
    return { model: `ngram-${NGRAM_SIZE}`, floor: NGRAM_FLOOR, vectors: texts.map(ngramVector) };
  }
}

function ngramVector(text) {
  const vector = new Float32Array(NGRAM_SIZE);
  const words = foldText(text)
    .slice(0, MAX_CHARS)
    .split(/[^\p{L}\p{N}]+/u);
  for (const word of words.filter((item) => item.length > 1)) {
    const padded = ` ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) vector[hash(padded.slice(i, i + 3)) % NGRAM_SIZE] += 1;
  }
  return normalize(vector);
}

function hash(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value >>> 0;
}

function normalize(vector) {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

/**
 * A multilingual sentence model that runs on this computer. It has to be one that puts a question
 * and its answer close together without being told which is which, as the paraphrase models do. The library and the model are loaded on
 * first use; the model is downloaded once. If either is missing, `fallback` answers instead, so a
 * search always works.
 * @implements {Embedder}
 */
export class ModelEmbedder {
  #model;
  #cacheDir;
  #fallback;
  #loading = null;

  constructor({ model, cacheDir, fallback = new NgramEmbedder() }) {
    this.#model = model;
    this.#cacheDir = cacheDir;
    this.#fallback = fallback;
  }

  async embed(texts) {
    const extract = await (this.#loading ??= this.#load());
    if (!extract) return this.#fallback.embed(texts);
    if (!texts.length) return { model: this.#model, floor: MODEL_FLOOR, vectors: [] };
    const inputs = texts.map((text) => text.slice(0, MAX_CHARS));
    const output = await extract(inputs, { pooling: "mean", normalize: true });
    const [count, size] = output.dims;
    const vectors = Array.from({ length: count }, (unused, i) => output.data.slice(i * size, (i + 1) * size));
    return { model: this.#model, floor: MODEL_FLOOR, vectors };
  }

  async #load() {
    try {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = this.#cacheDir;
      console.log(`Loading the search model ${this.#model}; the first time it is downloaded (about 120 MB).`);
      return await pipeline("feature-extraction", this.#model, { dtype: "q8" });
    } catch (error) {
      console.error(`The search model is not available, searching by letters instead: ${error.message}`);
      return null;
    }
  }
}

export const cosine = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};
