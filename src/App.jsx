import { useEffect, useMemo, useState } from 'react';
import { supabase } from './lib/supabase.js';

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const apiUrl = (path) => `${apiBaseUrl}${path}`;

const demoOrder = {
  id: 'demo-1',
  title: 'Desk cable clip',
  size: 'Small',
  comment: 'Please make the edges smooth.',
  status: 'submitted',
  created_at: new Date().toISOString(),
  customer: 'You',
  file_name: 'cable-clip.stl',
};

const steps = [
  { id: 'submitted', label: 'Request sent' },
  { id: 'accepted', label: 'Accepted by maker' },
  { id: 'printing', label: 'Being printed' },
  { id: 'out_for_delivery', label: 'On its way' },
  { id: 'delivered', label: 'Delivered' },
];

const nextStatus = {
  submitted: 'accepted',
  accepted: 'printing',
  printing: 'out_for_delivery',
  out_for_delivery: 'delivered',
};

const actionLabel = {
  submitted: 'Accept request',
  accepted: 'Start printing',
  printing: 'Simulate delivery',
  out_for_delivery: 'Mark delivered',
};

const demoInitial = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('layer-demo-orders') || 'null');
    return Array.isArray(saved) ? saved : [demoOrder];
  } catch {
    return [demoOrder];
  }
};

function App() {
  const [tab, setTab] = useState('Explore');
  const [orders, setOrders] = useState(demoInitial);
  const [profile, setProfile] = useState(null);
  const [session, setSession] = useState(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('signin');
  const [signupRole, setSignupRole] = useState('customer');
  const [requestOpen, setRequestOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    size: 'Small',
    comment: '',
    file: null,
  });
  const isLive = Boolean(supabase);
  const isSeller = isLive ? profile?.role === 'seller' : tab === 'Maker desk';

  const api = async (path, options = {}) => {
    const token = session?.access_token;
    const response = await fetch(apiUrl(path), {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Something went wrong.');
    return result;
  };

  const refreshOrders = async (activeSession = session) => {
    if (!supabase || !activeSession) return;
    const response = await fetch(apiUrl('/api/orders'), {
      headers: { Authorization: `Bearer ${activeSession.access_token}` },
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load orders.');
    setOrders(result.orders);
    setProfile(result.profile);
  };

  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      if (data.session) {
        try {
          await refreshOrders(data.session);
        } catch (error) {
          setNotice(error.message);
        }
      }
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) {
        setProfile(null);
        setOrders([]);
      } else {
        window.setTimeout(() => {
          refreshOrders(nextSession).catch((error) => setNotice(error.message));
        }, 0);
      }
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!isLive) localStorage.setItem('layer-demo-orders', JSON.stringify(orders));
  }, [orders, isLive]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const pendingCount = useMemo(
    () => orders.filter((order) => order.status === 'submitted').length,
    [orders],
  );

  const handleSignOut = async () => {
    await supabase?.auth.signOut();
    setSession(null);
    setProfile(null);
    setOrders([]);
  };

  const handleRoleSwitch = async () => {
    const role = profile?.role === 'seller' ? 'customer' : 'seller';
    setBusy(true);
    try {
      await api('/api/profile/role', {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await refreshOrders();
      setNotice(`You're now using Layer as a ${role === 'seller' ? 'maker' : 'client'}.`);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAuth = async (event) => {
    event.preventDefault();
    setBusy(true);
    const data = new FormData(event.currentTarget);
    const email = data.get('email');
    const password = data.get('password');
    const result = authMode === 'signup'
      ? await supabase.auth.signUp({ email, password, options: { data: { role: signupRole } } })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (result.error) {
      setNotice(result.error.message);
      return;
    }
    if (authMode === 'signup' && !result.data.session) {
      setNotice('Direct sign-in requires email confirmations to be disabled in Supabase Auth settings.');
      return;
    }
    setAuthOpen(false);
  };

  const handleCreateOrder = async (event) => {
    event.preventDefault();
    if (!form.file) {
      setNotice('Add your 3D file to continue.');
      return;
    }
    if (form.file.size > 50 * 1024 * 1024) {
      setNotice('Your 3D file must be 50 MB or smaller.');
      return;
    }
    if (!form.file.type.startsWith('image/') && !/\.(stl|obj|3mf|pdf)$/i.test(form.file.name)) {
      setNotice('Choose an image, STL, OBJ, 3MF, or PDF file.');
      return;
    }
    setBusy(true);
    try {
      if (isLive && !session) {
        setRequestOpen(false);
        setAuthOpen(true);
        setNotice('Sign in first, then send your print request.');
        return;
      }
      let filePath = '';
      const title = form.title.trim() || form.file.name.replace(/\.[^.]+$/, '');
      if (isLive) {
        const safeName = form.file.name.replace(/[^a-zA-Z0-9._-]/g, '-');
        filePath = `${session.user.id}/${crypto.randomUUID()}-${safeName}`;
        const { error } = await supabase.storage
          .from('design-files')
          .upload(filePath, form.file, { contentType: form.file.type || 'application/octet-stream' });
        if (error) throw error;
        const result = await api('/api/orders', {
          method: 'POST',
          body: JSON.stringify({
            title,
            size: form.size,
            comment: form.comment.trim(),
            file_path: filePath,
          }),
        });
        setOrders((current) => [result.order, ...current]);
      } else {
        setOrders((current) => [{
          id: crypto.randomUUID(),
          title,
          size: form.size,
          comment: form.comment.trim(),
          status: 'submitted',
          created_at: new Date().toISOString(),
          customer: 'You',
          file_name: form.file.name,
        }, ...current]);
      }
      setForm({ title: '', size: 'Small', comment: '', file: null });
      setRequestOpen(false);
      setTab('My prints');
      setNotice('Your print request is in the maker queue.');
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSellerAction = async (order) => {
    const status = nextStatus[order.status];
    if (!status) return;
    setBusy(true);
    try {
      if (isLive) {
        const result = await api(`/api/orders/${order.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        });
        setOrders((current) => current.map((item) => item.id === order.id ? result.order : item));
      } else {
        setOrders((current) => current.map((item) => item.id === order.id
          ? { ...item, status, seller: 'Local maker' }
          : item));
      }
      setNotice(status === 'out_for_delivery'
        ? 'Simulated delivery started — no live location is used.'
        : status === 'accepted' ? 'Request accepted.' : `Order updated: ${steps.find((step) => step.id === status)?.label}.`);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const displayedOrders = tab === 'Maker desk' && !isLive
    ? orders
    : orders;

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="wordmark" href="#" onClick={() => setTab('Explore')} aria-label="Layer home">
          <span className="mark">L</span>
          <span>layer<span className="wordmark-dot">.</span></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          {['Explore', 'My prints', 'Maker desk'].map((item) => (
            <button
              className={`nav-link ${tab === item ? 'active' : ''}`}
              key={item}
              onClick={() => setTab(item)}
              type="button"
            >
              {item}
              {item === 'Maker desk' && pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <span className={`connection ${isLive ? 'connected' : ''}`}>
            <i />{isLive ? (session ? 'Connected' : 'Sign in to order') : 'Demo mode'}
          </span>
          {session
            ? <>
              {profile && <button className="role-switch" disabled={busy} onClick={handleRoleSwitch} type="button">Use as {profile.role === 'seller' ? 'client' : 'maker'}</button>}
              <button className="avatar" onClick={handleSignOut} title="Sign out">{session.user.email?.[0]?.toUpperCase() || 'U'}</button>
            </>
            : isLive && <button className="sign-in" onClick={() => { setAuthMode('signin'); setAuthOpen(true); }} type="button">Sign in</button>}
        </div>
      </header>

      <main>
        {tab === 'Explore' && (
          <section className="explore-page">
            <div className="hero">
              <div className="hero-copy">
                <div className="eyebrow"><span className="eyebrow-line" /> YOUR IDEA, MADE REAL</div>
                <h1>3D printing,<br />made simple.</h1>
                <p>Send a 3D design to a local maker. They’ll print it, pack it, and get it to your door.</p>
                <button className="primary-button" onClick={() => setRequestOpen(true)} type="button">
                  Start a print <span aria-hidden="true">↗</span>
                </button>
                <div className="hero-note"><span className="tiny-check">✓</span> Made by independent makers, one order at a time</div>
              </div>
              <div className="hero-art" aria-label="Abstract 3D printed sculpture illustration" role="img">
                <div className="art-glow" />
                <div className="art-grid" />
                <div className="sculpture sculpture-back" />
                <div className="sculpture sculpture-front" />
                <div className="art-label"><span>01 / FORM STUDY</span><span>PLA · MATTE</span></div>
                <span className="art-spark spark-one">✳</span>
                <span className="art-spark spark-two">✳</span>
              </div>
            </div>

            <div className="section-heading">
              <div><span className="eyebrow">HOW IT WORKS</span><h2>From file to finished.</h2></div>
              <button className="text-button" onClick={() => setRequestOpen(true)} type="button">Make something <span>↗</span></button>
            </div>
            <div className="steps-row">
              <div className="how-step"><span className="step-number">01</span><span className="step-icon">↥</span><h3>Send your file</h3><p>Upload a 3D model, image, or PDF reference.</p></div>
              <div className="step-connector" />
              <div className="how-step"><span className="step-number">02</span><span className="step-icon">✳</span><h3>A maker accepts</h3><p>A local maker reviews and starts your order.</p></div>
              <div className="step-connector" />
              <div className="how-step"><span className="step-number">03</span><span className="step-icon">⌁</span><h3>Follow the journey</h3><p>See each step, including simulated delivery.</p></div>
            </div>
            {!isLive && <p className="demo-caption">A small interactive demo — your orders are saved in this browser.</p>}
          </section>
        )}

        {tab === 'My prints' && (
          <section className="orders-page">
            <div className="page-heading">
              <div><div className="eyebrow">YOUR WORKSHOP</div><h1>My prints<span className="heading-period">.</span></h1><p>Every good idea starts somewhere.</p></div>
              <button className="primary-button" onClick={() => setRequestOpen(true)} type="button">New print <span>＋</span></button>
            </div>
            {displayedOrders.length === 0
              ? <EmptyState onCreate={() => setRequestOpen(true)} />
              : <div className="order-list">
                {displayedOrders.map((order) => <OrderCard key={order.id} order={order} />)}
              </div>}
          </section>
        )}

        {tab === 'Maker desk' && (
          <section className="orders-page maker-page">
            <div className="page-heading">
              <div><div className="eyebrow">THE MAKER DESK</div><h1>Make it real<span className="heading-period">.</span></h1><p>Accept a request, then move it through the print journey.</p></div>
              <div className="queue-badge"><span /> {pendingCount} waiting</div>
            </div>
            {isLive && !isSeller
              ? <div className="seller-gate"><span className="gate-icon">✳</span><h2>Using Layer as a client</h2><p>Switch to maker mode to review and accept print requests.</p><button className="primary-button" disabled={busy} onClick={handleRoleSwitch} type="button">Switch to maker <span>↗</span></button></div>
              : displayedOrders.length === 0
                ? <EmptyState maker />
                : <div className="order-list">
                  {displayedOrders.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      maker
                      onAdvance={() => handleSellerAction(order)}
                      busy={busy}
                    />
                  ))}
                </div>}
          </section>
        )}
      </main>

      <footer className="footer"><span>layer<span className="wordmark-dot">.</span></span><span>Small ideas. Real objects.</span><span>MADE ONE LAYER AT A TIME</span></footer>

      {requestOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setRequestOpen(false)}>
          <section className="modal request-modal" aria-labelledby="request-title" aria-modal="true" role="dialog">
            <button className="modal-close" onClick={() => setRequestOpen(false)} aria-label="Close" type="button">×</button>
            <div className="eyebrow">START SOMETHING</div>
            <h2 id="request-title">Your next little big thing.</h2>
            <p className="modal-intro">Share your design and a maker will take it from here.</p>
            <form onSubmit={handleCreateOrder}>
              <label className="field-label" htmlFor="design-title">What are we making?</label>
              <input id="design-title" maxLength="80" placeholder="e.g. A tiny planter" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
              <label className={`upload-box ${form.file ? 'has-file' : ''}`} htmlFor="design-file">
                <span className="upload-icon">{form.file ? '✓' : '↥'}</span>
                <strong>{form.file ? form.file.name : 'Choose a design or reference file'}</strong>
                <span>{form.file ? 'Ready to send' : '3D models, images, or PDF · up to 50 MB'}</span>
                <input id="design-file" accept=".stl,.obj,.3mf,.pdf,image/*" type="file" onChange={(event) => setForm({ ...form, file: event.target.files?.[0] || null })} />
              </label>
              <label className="field-label" htmlFor="print-size">Approximate size</label>
              <select id="print-size" value={form.size} onChange={(event) => setForm({ ...form, size: event.target.value })}><option>Small</option><option>Medium</option><option>Large</option></select>
              <label className="field-label" htmlFor="print-comment">Comment for the maker <span className="optional-label">Optional</span></label>
              <textarea id="print-comment" maxLength="1000" placeholder="Add any details or special instructions…" value={form.comment} onChange={(event) => setForm({ ...form, comment: event.target.value })} />
              <div className="form-note">Your maker will confirm the final price before printing.</div>
              <button className="primary-button modal-submit" disabled={busy} type="submit">{busy ? 'Sending…' : 'Send print request'} <span>↗</span></button>
            </form>
          </section>
        </div>
      )}

      {authOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setAuthOpen(false)}>
          <section className="modal auth-modal" aria-labelledby="auth-title" aria-modal="true" role="dialog">
            <button className="modal-close" onClick={() => setAuthOpen(false)} aria-label="Close" type="button">×</button>
            <div className="eyebrow">{authMode === 'signup' ? 'GET STARTED' : 'WELCOME BACK'}</div>
            <h2 id="auth-title">{authMode === 'signup' ? 'Create your account.' : 'Sign in to Layer.'}</h2>
            <p className="modal-intro">Use the email and password for your Supabase account.</p>
            <form onSubmit={handleAuth}>
              <label className="field-label" htmlFor="email">Email</label>
              <input id="email" name="email" autoComplete="email" required type="email" />
              <label className="field-label" htmlFor="password">Password</label>
              <input id="password" name="password" autoComplete="current-password" minLength="6" required type="password" />
              {authMode === 'signup' && (
                <>
                  <label className="field-label" htmlFor="signup-role">I’m joining as</label>
                  <select id="signup-role" value={signupRole} onChange={(event) => setSignupRole(event.target.value)}>
                    <option value="customer">Client — submit print requests</option>
                    <option value="seller">Maker — accept and print requests</option>
                  </select>
                </>
              )}
              <button className="primary-button modal-submit" disabled={busy} type="submit">{busy ? 'Please wait…' : authMode === 'signup' ? 'Create account' : 'Sign in'} <span>↗</span></button>
            </form>
            <button className="auth-toggle" onClick={() => setAuthMode(authMode === 'signup' ? 'signin' : 'signup')} type="button">
              {authMode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create an account'}
            </button>
          </section>
        </div>
      )}

      {notice && <div className="toast" role="status">{notice}</div>}
    </div>
  );
}

function OrderCard({ order, maker = false, onAdvance, busy = false }) {
  const statusIndex = steps.findIndex((step) => step.id === order.status);
  const currentIndex = statusIndex < 0 ? 0 : statusIndex;
  const statusText = steps[currentIndex]?.label || 'Request sent';
  return (
    <article className="order-card">
      <div className="order-card-top">
        <div className="order-object"><div className="object-thumb"><span>◒</span></div><div><h3>{order.title}</h3><p>Approx. size: {order.size}</p></div></div>
        <div className={`status-pill status-${order.status}`}>{order.status === 'out_for_delivery' ? 'On its way' : statusText}</div>
      </div>
      <div className="order-meta"><span>FILE <strong>{order.file_name || order.design_file_path?.split('/').pop() || '3D design'}</strong></span><span>ORDER <strong>#{String(order.id).slice(0, 6).toUpperCase()}</strong></span></div>
      {order.comment && <p className="order-comment"><strong>Comment</strong>{order.comment}</p>}
      {order.design_url && <DesignAttachment order={order} />}
      <div className="tracking">
        {steps.map((step, index) => {
          const complete = index <= currentIndex;
          return <div className={`tracking-step ${complete ? 'complete' : ''} ${index === currentIndex ? 'current' : ''}`} key={step.id}>
            <span className="tracking-dot">{complete && index < currentIndex ? '✓' : ''}</span><span className="tracking-label">{step.label}</span>
          </div>;
        })}
      </div>
      {order.status === 'out_for_delivery' && <div className="simulated-note"><span>⌁</span> Simulated delivery · updates when the maker advances the order</div>}
      {maker && order.status !== 'delivered' && order.status !== 'declined' && (
        <div className="maker-action-row">
          <span>{order.customer || 'Customer'}{order.status === 'submitted' ? ' sent a new request' : ' · order in progress'}</span>
          <button className="small-action" disabled={busy} onClick={onAdvance} type="button">{actionLabel[order.status]} <span>→</span></button>
        </div>
      )}
    </article>
  );
}

function DesignAttachment({ order }) {
  const fileName = order.file_name || order.design_file_path?.split('/').pop() || '';
  const isImage = /\.(png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic)$/i.test(fileName);
  return (
    <div className="design-attachment">
      {isImage && <a href={order.design_url} rel="noreferrer" target="_blank"><img alt={`Uploaded design: ${order.title}`} src={order.design_url} /></a>}
      <a className="file-link" href={order.design_url} rel="noreferrer" target="_blank">{isImage ? 'Open image' : 'Open design file'} ↗</a>
    </div>
  );
}

function EmptyState({ onCreate, maker = false }) {
  return <div className="empty-state"><span className="empty-icon">{maker ? '✳' : '↥'}</span><h2>{maker ? 'Nothing in the queue.' : 'Your next idea goes here.'}</h2><p>{maker ? 'New print requests will show up here.' : 'Send a design to a maker and follow its journey here.'}</p>{!maker && <button className="text-button" onClick={onCreate} type="button">Start a print <span>↗</span></button>}</div>;
}

export default App;
