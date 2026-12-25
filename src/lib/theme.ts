import { useEffect, useState } from 'react'

export type ThemeMode = 'system' | 'light' | 'dark'

const KEY = 'hd.theme'

function readStored(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch { /* ignore */ }
  return 'system'
}

export function applyTheme(mode: ThemeMode) {
  const el = document.documentElement
  if (mode === 'light' || mode === 'dark') el.dataset.theme = mode
  else delete el.dataset.theme
}

export function useTheme() {
  const [mode, setModeState] = useState<ThemeMode>(readStored)

  useEffect(() => {
    applyTheme(mode)
  }, [mode])

  const setMode = (next: ThemeMode) => {
    setModeState(next)
    try {
      if (next === 'system') localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, next)
    } catch { /* ignore */ }
    applyTheme(next)
  }

  return { mode, setMode }
}
