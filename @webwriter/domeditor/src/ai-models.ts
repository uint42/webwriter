import type {AIEffort, AIProviderConfig, AIProviderPreset} from "./ai-provider"

/** What a model shows of its reasoning while it streams: readable summaries, the raw chain of
 * thought, or nothing but the fact that it thinks. */
export type AIReasoningDisplay = "summary" | "raw" | "hidden"

export type AIModelInfo = {
  id: string
  name: string
  /** One short phrase for the picker. */
  description?: string
  /** Efforts the model accepts, from least to most reasoning; none when it has no effort control. */
  efforts?: readonly AIEffort[]
  defaultEffort?: AIEffort
  reasoning?: AIReasoningDisplay | false
  input?: {image?: boolean, pdf?: boolean}
  /** The lab that made it, for providers that host many labs' models (OpenRouter). */
  lab?: string
  /** The everyday model a new provider starts with; catalogs list the most capable first. */
  recommended?: boolean
}

export type AIModelCatalog = {
  /** The currently relevant models, most capable first. */
  featured: readonly AIModelInfo[]
  /** Older models that are still available, behind "Show more". */
  more: readonly AIModelInfo[]
}

export const AI_EFFORT_LABELS: Record<AIEffort, string> = {
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
}

const all: readonly AIEffort[] = ["low", "medium", "high", "xhigh", "max"]
const withNone: readonly AIEffort[] = ["none", "low", "medium", "high", "xhigh", "max"]
const lmh: readonly AIEffort[] = ["low", "medium", "high"]
const vision = {image: true, pdf: true} as const
const imagesOnly = {image: true} as const
const textOnly = {} as const

/** Researched against each provider's documentation in December 2026. A provider's live model list
 * (stored with the provider in settings) adds whatever is missing here behind "Show more". */
const catalogs: Partial<Record<AIProviderPreset, AIModelCatalog>> = {
  openai: {
    featured: [
      {id: "gpt-6.3-astra", name: "GPT-6.3 Astra", description: "Hardest tasks", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-6.2-sol", recommended: true, name: "GPT-6.2 Sol", description: "Everyday model", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-6.1-terra", name: "GPT-6.1 Terra", description: "Fast and efficient", efforts: withNone, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-6-luna", name: "GPT-6 Luna", description: "Fastest, lowest cost", efforts: withNone, defaultEffort: "medium", reasoning: "summary", input: vision},
    ],
    more: [
      {id: "gpt-6.2-astra", name: "GPT-6.2 Astra", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-6-sol", name: "GPT-6 Sol", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-6-astra", name: "GPT-6 Astra", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-5.6-sol", name: "GPT-5.6 Sol", efforts: withNone, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-5.6-terra", name: "GPT-5.6 Terra", efforts: withNone, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-5.6-luna", name: "GPT-5.6 Luna", efforts: withNone, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-5.5", name: "GPT-5.5", efforts: ["none", "low", "medium", "high", "xhigh"], defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gpt-5.4", name: "GPT-5.4", efforts: ["none", "low", "medium", "high", "xhigh"], defaultEffort: "none", reasoning: "summary", input: vision},
      {id: "gpt-5.4-mini", name: "GPT-5.4 mini", efforts: ["none", "low", "medium", "high", "xhigh"], defaultEffort: "none", reasoning: "summary", input: vision},
    ],
  },
  claude: {
    featured: [
      {id: "claude-fable-5-2", name: "Claude Fable 5.2", description: "Most capable", efforts: all, defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "claude-opus-5-5", name: "Claude Opus 5.5", description: "Complex work", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "claude-sonnet-5-5", recommended: true, name: "Claude Sonnet 5.5", description: "Balanced everyday model", efforts: all, defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "claude-haiku-5-5", name: "Claude Haiku 5.5", description: "Fastest", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
    ],
    more: [
      {id: "claude-opus-5", name: "Claude Opus 5", efforts: all, defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "claude-sonnet-5", name: "Claude Sonnet 5", efforts: all, defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "claude-opus-4-8", name: "Claude Opus 4.8", efforts: all, defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", efforts: ["low", "medium", "high", "max"], defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "claude-haiku-4-5", name: "Claude Haiku 4.5", reasoning: "summary", input: vision},
    ],
  },
  gemini: {
    featured: [
      {id: "gemini-4-carbon", name: "Gemini 4 Carbon", description: "Strongest reasoning", efforts: lmh, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gemini-4-neon", name: "Gemini 4 Neon", description: "Strong and quick", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "gemini-4-hydrogen", recommended: true, name: "Gemini 4 Hydrogen", description: "Fast everyday model", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", description: "Fast", efforts: lmh, defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", description: "Lowest cost", efforts: ["minimal", "low", "medium", "high"], defaultEffort: "minimal", reasoning: "summary", input: vision},
    ],
    more: [
      {id: "gemini-3.6-flash", name: "Gemini 3.6 Flash", efforts: ["minimal", "low", "medium", "high"], defaultEffort: "medium", reasoning: "summary", input: vision},
      {id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro (preview)", efforts: lmh, defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash-Lite", efforts: ["minimal", "low", "medium", "high"], defaultEffort: "minimal", reasoning: "summary", input: vision},
      {id: "gemini-3-flash-preview", name: "Gemini 3 Flash (preview)", efforts: ["minimal", "low", "medium", "high"], defaultEffort: "high", reasoning: "summary", input: vision},
      {id: "gemini-2.5-flash-lite", name: "Gemini 2.5 Flash-Lite", reasoning: "summary", input: vision},
    ],
  },
  mistral: {
    featured: [
      {id: "mistral-large-4-0", recommended: true, name: "Mistral Large 4", description: "Flagship reasoning", efforts: lmh, defaultEffort: "high", reasoning: "raw", input: imagesOnly},
      {id: "zai-glm-5-3", name: "GLM 5.3", description: "Z.ai, open weights", efforts: lmh, defaultEffort: "high", reasoning: "raw", input: textOnly},
      {id: "deepseek-v4-1-flash-1017", name: "DeepSeek V4.1 Flash", description: "DeepSeek, open weights", efforts: ["none", "high"], defaultEffort: "high", reasoning: "raw", input: textOnly},
      {id: "mistral-small-2603", name: "Mistral Small 4", description: "Fast", efforts: ["none", "high"], defaultEffort: "high", reasoning: "raw", input: imagesOnly},
    ],
    more: [
      {id: "zai-glm-5-3-flash", name: "GLM 5.3 Flash", efforts: lmh, defaultEffort: "high", reasoning: "raw", input: textOnly},
      {id: "ministral-14b-2512", name: "Ministral 14B", reasoning: false, input: imagesOnly},
      {id: "ministral-8b-2512", name: "Ministral 8B", reasoning: false, input: imagesOnly},
      {id: "ministral-3b-2512", name: "Ministral 3B", reasoning: false, input: imagesOnly},
      {id: "mistral-medium-3-5", name: "Mistral Medium 3.5", efforts: ["none", "high"], defaultEffort: "high", reasoning: "raw", input: imagesOnly},
      {id: "mistral-large-2512", name: "Mistral Large 3", reasoning: false, input: imagesOnly},
    ],
  },
  deepseek: {
    featured: [
      {id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", description: "Strongest", efforts: ["none", "low", "high", "max"], defaultEffort: "high", reasoning: "raw", input: textOnly},
      {id: "deepseek-flash", recommended: true, name: "DeepSeek V4.1 Flash", description: "Fast, low cost", efforts: ["none", "low", "high", "max"], defaultEffort: "high", reasoning: "raw", input: imagesOnly},
    ],
    more: [],
  },
  xai: {
    featured: [
      {id: "grok-4.7", recommended: true, name: "Grok 4.7", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", reasoning: "summary", input: imagesOnly},
      {id: "grok-4.6", name: "Grok 4.6", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", reasoning: "hidden", input: imagesOnly},
      {id: "grok-4.3", name: "Grok 4.3", description: "Lower cost", efforts: ["none", "low", "medium"], defaultEffort: "low", reasoning: "hidden", input: imagesOnly},
    ],
    more: [
      {id: "grok-4.5", name: "Grok 4.5", efforts: lmh, defaultEffort: "high", reasoning: "hidden", input: imagesOnly},
      {id: "grok-4.20-0309-reasoning", name: "Grok 4.20 Reasoning", reasoning: "hidden", input: imagesOnly},
      {id: "grok-4.20-0309-non-reasoning", name: "Grok 4.20", reasoning: false, input: imagesOnly},
    ],
  },
  openrouter: {
    featured: [
      {lab: "Anthropic", id: "anthropic/claude-fable-5.2", name: "Claude Fable 5.2", efforts: all, defaultEffort: "high", reasoning: "summary", input: vision},
      {lab: "Anthropic", id: "anthropic/claude-opus-5.5", name: "Claude Opus 5.5", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "Anthropic", id: "anthropic/claude-sonnet-5.5", recommended: true, name: "Claude Sonnet 5.5", efforts: all, defaultEffort: "high", reasoning: "summary", input: vision},
      {lab: "Anthropic", id: "anthropic/claude-haiku-5.5", name: "Claude Haiku 5.5", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "OpenAI", id: "openai/gpt-6.3-astra", name: "GPT-6.3 Astra", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "OpenAI", id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: all, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "OpenAI", id: "openai/gpt-6.1-terra", name: "GPT-6.1 Terra", efforts: withNone, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "OpenAI", id: "openai/gpt-6-luna", name: "GPT-6 Luna", efforts: withNone, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "Google", id: "google/gemini-4-carbon", name: "Gemini 4 Carbon", efforts: lmh, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "Google", id: "google/gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", reasoning: "summary", input: vision},
      {lab: "Google", id: "google/gemini-4-hydrogen", name: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", reasoning: "summary", input: vision},
      {lab: "Google", id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", efforts: lmh, defaultEffort: "medium", reasoning: "summary", input: vision},
      {lab: "DeepSeek", id: "deepseek/deepseek-v4-pro-0813", name: "DeepSeek V4 Pro", efforts: ["none", "low", "high"], defaultEffort: "high", reasoning: "raw", input: textOnly},
      {lab: "DeepSeek", id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", efforts: ["none", "low", "high"], defaultEffort: "high", reasoning: "raw", input: imagesOnly},
      {lab: "xAI", id: "x-ai/grok-4.7", name: "Grok 4.7", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", reasoning: "summary", input: imagesOnly},
      {lab: "xAI", id: "x-ai/grok-4.3", name: "Grok 4.3", efforts: ["none", "low", "medium"], defaultEffort: "low", reasoning: "hidden", input: imagesOnly},
      {lab: "Mistral", id: "mistralai/mistral-large-4-0", name: "Mistral Large 4", efforts: lmh, defaultEffort: "high", reasoning: "raw", input: imagesOnly},
      {lab: "Mistral", id: "mistralai/mistral-small-2603", name: "Mistral Small 4", efforts: ["none", "high"], defaultEffort: "high", reasoning: "raw", input: imagesOnly},
      {lab: "Qwen", id: "qwen/qwen4-max", name: "Qwen4 Max", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "Qwen", id: "qwen/qwen4-35b-a3b", name: "Qwen4 35B A3B", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "Moonshot", id: "moonshotai/kimi-k3.1-pro", name: "Kimi K3.1 Pro", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "Moonshot", id: "moonshotai/kimi-k3", name: "Kimi K3", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "Z.ai", id: "z-ai/glm-5.4", name: "GLM-5.4", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "Z.ai", id: "z-ai/glm-5.3-flash", name: "GLM-5.3 Flash", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "Meta", id: "meta/muse-ember", name: "Muse Ember", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "Meta", id: "meta/muse-wonder", name: "Muse Wonder", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "MiniMax", id: "minimax/minimax-m4", name: "MiniMax M4", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
      {lab: "MiniMax", id: "minimax/minimax-m3.1-flash", name: "MiniMax M3.1 Flash", efforts: lmh, defaultEffort: "medium", reasoning: "raw", input: imagesOnly},
    ],
    more: [],
  },
}

const labNames: Record<string, string> = {
  "anthropic": "Anthropic", "openai": "OpenAI", "google": "Google", "deepseek": "DeepSeek", "x-ai": "xAI",
  "mistralai": "Mistral", "qwen": "Qwen", "moonshotai": "Moonshot", "z-ai": "Z.ai", "meta": "Meta",
  "meta-llama": "Meta", "minimax": "MiniMax", "tencent": "Tencent", "amazon": "Amazon", "cohere": "Cohere",
  "nvidia": "NVIDIA", "microsoft": "Microsoft",
}

/** A readable name for a model the catalog does not know, from its ID. */
export function aiModelDisplayName(id: string) {
  const base = id.replace(/^~/, "").split("/").at(-1) ?? id
  return base.replace(/[-_]/g, " ").replace(/\b([a-z])/g, (letter: string) => letter.toUpperCase())
    .replace(/\bGpt\b/g, "GPT").replace(/\bGlm\b/g, "GLM")
}

/** The lab an OpenRouter-style model ID ("lab/model") belongs to. */
export const aiModelLab = (id: string) => {
  const lab = id.replace(/^~/, "").split("/")[0]
  return id.includes("/") ? labNames[lab] ?? aiModelDisplayName(lab) : undefined
}

export const aiModelCatalog = (preset: AIProviderPreset): AIModelCatalog => catalogs[preset] ?? {featured: [], more: []}

/** Models a provider offers, curated first: the catalog's featured models, then everything else it lists. */
export function aiProviderModels(provider: Pick<AIProviderConfig, "preset" | "models" | "managed">) {
  const catalog = aiModelCatalog(provider.preset)
  const listed = new Set(provider.models)
  // A managed provider or a live list narrows the catalog to what the account can actually use.
  const usable = (model: AIModelInfo) => !provider.models.length || listed.has(model.id)
  const featured = catalog.featured.filter(usable)
  const known = new Set([...catalog.featured, ...catalog.more].map(model => model.id))
  const more = [
    ...catalog.more.filter(usable),
    ...provider.models.filter(id => !known.has(id)).map(id => ({id, name: aiModelDisplayName(id), lab: aiModelLab(id)}) as AIModelInfo),
  ]
  // Local servers and custom endpoints have no catalog: what they list is what is relevant.
  return featured.length ? {featured, more} : {featured: more, more: []}
}

/** Everything known about a model, or a sensible default for one the catalog does not list. */
export function aiModelInfo(preset: AIProviderPreset, id: string): AIModelInfo {
  const catalog = aiModelCatalog(preset)
  return [...catalog.featured, ...catalog.more].find(model => model.id === id)
    ?? {id, name: aiModelDisplayName(id), lab: aiModelLab(id), input: {image: true}}
}

/** Cheap, quick models that name chats, with as little reasoning as each allows. Local servers and
 * custom endpoints have none: they name chats with the chat's own model. */
const titleModels: Partial<Record<AIProviderPreset, {model: string, effort?: AIEffort}>> = {
  openai: {model: "gpt-6-luna", effort: "none"},
  claude: {model: "claude-haiku-5-5", effort: "low"},
  gemini: {model: "gemini-3.5-flash-lite", effort: "minimal"},
  mistral: {model: "ministral-8b-2512"},
  deepseek: {model: "deepseek-flash", effort: "none"},
  xai: {model: "grok-4.3", effort: "none"},
  openrouter: {model: "openai/gpt-6-luna", effort: "none"},
}

/** The model that names a chat on this provider: its title model when the account offers it, else
 * the chat's own model at its lowest effort. */
export function aiTitleModel(provider: Pick<AIProviderConfig, "preset" | "models">, chatModel: string): {model: string, effort?: AIEffort} {
  const title = titleModels[provider.preset]
  if(title && (!provider.models.length || provider.models.includes(title.model))) return title
  return {model: chatModel, effort: aiModelInfo(provider.preset, chatModel).efforts?.[0]}
}

/** The effort to use for a model: the user's last choice when the model accepts it, else its default. */
export function resolveAIModelEffort(model: AIModelInfo, preferred?: AIEffort): AIEffort | undefined {
  if(!model.efforts?.length) return undefined
  if(preferred && model.efforts.includes(preferred)) return preferred
  return model.defaultEffort ?? (model.efforts.includes("medium") ? "medium" : model.efforts.at(-1))
}
