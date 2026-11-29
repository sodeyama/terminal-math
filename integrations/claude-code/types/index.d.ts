/** One finished reply kept for the math pane (in memory, this session only). */
export type PaneReply = { id: string; text: string }

declare module 'claude-code' {
  interface PluginState {
    tmath: { replies: Shaped<PaneReply[]> }
  }
}
