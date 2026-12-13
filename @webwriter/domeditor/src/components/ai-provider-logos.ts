import {html} from "lit"
import {unsafeSVG} from "lit/directives/unsafe-svg.js"
import openAILogo from "@lobehub/icons-static-svg/icons/openai.svg?raw"
import xAILogo from "@lobehub/icons-static-svg/icons/xai.svg?raw"
import {siClaude, siDeepseek, siGooglegemini, siMistralai, siOllama, siOpenrouter} from "simple-icons"
import {ribbonIcon} from "../ribbon-icons"
import type {AIProviderPreset} from "../ai-provider"

// Lobe Icons (MIT) supply OpenAI's and xAI's marks, simple-icons (CC0) the others.
// All logos draw in currentColor so they follow the button's text and states.
const filledLogo = (path: string) => `<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="${path}"/></svg>`
/** A Lobe Icons SVG without its fixed size, inline style and title. */
const lobeLogo = (svg: string) => svg.replace(/\s(?:height|width|style)="[^"]*"/g, "").replace(/<title>.*?<\/title>/, "")
const providerLogos: Partial<Record<AIProviderPreset, string>> = {
  openai: lobeLogo(openAILogo),
  xai: lobeLogo(xAILogo),
  claude: filledLogo(siClaude.path),
  gemini: filledLogo(siGooglegemini.path),
  mistral: filledLogo(siMistralai.path),
  deepseek: filledLogo(siDeepseek.path),
  openrouter: filledLogo(siOpenrouter.path),
  ollama: filledLogo(siOllama.path),
}

export const providerLogo = (preset: AIProviderPreset) => html`<span class="provider-icon" aria-hidden="true">${
  providerLogos[preset] ? unsafeSVG(providerLogos[preset]) : ribbonIcon("AI")}</span>`
