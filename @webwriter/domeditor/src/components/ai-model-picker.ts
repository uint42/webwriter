import {LitElement, css, html, nothing, type PropertyValues} from "lit"
import {unsafeSVG} from "lit/directives/unsafe-svg.js"
import chevronDown from "@tabler/icons/outline/chevron-down.svg?raw"
import searchIcon from "@tabler/icons/outline/search.svg?raw"
import checkIcon from "@tabler/icons/outline/check.svg?raw"
import settingsIcon from "@tabler/icons/outline/settings.svg?raw"
import brainIcon from "@tabler/icons/outline/brain.svg?raw"
import {AI_EFFORT_LABELS, aiModelInfo, aiProviderModels, type AIModelInfo} from "../ai-models"
import type {AIEffort, AIProviderConfig} from "../ai-provider"
import {SiteLanguageController, t} from "../site-language"
import {providerLogo} from "./ai-provider-logos"

const icon = (svg: string) => unsafeSVG(svg)

type Entry = {provider: AIProviderConfig, model: AIModelInfo}

/**
 * Picks a provider, a model and its reasoning effort. Providers sit in a rail on the left; the
 * main list shows the selected provider's current models (OpenRouter's grouped by lab), with older
 * ones behind "Show more". Search looks through every provider's models. The reasoning control at
 * the bottom offers only the efforts the selected model accepts.
 */
export class AIModelPicker extends LitElement {
  static properties = {
    providers: {attribute: false},
    providerId: {type: String},
    model: {type: String},
    effort: {type: String},
    disabled: {type: Boolean, reflect: true},
    browsedProviderId: {state: true},
    query: {state: true},
    showMore: {state: true},
    open: {state: true},
  }

  providers: AIProviderConfig[] = []
  providerId = ""
  model = ""
  effort: AIEffort | "" = ""
  disabled = false
  private browsedProviderId = ""
  private query = ""
  private showMore = false
  private open = false
  // Re-renders when the interface language changes.
  protected readonly locale = new SiteLanguageController(this)

  static styles = css`
    :host {display: inline-flex; min-width: 0; font: inherit}
    button {font: inherit; color: inherit}
    svg {display: block; width: 100%; height: 100%}
    .provider-icon {display: inline-grid; place-items: center; width: 1rem; height: 1rem; flex: 0 0 auto}
    .provider-icon svg {width: 100%; height: 100%}

    .trigger {
      display: inline-flex; align-items: center; gap: .35rem; min-width: 0; max-width: 100%;
      height: 1.75rem; padding: 0 .4rem 0 .45rem; border: 0; border-radius: .45rem;
      color: #4a5768; background: transparent; cursor: pointer; font-size: .75rem;
    }
    .trigger:hover:not(:disabled), .trigger[aria-expanded="true"] {background: #eef2f6; color: #2f3742}
    .trigger:focus-visible {outline: 2px solid #3977c7; outline-offset: 1px}
    .trigger:disabled {cursor: default; opacity: .6}
    .trigger-label {overflow: hidden; text-overflow: ellipsis; white-space: nowrap}
    .trigger-effort {color: #7d8998; white-space: nowrap}
    .trigger .chevron {width: .8rem; height: .8rem; flex: 0 0 auto; color: #7d8998}

    .panel {
      position: fixed; inset: auto; margin: 0; padding: 0;
      box-sizing: border-box; display: none; grid-template-columns: calc(2.75rem + 1px) minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto;
      width: min(26rem, calc(100vw - 1rem)); height: min(30rem, calc(100dvh - 6rem));
      border: 1px solid #d5dde7; border-radius: .75rem; overflow: hidden;
      color: #2f3742; background: #fff; box-shadow: 0 .75rem 2rem rgb(15 23 42 / 18%), 0 .1rem .3rem rgb(15 23 42 / 8%);
      font: .8rem/1.35 system-ui, sans-serif;
    }
    .panel:popover-open {display: grid}

    .rail {
      grid-row: 1 / 3; display: flex; flex-direction: column; align-items: center; gap: .375rem;
      padding: .375rem 0; border-right: 1px solid #edf0f4; background: #f7f9fb; overflow-y: auto;
    }
    .rail-button {
      display: grid; place-items: center; width: 2rem; height: 2rem; flex: 0 0 auto; padding: 0; border: 0;
      border-radius: .5rem; color: #526b86; background: transparent; cursor: pointer;
    }
    .rail-button .provider-icon {width: 1.15rem; height: 1.15rem}
    .rail-button:hover {background: #e8edf3; color: #2f3742}
    .rail-button[aria-pressed="true"] {background: #fff; color: #1e4f87; box-shadow: 0 0 0 1px #c8d2df}
    .rail-button:focus-visible {outline: 2px solid #3977c7; outline-offset: -2px}
    .rail-spacer {flex: 1}
    .rail-button.settings svg {width: 1.1rem; height: 1.1rem}

    .main {display: flex; flex-direction: column; min-height: 0}
    .search {display: flex; align-items: center; gap: .4rem; box-sizing: border-box; height: 2rem; margin: .375rem .375rem .25rem; padding: 0 .55rem;
      border: 1px solid #dbe2ea; border-radius: .5rem; background: #fff}
    .search:focus-within {border-color: #b4c0ce}
    .search svg {width: .9rem; height: .9rem; color: #7d8998}
    .search input {flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: 0; font: inherit; color: inherit; background: transparent}
    .list {flex: 1; min-height: 0; overflow-y: auto; padding: 0 .375rem .375rem}
    .section {margin: .6rem .45rem .2rem; font-size: .68rem; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; color: #7d8998}
    .option {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: .5rem; width: 100%;
      padding: .4rem .5rem; border: 0; border-radius: .45rem; text-align: left; background: transparent; cursor: pointer;
    }
    .option:hover, .option:focus-visible {background: #eef3f9; outline: 0}
    .option[aria-selected="true"] {background: #e6effa}
    .option-name {display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500}
    .option-detail {display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .7rem; color: #7d8998}
    .check {width: 1rem; height: 1rem; color: #1e4f87}
    .more {display: block; width: 100%; padding: .4rem .5rem; border: 0; border-radius: .45rem; text-align: left; color: #1e4f87; background: transparent; cursor: pointer}
    .more:hover, .more:focus-visible {background: #eef3f9; outline: 0}
    .empty {padding: 1.25rem .75rem; color: #64748b; text-align: center}
    .empty button {margin-top: .6rem; padding: .35rem .7rem; border: 1px solid #c8d2df; border-radius: .45rem; background: #fff; cursor: pointer}

    .effort {grid-column: 2; display: flex; align-items: center; gap: .5rem; padding: .5rem .6rem; border-top: 1px solid #edf0f4; background: #fbfcfd}
    .effort-label {display: inline-flex; align-items: center; gap: .3rem; color: #526b86; font-size: .72rem; white-space: nowrap}
    .effort-label svg {width: 1rem; height: 1rem}
    .effort-options {display: flex; flex: 1; min-width: 0; padding: 2px; border-radius: .45rem; background: #eef1f5; overflow-x: auto; scrollbar-width: none}
    .effort-options button {flex: 1 0 auto; padding: .2rem .45rem; border: 0; border-radius: .35rem; background: transparent; cursor: pointer; font-size: .72rem; color: #4a5768; white-space: nowrap}
    .effort-options button[aria-checked="true"] {background: #fff; color: #1e4f87; font-weight: 600; box-shadow: 0 1px 2px rgb(15 23 42 / 12%)}
    .effort-options button:focus-visible {outline: 2px solid #3977c7; outline-offset: -2px}
    .effort-none {color: #9aa6b4; font-size: .72rem}
  `

  private get selectedProvider() {
    return this.providers.find(provider => provider.id === this.providerId)
  }

  private get browsedProvider() {
    return this.providers.find(provider => provider.id === this.browsedProviderId) ?? this.selectedProvider ?? this.providers[0]
  }

  private get selectedInfo() {
    const provider = this.selectedProvider
    return provider && this.model ? aiModelInfo(provider.preset, this.model) : undefined
  }

  protected willUpdate(changed: PropertyValues<this>) {
    if(changed.has("providerId") && !this.open) this.browsedProviderId = this.providerId
  }

  /** Opens the picker above its trigger, in the top layer, so that no scrolling container clips it. */
  async show() {
    if(this.disabled) return
    this.browsedProviderId = this.providerId || this.providers[0]?.id || ""
    this.query = ""
    this.showMore = !aiProviderModels(this.browsedProvider ?? {preset: "custom", models: []}).featured.some(model => model.id === this.model)
      && Boolean(this.model)
    this.open = true
    await this.updateComplete
    const panel = this.renderRoot.querySelector<HTMLElement>(".panel")
    const trigger = this.renderRoot.querySelector<HTMLElement>(".trigger")
    if(!panel || !trigger) return
    try { panel.showPopover() }
    catch { return }
    this.position(panel, trigger)
    const selected = panel.querySelector<HTMLElement>('.option[aria-selected="true"]')
    selected?.scrollIntoView({block: "nearest"})
    panel.querySelector<HTMLInputElement>(".search input")?.focus()
  }

  hide() {
    const panel = this.renderRoot.querySelector<HTMLElement>(".panel")
    try { if(panel?.matches(":popover-open")) panel.hidePopover() }
    catch { /* Already closed. */ }
  }

  /** Opens beside the element marked data-ai-picker-anchor around the picker (the chat's message box),
   * so the panel never covers it; else beside the picker's own button. */
  private position(panel: HTMLElement, trigger: HTMLElement) {
    const box = this.closest<HTMLElement>("[data-ai-picker-anchor]")
    const anchor = (box ?? trigger).getBoundingClientRect()
    // Beside the message box, the panel takes its width, so their edges line up.
    panel.style.width = box ? `${Math.min(Math.max(anchor.width, 288), innerWidth - 16)}px` : ""
    const width = panel.offsetWidth
    const height = panel.offsetHeight
    const left = Math.max(8, Math.min(anchor.left, innerWidth - width - 8))
    const above = anchor.top - height - 6
    panel.style.left = `${left}px`
    panel.style.top = `${above >= 8 ? above : Math.min(anchor.bottom + 6, innerHeight - height - 8)}px`
  }

  private handleToggle = (event: Event) => {
    this.open = (event as ToggleEvent).newState === "open"
    if(!this.open) this.renderRoot.querySelector<HTMLElement>(".trigger")?.focus({preventScroll: true})
  }

  private choose(entry: Entry) {
    this.dispatchEvent(new CustomEvent("ai-model-change", {detail: {providerId: entry.provider.id, model: entry.model.id}, bubbles: true, composed: true}))
    this.hide()
  }

  private chooseEffort(effort: AIEffort) {
    this.dispatchEvent(new CustomEvent("ai-effort-change", {detail: {effort}, bubbles: true, composed: true}))
  }

  private requestSettings = () => {
    this.hide()
    this.dispatchEvent(new Event("ai-settings-request", {bubbles: true, composed: true}))
  }

  private matchesQuery(entry: Entry, query: string) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const haystack = `${entry.model.name} ${entry.model.id} ${entry.model.lab ?? ""} ${entry.provider.name}`.toLowerCase()
    return words.every(word => haystack.includes(word))
  }

  private handleListKeydown = (event: KeyboardEvent) => {
    if(event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const options = [...this.renderRoot.querySelectorAll<HTMLElement>(".option")]
    if(!options.length) return
    event.preventDefault()
    const index = options.indexOf(this.shadowRoot?.activeElement as HTMLElement)
    const next = event.key === "ArrowDown" ? Math.min(options.length - 1, index + 1) : index <= 0 ? -1 : index - 1
    if(next < 0) this.renderRoot.querySelector<HTMLInputElement>(".search input")?.focus()
    else options[next].focus()
  }

  private handleSearchKeydown = (event: KeyboardEvent) => {
    if(event.key === "Enter") {
      event.preventDefault()
      this.renderRoot.querySelector<HTMLElement>(".option")?.click()
    }
  }

  private renderOption(entry: Entry, detail = entry.model.description) {
    const selected = entry.provider.id === this.providerId && entry.model.id === this.model
    return html`<button class="option" role="option" aria-selected=${selected} type="button" @click=${() => this.choose(entry)}
      title=${entry.model.id}>
      <span><span class="option-name">${entry.model.name}</span>${detail ? html`<span class="option-detail">${detail}</span>` : nothing}</span>
      ${selected ? html`<span class="check">${icon(checkIcon)}</span>` : nothing}
    </button>`
  }

  /** Models grouped by lab where the provider hosts several labs' models, in their order. */
  private renderGrouped(entries: Entry[], labelLabs: boolean) {
    if(!labelLabs || !entries.some(entry => entry.model.lab)) return entries.map(entry => this.renderOption(entry))
    const groups = new Map<string, Entry[]>()
    for(const entry of entries) {
      const lab = entry.model.lab ?? t("Other")
      groups.set(lab, [...groups.get(lab) ?? [], entry])
    }
    return [...groups].map(([lab, members]) => html`<div class="section" role="presentation">${lab}</div>${members.map(entry => this.renderOption(entry))}`)
  }

  private renderList() {
    if(!this.providers.length) return html`<div class="empty">${t("Add an AI provider and its API key to start chatting.")}
      <br><button type="button" @click=${this.requestSettings}>${t("Open AI settings")}</button></div>`
    const query = this.query.trim()
    if(query) {
      const results = this.providers.flatMap(provider => {
        const {featured, more} = aiProviderModels(provider)
        return [...featured, ...more].map(model => ({provider, model})).filter(entry => this.matchesQuery(entry, query))
      })
      if(!results.length) return html`<div class="empty">${t("No models match your search.")}</div>`
      const byProvider = new Map<AIProviderConfig, Entry[]>()
      for(const entry of results) byProvider.set(entry.provider, [...byProvider.get(entry.provider) ?? [], entry])
      return [...byProvider].map(([provider, entries]) => html`<div class="section">${provider.name}</div>
        ${entries.slice(0, 50).map(entry => this.renderOption(entry, entry.model.lab ?? entry.model.description))}`)
    }
    const provider = this.browsedProvider!
    const {featured, more} = aiProviderModels(provider)
    const entries = (models: readonly AIModelInfo[]) => models.map(model => ({provider, model}))
    if(!featured.length) return html`<div class="empty">${provider.managed
      ? t("This provider has no models available.")
      : t("No models yet. Load the provider's models in AI settings.")}
      ${provider.managed ? nothing : html`<br><button type="button" @click=${this.requestSettings}>${t("Open AI settings")}</button>`}</div>`
    return html`
      ${this.renderGrouped(entries(featured), provider.preset === "openrouter")}
      ${more.length && !this.showMore ? html`<button class="more" type="button" @click=${() => { this.showMore = true }}>
        ${t("Show more")} (${more.length})</button>` : nothing}
      ${this.showMore && more.length ? html`<div class="section">${t("More models")}</div>
        ${this.renderGrouped(entries(more), provider.preset === "openrouter")}` : nothing}`
  }

  private renderEffort() {
    const info = this.selectedInfo
    const efforts = info?.efforts ?? []
    return html`<div class="effort">
      <span class="effort-label" title=${t("Reasoning")}>${icon(brainIcon)}</span>
      ${efforts.length ? html`<div class="effort-options" role="radiogroup" aria-label=${t("Reasoning effort")}>
        ${efforts.map(effort => html`<button type="button" role="radio" aria-checked=${effort === this.effort}
          @click=${() => this.chooseEffort(effort)}>${t(AI_EFFORT_LABELS[effort])}</button>`)}
      </div>` : html`<span class="effort-none">${info?.reasoning ? t("Chosen by the model") : t("Not adjustable for this model")}</span>`}
    </div>`
  }

  render() {
    const provider = this.selectedProvider
    const info = this.selectedInfo
    const effortLabel = this.effort && info?.efforts?.length ? t(AI_EFFORT_LABELS[this.effort]) : ""
    const browsed = this.browsedProvider
    return html`
      <button class="trigger" type="button" ?disabled=${this.disabled} aria-haspopup="listbox" aria-expanded=${this.open}
        title=${provider ? `${provider.name}: ${this.model}` : t("Choose a model")}
        @click=${() => this.open ? this.hide() : void this.show()}>
        ${provider ? providerLogo(provider.preset) : nothing}
        <span class="trigger-label">${info?.name ?? t("Choose a model")}</span>
        ${effortLabel ? html`<span class="trigger-effort">${effortLabel}</span>` : nothing}
        <span class="chevron">${icon(chevronDown)}</span>
      </button>
      <div class="panel" popover="auto" @toggle=${this.handleToggle}>
        <nav class="rail" aria-label=${t("AI providers")}>
          ${this.providers.map(item => html`<button class="rail-button" type="button" title=${item.name} aria-label=${item.name}
            aria-pressed=${item.id === browsed?.id && !this.query} @click=${() => {
              this.browsedProviderId = item.id
              this.query = ""
              this.showMore = false
            }}>${providerLogo(item.preset)}</button>`)}
          <span class="rail-spacer"></span>
          <button class="rail-button settings" type="button" title=${t("AI settings")} aria-label=${t("AI settings")}
            @click=${this.requestSettings}>${icon(settingsIcon)}</button>
        </nav>
        <div class="main">
          <label class="search">${icon(searchIcon)}<input type="search" placeholder=${t("Search models")} aria-label=${t("Search models")}
            .value=${this.query} @input=${(event: Event) => { this.query = (event.target as HTMLInputElement).value }}
            @keydown=${this.handleSearchKeydown}></label>
          <div class="list" role="listbox" aria-label=${t("Models")} @keydown=${this.handleListKeydown}>${this.renderList()}</div>
        </div>
        ${this.renderEffort()}
      </div>
    `
  }
}

if(!customElements.get("ai-model-picker")) customElements.define("ai-model-picker", AIModelPicker)

declare global {
  interface HTMLElementTagNameMap {
    "ai-model-picker": AIModelPicker
  }
}
