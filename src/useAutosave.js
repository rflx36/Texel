import { useEffect, useRef, useState } from 'react'
import { encodeSession, writeSession } from './session.js'

export function useAutosave(project, hist, gesture, ui, version, finish) {
  const latest = useRef(),
    saved = useRef(),
    pending = useRef(),
    last = useRef(),
    [status, setStatus] = useState(
      project.restored ? 'Restored' : 'Local session',
    )
  latest.current = { ui, version, finish }
  useEffect(() => {
    let alive = true
    function flush(leave = false) {
      if (gesture.current) {
        if (!leave) return false
        latest.current.finish()
      }
      try {
        const { ui, version } = latest.current
        const stamp = JSON.stringify([version, ui, project.nav], (k, v) =>
          k === 'mask' || k === 'hard' ? undefined : v,
        )
        const same = (value) =>
          value?.stamp === stamp && value.selection === ui.selection
        if (same(saved.current) && !pending.current) return true
        if (same(pending.current)) return false
        const item = { stamp, selection: ui.selection }
        const bytes = encodeSession(project, hist.current, ui)
        const result = writeSession(bytes)
        pending.current = item
        const ok = () => {
          if (pending.current !== item) return
          pending.current = null
          saved.current = item
          if (alive) setStatus('Autosaved')
        }
        if (result === true) {
          ok()
          return true
        }
        if (alive) setStatus('Saving…')
        result.then(ok, () => {
          if (pending.current === item) {
            pending.current = null
            if (alive) setStatus('Autosave failed · Export a copy')
          }
        })
      } catch {
        if (alive) setStatus('Autosave failed · Export a copy')
      }
      return false
    }
    function leave(e) {
      if (!flush(true) && e.type === 'beforeunload') {
        e.preventDefault()
        e.returnValue = true
      }
    }
    function hidden() {
      if (document.visibilityState === 'hidden') flush(true)
    }
    const timer = setInterval(() => flush(), 30000)
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', leave)
    window.addEventListener('beforeunload', leave)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('beforeunload', leave)
    }
  }, [project])
  useEffect(() => {
    if (last.current !== undefined && last.current !== version)
      setStatus('Autosave pending')
    last.current = version
  }, [version])
  return status
}
