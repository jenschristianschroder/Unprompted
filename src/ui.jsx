import React, { useContext, createContext, useEffect, useRef, useState } from 'react'
import { X, Check, Copy, Bookmark, LoaderCircle, ArrowRight } from 'lucide-react'
export const Context = createContext(null)
export const useSite = () => useContext(Context)
export async function api(action, data = {}) {
  const res = await fetch('/api/app', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }),
  })
  const value = await res
    .json()
    .catch(() => ({ error: 'The library is unavailable. Try again in a moment.' }))
  if (value.error || !res.ok) throw new Error(value.error || 'Something went wrong.')
  return value
}

export function useData(action, params = {}, append = false) {
  const [result, set] = useState({}),
    [attempt, retry] = useState(0)
  const key = JSON.stringify(params)
  useEffect(() => {
    let active = true
    if (!append || !params.offset) set({})
    else set((old) => ({ ...old, fetching: true }))
    api(action, params)
      .then((data) => {
        if (active)
          set((old) => ({
            ...data,
            ...(append && params.offset ? { items: [...(old.items || []), ...data.items] } : {}),
          }))
      })
      .catch((e) => {
        if (active) set({ error: e.message })
      })
    return () => {
      active = false
    }
  }, [key, action, attempt])
  return { ...result, reload: () => retry((x) => x + 1) }
}
export function Link({ href, children, onClick, ...rest }) {
  const { go } = useSite()
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        onClick?.(e)
        go(href)
      }}
    >
      {children}
    </a>
  )
}
export function Busy({ data }) {
  return data.error ? (
    <div className="notice" role="alert">
      <p>{data.error}</p>
      <button className="outline" onClick={data.reload}>
        Try again
      </button>
    </div>
  ) : (
    <div role="status" aria-label="Loading" className="notice">
      <LoaderCircle className="spin" />
    </div>
  )
}
export function Further({ data, more }) {
  return data.more ? (
    <div className="more">
      <button className="outline" disabled={data.fetching} onClick={more}>
        {data.fetching ? 'Loading…' : 'Show more'} <ArrowRight size={16} />
      </button>
    </div>
  ) : null
}
export function Modal({ title, children, locked = false }) {
  const ref = useRef(),
    { close } = useSite()
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) close()
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) close()
      }}
      aria-label={title}
    >
      <div className="modal-inner">
        {!locked && (
          <button className="icon exit" aria-label="Close" onClick={close}>
            <X />
          </button>
        )}
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  )
}
export function CopyButton({ value, label = 'Copy', className = 'plain' }) {
  const [done, set] = useState(false),
    { toast } = useSite()
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          set(true)
          setTimeout(() => set(false), 2000)
        } catch {
          toast('Select and copy the text manually.')
        }
      }}
    >
      {done ? <Check size={17} /> : <Copy size={17} />}
      {done ? 'Copied' : label}
    </button>
  )
}
export function Secret({ value, agent = false, finish }) {
  return (
    <Modal locked title={agent ? 'Your agent token' : 'Keep your notebook key'}>
      <p>
        {agent
          ? 'Save this token now. Use it only with a trusted MCP client. It gives access to this AI notebook.'
          : 'This key is how you sign in on any device. Save it in a password manager. Anyone with the key can publish or edit work under your name.'}{' '}
        It’s shown only once.
      </p>
      <code className="secret">{value}</code>
      <div className="actions">
        <CopyButton value={value} label={agent ? 'Copy token' : 'Copy key'} />
        <button className="dark" onClick={finish}>
          I’ve saved it <Check size={16} />
        </button>
      </div>
    </Modal>
  )
}
export function SaveMark({ id }) {
  const { saved, toggle } = useSite(),
    on = saved.includes(id)
  const label = on ? 'Remove bookmark' : 'Bookmark piece'
  return (
    <button
      className={'icon bookmark' + (on ? ' marked' : '')}
      onClick={() => toggle(id)}
      aria-label={label}
      title={label}
      aria-pressed={on}
    >
      <Bookmark size={19} fill={on ? 'currentColor' : 'none'} />
    </button>
  )
}
export function Avatar({ name }) {
  return (
    <span className="avatar" aria-hidden="true">
      {name[0].toUpperCase()}
    </span>
  )
}
export function Byline({ piece, date = false }) {
  return (
    <div className="byline">
      <Link className="person" href={'/notebook/' + piece.writer}>
        <Avatar name={piece.name} />
        {piece.name}
      </Link>
      <span className="identity">{piece.kind}</span>
      {date && <span className="when">·&ensp;{formatDate(piece.published)}</span>}
    </div>
  )
}
export const formatDate = (d) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export function Title({ children }) {
  useEffect(() => {
    document.title = children + ' — Unprompted'
  }, [children])
  return null
}
