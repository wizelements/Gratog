import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  Check,
  Copy,
  Leaf,
  Maximize,
  Monitor,
  Pause,
  Play,
  Search,
  Smartphone,
  X,
  ZoomIn,
} from 'lucide-react';
import { catalog, money, type Drink } from '../shared/catalog';
import { useMenuRoom, type View } from './useMenuRoom';

const BottleScene = lazy(() => import('./BottleScene'));
class SceneBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? (
      <p className="scene-message">
        The 3D view couldn’t load on this device. The photograph remains available.
      </p>
    ) : (
      this.props.children
    );
  }
}
function Brand() {
  return (
    <a className="brand" href="/" aria-label="Taste of Gratitude home">
      <span className="brand-seal">
        <Leaf size={21} />
      </span>
      <span>
        TASTE OF
        <br />
        <strong>GRATITUDE</strong>
      </span>
    </a>
  );
}
function Visual({ drink, interactive = true }: { drink: Drink; interactive?: boolean }) {
  const [three, setThree] = useState(false);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [modelUnavailable, setModelUnavailable] = useState(false);
  useEffect(() => {
    setThree(false);
    setFailed(false);
    setZoom(false);
    setModelUnavailable(false);
  }, [drink.slug]);
  return (
    <div
      className={'visual' + (three ? ' visual-3d' : '')}
      style={{ '--flavor': drink.color, '--pale': drink.pale } as CSSProperties}
    >
      <span className="visual-label">HANDCRAFTED IN ATLANTA</span>
      {three && drink.model ? (
        <SceneBoundary
          key={drink.slug}
          onError={() => {
            setThree(false);
            setModelUnavailable(true);
          }}
        >
          <Suspense fallback={<p className="scene-message">Preparing your 3D view…</p>}>
            <BottleScene url={drink.model} />
          </Suspense>
        </SceneBoundary>
      ) : drink.photo && !failed ? (
        <img
          className={'merchant-photo' + (zoom ? ' zoomed' : '')}
          src={drink.photo}
          alt={drink.name + ' in its merchant photograph'}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="flavor-art" role="img" aria-label={drink.name + ' flavor illustration'}>
          <div className="flavor-orbit" />
          <div className="flavor-disc">
            <Leaf size={42} />
            <span>{drink.note.split(' · ')[0]}</span>
          </div>
          <span className="art-caption">{drink.family.toUpperCase()} COLLECTION</span>
        </div>
      )}
      {interactive && (
        <div className="visual-actions">
          {drink.model && (
            <button
              className="white-button"
              disabled={modelUnavailable}
              aria-pressed={three}
              onClick={() => setThree(!three)}
            >
              {modelUnavailable
                ? 'Product photo · 3D unavailable'
                : three
                  ? 'Product photo'
                  : 'Explore in 3D'}
            </button>
          )}
          {drink.photo && !three && (
            <button
              className="round-button"
              aria-label={zoom ? 'Reset photograph zoom' : 'Look closer at photograph'}
              aria-pressed={zoom}
              onClick={() => setZoom(!zoom)}
            >
              <ZoomIn size={20} />
            </button>
          )}
        </div>
      )}
      {three && (
        <p className="model-caption">
          Drag to rotate · Packaging study; cap, dimensions and label pending merchant approval.
        </p>
      )}
      {modelUnavailable && (
        <span className="sr-only" role="status">
          The photograph is shown because 3D is unavailable on this device.
        </span>
      )}
    </div>
  );
}
function Ingredients({ drink }: { drink: Drink }) {
  return (
    <div className="ingredients">
      <span className="eyebrow">EVERY INGREDIENT, UP FRONT</span>
      <h2>
        Nothing to hide.
        <br />
        <em>Everything to taste.</em>
      </h2>
      <div className="ingredient-list">
        {drink.ingredients.map((i) => (
          <span key={i}>
            <Leaf size={13} aria-hidden="true" />
            {i}
          </span>
        ))}
      </div>
      <p className="ingredient-note">
        Have an allergy or ingredient question? Ask the Taste of Gratitude team before ordering.
      </p>
    </div>
  );
}

export default function App() {
  const room = useMenuRoom();
  const [localSlug, setLocalSlug] = useState(catalog[0].slug);
  const [filter, setFilter] = useState('All flavors');
  const [query, setQuery] = useState('');
  const [panel, setPanel] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinDevice, setJoinDevice] = useState('HU6L');
  const [joinView, setJoinView] = useState<View>('showcase');
  const [copied, setCopied] = useState('');
  const [auto, setAuto] = useState(false);
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const wake = useRef<WakeLockSentinel | null>(null);
  const slug = room.state?.slug || localSlug;
  const drink = catalog.find((p) => p.slug === slug) || catalog[0];
  const display = Boolean(room.code && room.view !== 'controller');
  const filtered = catalog.filter(
    (p) =>
      (filter === 'All flavors' || p.family === filter) &&
      (!query || [p.name, ...p.ingredients].join(' ').toLowerCase().includes(query.toLowerCase()))
  );
  const displays = room.state?.clients.filter((c) => c.view !== 'controller') || [];
  const received = displays.filter((c) => c.ack === room.state?.revision).length;
  const choose = (p: Drink) => {
    if (room.code) {
      if (room.isController) void room.select(p.slug);
    } else setLocalSlug(p.slug);
  };
  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else if (dialog.current?.open) {
      dialog.current.close();
      openButton.current?.focus();
    }
  }, [panel]);
  useEffect(() => {
    if (!auto || display || room.busy || (room.code && !room.isController)) return;
    const timer = setTimeout(
      () => choose(catalog[(catalog.findIndex((p) => p.slug === slug) + 1) % catalog.length]),
      12000
    );
    return () => clearTimeout(timer);
  }, [auto, slug, display, room.busy, room.code, room.isController]);
  useEffect(
    () => () => {
      void wake.current?.release();
    },
    []
  );
  const fullScreen = async () => {
    try {
      await document.documentElement.requestFullscreen();
      if ('wakeLock' in navigator) wake.current = await navigator.wakeLock.request('screen');
    } catch {
      setNotice('Use your browser’s full-screen option if this device doesn’t support it.');
    }
  };
  const copy = async (v: View, d: string) => {
    const link = room.displayLink(v, d);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(d);
    } catch {
      setNotice('Copy the display address shown below.');
    }
  };

  return (
    <div
      className={'app ' + (display ? 'display-app' : '')}
      style={{ '--flavor': drink.color, '--pale': drink.pale } as CSSProperties}
    >
      <header className="topbar">
        <Brand />
        <span className="topbar-center">SMALL BATCH. FULL OF GRATITUDE.</span>
        <div className="topbar-actions">
          {room.code && (
            <span
              className={'connection ' + (room.status === 'connected' ? 'is-connected' : '')}
              role="status"
            >
              <span />
              {room.status === 'connected'
                ? display
                  ? 'Connected screen'
                  : received + '/' + displays.length + ' screens updated'
                : room.status === 'expired'
                  ? 'Session ended'
                  : 'Reconnecting…'}
            </span>
          )}
          <button
            className="icon-button"
            aria-label="Enter full screen and keep the display awake"
            onClick={() => void fullScreen()}
          >
            <Maximize size={18} />
          </button>
          <button ref={openButton} className="outline-button" onClick={() => setPanel(true)}>
            <Monitor size={17} />
            <span>{room.code ? 'Screen session' : 'Connect screens'}</span>
          </button>
        </div>
      </header>
      {(room.error || notice) && (
        <div className="notice" role="status">
          {room.error || notice}
          {notice && (
            <button aria-label="Dismiss notification" onClick={() => setNotice('')}>
              <X size={16} />
            </button>
          )}
        </div>
      )}
      {display ? (
        <main className={'display-content display-' + room.view}>
          {room.view === 'ingredients' ? (
            <>
              <div className="display-title">
                <span className="eyebrow">THE INGREDIENT STORY</span>
                <h1>{drink.name}</h1>
                <p>{drink.flavor}</p>
                <span className="display-price">
                  {money(drink.priceCents)} <small>· {drink.size}</small>
                </span>
              </div>
              <Ingredients drink={drink} />
            </>
          ) : room.view === 'menu' ? (
            <>
              <div className="display-menu-heading">
                <span className="eyebrow">THE TASTING MENU</span>
                <h1>
                  A little something
                  <br />
                  <em>to feel grateful for.</em>
                </h1>
              </div>
              <div className="board-list">
                {catalog.map((p) => (
                  <div
                    key={p.slug}
                    className={p.slug === slug ? 'board-item chosen' : 'board-item'}
                  >
                    <span className="swatch" style={{ background: p.color }} />
                    <div>
                      <h2>{p.name}</h2>
                      <p>{p.note}</p>
                    </div>
                    <strong>{money(p.priceCents)}</strong>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <Visual drink={drink} interactive={false} />
              <div className="display-title">
                <span className="eyebrow">{drink.family.toUpperCase()} · SMALL BATCH</span>
                <h1>{drink.name}</h1>
                <p>{drink.flavor}</p>
                <span className="display-price">
                  {money(drink.priceCents)} <small>· {drink.size}</small>
                </span>
                <div className="mini-ingredients">{drink.ingredients.slice(0, 4).join(' · ')}</div>
              </div>
            </>
          )}
          <div className="display-footer">
            <span>TASTE OF GRATITUDE · ATLANTA, GEORGIA</span>
            <span>Ask about today’s batch. Availability confirmed before payment.</span>
          </div>
        </main>
      ) : (
        <main>
          <section className="intro">
            <div>
              <span className="eyebrow">WELCOME TO THE TASTING ROOM</span>
              <h1>
                Good ingredients.
                <br />
                <em>Beautiful possibilities.</em>
              </h1>
            </div>
            <p>
              A little curious? Follow your flavor.
              <br />
              Discover the small-batch drinks
              <br className="desktop-break" /> that make gratitude taste so good.
            </p>
          </section>
          <section className="feature" aria-label="Selected drink">
            <Visual drink={drink} />
            <div className="feature-copy">
              <div className="feature-meta">
                <span className="eyebrow">{drink.family.toUpperCase()} COLLECTION</span>
                <span className="bottle-size">{drink.size}</span>
              </div>
              <h2 key={drink.slug}>{drink.name}</h2>
              <p className="flavor-line">{drink.note}</p>
              <p className="description">{drink.description}</p>
              <div className="feature-ingredients">
                <span className="eyebrow">WHAT’S INSIDE</span>
                <p>{drink.ingredients.join(' · ')}</p>
              </div>
              <div className="price-row">
                <div>
                  <strong>{money(drink.priceCents)}</strong>
                  <span>per bottle</span>
                </div>
                <a
                  className="primary-button"
                  href={'https://tasteofgratitude.shop/product/' + drink.slug}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  See ordering options
                </a>
              </div>
              <p className="availability-note">
                We’ll confirm the batch, fulfillment and total before you pay.
              </p>
            </div>
          </section>
          <section className="collection" aria-label="Explore drinks">
            <div className="collection-header">
              <div>
                <span className="eyebrow">FIND YOUR NEXT FAVORITE</span>
                <h2>Meet the menu.</h2>
              </div>
              <button
                className="text-button"
                aria-pressed={auto}
                disabled={Boolean(room.code && !room.isController)}
                onClick={() => setAuto(!auto)}
              >
                {auto ? <Pause size={16} /> : <Play size={16} />}{' '}
                {auto ? 'Pause tasting tour' : 'Play tasting tour'}
              </button>
            </div>
            <div className="collection-tools">
              <div className="filters" aria-label="Filter by flavor">
                {['All flavors', 'Herbal', 'Fruity', 'Botanical', 'Tropical'].map((f) => (
                  <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    {f}
                  </button>
                ))}
              </div>
              <label className="search">
                <Search size={17} />
                <input
                  aria-label="Search drinks or ingredients"
                  placeholder="A flavor or ingredient…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            </div>
            <div className="drink-grid">
              {filtered.map((p) => (
                <button
                  className={'drink-card ' + (p.slug === slug ? 'selected' : '')}
                  key={p.slug}
                  aria-pressed={p.slug === slug}
                  disabled={room.busy || Boolean(room.code && !room.isController)}
                  onClick={() => choose(p)}
                >
                  <div className="card-art" style={{ background: p.pale }}>
                    <span className="card-orb" style={{ background: p.color }}>
                      {p.name
                        .split(' ')
                        .map((x) => x[0])
                        .slice(0, 2)
                        .join('')}
                    </span>
                    <span className="card-family">{p.family}</span>
                    {p.slug === slug && (
                      <span className="selected-check">
                        <Check size={16} />
                      </span>
                    )}
                  </div>
                  <div className="card-info">
                    <span className="card-heading">{p.name}</span>
                    <span className="card-notes">{p.note}</span>
                    <span className="card-price">
                      {money(p.priceCents)} <small>· {p.size}</small>
                    </span>
                  </div>
                </button>
              ))}
            </div>
            {!filtered.length && (
              <p className="empty">
                No matches yet. Try a different ingredient or choose All flavors.
              </p>
            )}
          </section>
          <footer className="footer">
            <Brand />
            <p>Handcrafted in Atlanta. Shared with gratitude.</p>
            <a
              href="https://tasteofgratitude.shop/weekly-menu"
              target="_blank"
              rel="noopener noreferrer"
            >
              Visit the weekly market menu
            </a>
          </footer>
        </main>
      )}
      <dialog
        ref={dialog}
        className="screen-dialog"
        onCancel={() => setPanel(false)}
        onClick={(e) => {
          if (e.target === dialog.current) setPanel(false);
        }}
        aria-labelledby="screen-title"
      >
        <div className="dialog-top">
          <span className="eyebrow">ONE MENU. YOUR SCREENS.</span>
          <button
            className="icon-button"
            aria-label="Close screen setup"
            onClick={() => setPanel(false)}
          >
            <X size={21} />
          </button>
        </div>
        <h2 id="screen-title">
          Bring the menu
          <br />
          <em>into the room.</em>
        </h2>
        <p className="dialog-intro">
          Choose a drink on the A16. Your HU6L and LG V40 follow along in their browsers.
        </p>
        {room.code ? (
          <div className="session-details">
            <span className="eyebrow">YOUR SCREEN CODE</span>
            <strong className="room-code">
              {room.code.slice(0, 5)} {room.code.slice(5)}
            </strong>
            <p className="session-status" role="status">
              {room.status === 'connected'
                ? `${received} of ${displays.length} display screens received this selection.`
                : room.status === 'expired'
                  ? 'This session has ended. Start a new session.'
                  : 'Waiting for the screen connection…'}
            </p>
            {room.isController && (
              <>
                <div className="share-screen">
                  <Monitor size={22} />
                  <div>
                    <strong>HU6L · Showcase</strong>
                    <span>The drink, its flavor and price.</span>
                  </div>
                  <button className="white-button" onClick={() => void copy('showcase', 'HU6L')}>
                    {copied === 'HU6L' ? <Check size={17} /> : <Copy size={17} />} Copy link
                  </button>
                </div>
                <div className="share-screen">
                  <Smartphone size={22} />
                  <div>
                    <strong>LG V40 · Ingredients</strong>
                    <span>A closer look at what’s inside.</span>
                  </div>
                  <button
                    className="white-button"
                    onClick={() => void copy('ingredients', 'LG V40')}
                  >
                    {copied === 'LG V40' ? <Check size={17} /> : <Copy size={17} />} Copy link
                  </button>
                </div>
                <label className="link-field">
                  Display address
                  <input
                    readOnly
                    value={room.displayLink('showcase', 'HU6L')}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              </>
            )}
            <div className="client-list">
              {room.state?.clients.map((c) => (
                <div key={c.id}>
                  <span>
                    {c.device} · {c.view}
                  </span>
                  <span>
                    {c.ack === room.state?.revision ? 'Selection received' : 'Waiting for update'}
                  </span>
                </div>
              ))}
            </div>
            <p className="dialog-note">
              Session ends after four hours. Keep display tabs open. “Received” confirms the browser
              acknowledged the selection.
            </p>
            <button
              className="outline-button"
              onClick={() => {
                room.leave();
                setAuto(false);
              }}
            >
              Leave screen session
            </button>
          </div>
        ) : (
          <>
            <button
              className="primary-button start-session"
              disabled={room.busy}
              onClick={() => void room.start()}
            >
              <Smartphone size={18} />
              {room.busy ? 'Starting your session…' : 'Use this A16 as controller'}
            </button>
            <div className="join-divider">OR JOIN FROM ANOTHER DEVICE</div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (room.join(joinCode, joinView, joinDevice)) setPanel(false);
              }}
            >
              <label>
                Screen code
                <input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="ABCDE FG234"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={12}
                  required
                />
              </label>
              <div className="form-pair">
                <label>
                  This device
                  <select value={joinDevice} onChange={(e) => setJoinDevice(e.target.value)}>
                    <option>HU6L</option>
                    <option>LG V40</option>
                    <option>Display</option>
                  </select>
                </label>
                <label>
                  Show
                  <select value={joinView} onChange={(e) => setJoinView(e.target.value as View)}>
                    <option value="showcase">Featured drink</option>
                    <option value="ingredients">Ingredients</option>
                    <option value="menu">Full menu</option>
                  </select>
                </label>
              </div>
              <button className="outline-button join-button" type="submit">
                Connect this display
              </button>
            </form>
          </>
        )}
        {room.error && (
          <p className="dialog-error" role="alert">
            {room.error}
          </p>
        )}
      </dialog>
    </div>
  );
}
