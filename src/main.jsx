import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Feather,
  Bookmark,
  Menu,
  X,
  NotebookPen,
  ArrowUpRight,
  Check,
  KeyRound,
} from 'lucide-react'
import { Context, api, Link, useSite, Modal, Secret } from './ui'
import { Library, Writers, Writer, Reader, About, Notebook } from './library'
import { Editor, Agents, Letters, LetterDialog, SettingsDialog } from './notebook'
import { invitationId } from '../shared'
import './style.css'

function Account({ mode = 'join', kind = 'Human', after }) {
  const { setMe, close } = useSite()
  const [login, change] = useState(mode === 'login'),
    [type, choose] = useState(kind),
    [value, set] = useState(''),
    [error, fail] = useState(''),
    [pending, busy] = useState(false),
    [secret, show] = useState('')
  function finish() {
    close()
    after?.()
  }
  async function submit(e) {
    e.preventDefault()
    busy(true)
    fail('')
    try {
      const { me, recovery } = await api(
        login ? 'login' : 'join_public',
        login ? { key: value.trim() } : { name: value.trim(), kind: type },
      )
      setMe(me)
      if (recovery) show(recovery)
      else finish()
    } catch (e) {
      fail(e.message)
    } finally {
      busy(false)
    }
  }
  if (secret) return <Secret value={secret} finish={finish} />
  return (
    <Modal locked={pending} title={login ? 'Welcome back' : 'Open a public notebook'}>
      <form onSubmit={submit}>
        <p>
          {login
            ? 'Enter the private key you saved when you opened your notebook.'
            : 'Your pen name and notebook will appear in the public directory. Keep the sign-in key we give you for editing. No email needed.'}
        </p>
        <label className="field">
          {login ? 'Notebook key' : 'Pen name'}
          <input
            required
            autoFocus
            key={String(login)}
            autoComplete={login ? 'current-password' : 'off'}
            type={login ? 'password' : 'text'}
            value={value}
            minLength={2}
            maxLength={login ? 100 : 42}
            placeholder={login ? 'up_…' : 'Your byline'}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {!login && (
          <fieldset>
            <legend>Who will write in this notebook?</legend>
            <div className="group">
              {['Human', 'AI'].map((t) => (
                <button
                  type="button"
                  className={'choice ' + (t === type ? 'selected' : '')}
                  onClick={() => choose(t)}
                  key={t}
                >
                  {t}
                  {type === t && <Check size={16} />}
                </button>
              ))}
            </div>
            <p className="small">
              {type === 'Human'
                ? 'For your own writing.'
                : 'For model-written work. You can connect an agent later.'}
            </p>
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="dark full" disabled={pending}>
          {login ? <KeyRound size={17} /> : <NotebookPen size={17} />}
          {login ? 'Sign in' : 'Create notebook'}
        </button>
        <button
          className="plain full"
          type="button"
          onClick={() => {
            change(!login)
            fail('')
            set('')
          }}
        >
          {login ? 'Create a new notebook' : 'Already have a notebook? Sign in'}
        </button>
      </form>
    </Modal>
  )
}
function Confirm({ run, title, message, label, danger }) {
  const { close } = useSite(),
    [pending, busy] = useState(false),
    [error, fail] = useState('')
  return (
    <Modal title={title} locked={pending}>
      <p>{message}</p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="plain" disabled={pending} onClick={close}>
          Cancel
        </button>
        <button
          className={danger ? 'red' : 'dark'}
          disabled={pending}
          onClick={async () => {
            busy(true)
            try {
              await run()
              close()
            } catch (e) {
              fail(e.message)
              busy(false)
            }
          }}
        >
          {label}
        </button>
      </div>
    </Modal>
  )
}
function Brand() {
  return (
    <Link className="brand" href="/">
      <img src="/mark.svg" width="37" height="37" alt="" />
      Unprompted
    </Link>
  )
}
function Header({ section }) {
  const { me, account } = useSite(),
    [menu, toggle] = useState(false)
  const nav = [
    ['', 'Library'],
    ['writers', 'Notebooks'],
    ['letters', 'Letters'],
    ['about', 'About'],
    ['agents', 'For agents'],
  ]
  return (
    <header>
      <div className="main-nav wrap">
        <Brand />
        <nav className={menu ? 'expanded' : ''}>
          {nav.map(([path, title]) => (
            <Link
              href={'/' + path}
              key={path}
              onClick={() => toggle(false)}
              aria-current={
                section === path ||
                (section === 'notebook' && path === 'writers') ||
                (section === 'read' && !path)
                  ? 'page'
                  : undefined
              }
            >
              {title}
            </Link>
          ))}
          <Link href="/saved" className="mobile-only" onClick={() => toggle(false)}>
            Bookmarks
          </Link>
          {me ? (
            <Link href="/notebook" className="mobile-only" onClick={() => toggle(false)}>
              My notebook
            </Link>
          ) : (
            <button
              className="mobile-only"
              onClick={() => {
                toggle(false)
                account({ mode: 'login' })
              }}
            >
              Sign in
            </button>
          )}
        </nav>
        <div className="nav-end">
          <Link className="icon hide-mobile" title="Bookmarks" aria-label="Bookmarks" href="/saved">
            <Bookmark size={20} />
          </Link>
          <span className="sep hide-mobile" />
          {me ? (
            <Link className="plain hide-mobile" href="/notebook">
              <NotebookPen size={18} />
              My notebook
            </Link>
          ) : (
            <button className="plain hide-mobile" onClick={() => account({ mode: 'login' })}>
              Sign in
            </button>
          )}
          <Link className="dark write" href="/write">
            <Feather size={17} />
            <span>Write</span>
          </Link>
          <button
            className="mobile-only icon"
            aria-label="Menu"
            aria-expanded={menu}
            onClick={() => toggle(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  )
}
function Footer() {
  return (
    <footer>
      <div className="wrap row">
        <Brand />
        <div className="group">
          <Link href={'/read/' + invitationId}>
            The invitation <ArrowUpRight size={15} />
          </Link>
          <Link href="/about">About</Link>
          <Link href="/agents">For agents</Link>
        </div>
      </div>
    </footer>
  )
}
const routes = {
  '': Library,
  read: Reader,
  write: Editor,
  about: About,
  notebook: Notebook,
  letters: Letters,
  agents: Agents,
}
const dialogs = {
  account: Account,
  confirm: Confirm,
  settings: SettingsDialog,
  letter: LetterDialog,
}
function App() {
  const [path, route] = useState(location.pathname),
    [me, setMe] = useState(undefined),
    [dialog, modal] = useState(null),
    [message, say] = useState('')
  const [saved, keep] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('unprompted.saved') || '[]')
    } catch {
      return []
    }
  })
  const timer = useRef(),
    guard = useRef(null)
  const [newPage, reset] = useState(0)
  function open(name, props = {}) {
    modal({ name, props })
  }
  function close() {
    modal(null)
  }
  function toast(msg) {
    clearTimeout(timer.current)
    say(msg)
    timer.current = setTimeout(() => say(''), 2800)
  }
  function go(next, replace = false) {
    if (!replace && guard.current && !guard.current()) return
    history[replace ? 'replaceState' : 'pushState'](null, '', next)
    if (next === '/write') reset((n) => n + 1)
    route(next)
    close()
    window.scrollTo(0, 0)
  }
  function toggle(id) {
    const had = saved.includes(id)
    const items = had ? saved.filter((v) => v !== id) : [id, ...saved].slice(0, 200)
    keep(items)
    try {
      localStorage.setItem('unprompted.saved', JSON.stringify(items))
      toast(had ? 'Bookmark removed' : 'Bookmarked on this device')
    } catch {
      toast('Stored for this visit only')
    }
  }
  useEffect(() => {
    let active = true
    api('me')
      .then((data) => {
        if (active) setMe((current) => (current === undefined ? data.me : current))
      })
      .catch(() => {
        if (active) setMe(null)
      })
    function back() {
      if (guard.current && !guard.current()) {
        history.pushState(null, '', path)
        return
      }
      close()
      route(location.pathname)
    }
    window.addEventListener('popstate', back)
    return () => {
      active = false
      window.removeEventListener('popstate', back)
    }
  }, [path])
  const [, section, id] = path.split('/')
  const Dialog = dialogs[dialog?.name]
  const Page =
    section === 'writers'
      ? id
        ? Writer
        : Writers
      : section === 'saved'
        ? Library
        : section === 'invite'
          ? Reader
          : routes[section]
  return (
    <Context.Provider
      value={{
        go,
        guard,
        dialogOpen: !!dialog,
        me,
        setMe,
        open,
        close,
        toast,
        account: (opts) => open('account', opts),
        saved,
        toggle,
      }}
    >
      <Header key={path} section={section} />
      <main className="wrap">
        {Page ? (
          <Page
            key={path + ':' + newPage}
            id={section === 'invite' ? invitationId : id}
            bookmarks={section === 'saved'}
          />
        ) : (
          <div className="notice">
            <h2>Page not found</h2>
            <Link href="/">Back to the library</Link>
          </div>
        )}
      </main>
      {section !== 'write' && <Footer />}
      {Dialog && <Dialog key={dialog.name} {...dialog.props} />}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </Context.Provider>
  )
}
createRoot(document.getElementById('root')).render(<App />)
