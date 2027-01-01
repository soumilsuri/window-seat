export type Item = { id: string; kind: string; title: string }
export type Panel = {
  summary: string
  needsYou: Item[]
  notFinished: Item[]
  nobodyChecked: string[]
  hidden: number
  note: string
}

declare module 'claude-code' {
  interface PluginState {
    'window-seat': { panel: Shaped<Panel | null> }
  }
}
