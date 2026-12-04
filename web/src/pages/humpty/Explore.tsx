import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import type { CompanyCard } from '../../api';
import { candidateApi } from '../../api.candidate';
import type { FeedItemX, JobSearchResult } from '../../api.candidate';
import { DemoBadge } from '../../components/chrome/DemoBadge';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/candidate.css';
import './explore.css';
import { HIDDEN_WHY, REMOTE_FILTERS, SENIORITIES, SOURCE_GROUPS, activeFilterCount, filtersFromParams, filtersToParams, filtersToQuery, hiddenSummary } from './exploreFilters';
import type { Filters, SortKey } from './exploreFilters';
import { formatRange, idAfterRemoval, isTypingTarget, stepId } from './exploreUtils';
import { RolePane } from './RolePane';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;
const UNDO_MS = 5000;
const DEBOUNCE_MS = 300;

function Row({ i, current, tracked, onOpen }: { i: FeedItemX; current: boolean; tracked: boolean; onOpen(id: string): void }) {
  const d = i.change?.delta;
  return (
    <button type="button" className="xp__row" aria-current={current} onClick={() => onOpen(i.job.id)}>
      <b>{i.unseen && <span className="xp__dot" aria-label="unseen" />}{i.job.title} {(i.job.isDemo ?? i.job.source === 'seed') && <DemoBadge />}</b>
      <small>
        {i.job.company} · {i.job.location} · {i.job.remote} · {i.fit} {Math.round(i.score)}%
        {d ? <span className="hc-delta" aria-label={`fit moved ${d > 0 ? 'up' : 'down'} ${Math.abs(d)}`}> {d > 0 ? '▲' : '▼'}{Math.abs(d)}</span> : null}
        {i.salary ? ` · ${formatRange(i.salary.min, i.salary.max, i.salary.currency)}${i.salary.estimated ? ' (est.)' : ''}` : ''}
        {tracked ? ' · tracked' : ''}
      </small>
    </button>
  );
}

function Companies({ onPick }: { onPick(company: string): void }) {
  const [data, setData] = useState<CompanyCard[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.humpty.companies().then((d) => setData(d.companies)).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading companies…</p>;
  if (data.length === 0) return <p className="empty">No companies to show yet. Tell Humpty your role and skills in Chat first.</p>;
  return (
    <div className="xp__cards">
      {data.map((c) => (
        <PixelPanel key={c.company} title={c.company} tone="cream">
          <div className="small">{c.openRoles} open {c.openRoles === 1 ? 'role' : 'roles'} · {c.locations.join(', ') || 'location n/a'}</div>
          {c.medianPay && <div className="small">Median pay {formatRange(c.medianPay.value, c.medianPay.value, c.medianPay.currency).split('–')[0]}</div>}
          <div className="chips" style={{ margin: '6px 0' }}>{c.topSkills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>
          <div className="row">
            <PixelTag tone={c.bestScore >= 68 ? 'good' : c.bestScore >= 52 ? 'warn' : 'neutral'}>best fit {Math.round(c.bestScore)}%</PixelTag>
            {c.sponsors && <PixelTag tone="good">mentions sponsorship</PixelTag>}
            <PixelButton size="sm" variant="secondary" onClick={() => onPick(c.company)}>See roles</PixelButton>
          </div>
        </PixelPanel>
      ))}
    </div>
  );
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick(): void; children: string }) {
  return <button type="button" className="hc-fchip" aria-pressed={pressed} onClick={onClick}>{children}</button>;
}

const toggleIn = (xs: string[], x: string): string[] => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

function FilterBar({ f, draft, setDraft, set, clear }: {
  f: Filters; draft: Pick<Filters, 'q' | 'location' | 'minSalary'>; setDraft(d: Pick<Filters, 'q' | 'location' | 'minSalary'>): void; set(p: Partial<Filters>): void; clear(): void;
}) {
  const n = activeFilterCount(f);
  return (
    <div className="hc-filters">
      <div className="hc-filters__top">
        <input type="search" className="px-input-inline hc-input hc-input--grow" aria-label="Search roles" placeholder="Search title, company, skill…" value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
        <label className="small hc-sort">Sort&nbsp;
          <select className="px-input-inline" aria-label="Sort roles" value={f.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
            <option value="match">Best match</option>
            <option value="recent">Most recent</option>
            <option value="pay">Highest pay</option>
          </select>
        </label>
      </div>
      <details className="hc-filters__more" open={typeof window === 'undefined' || window.innerWidth > 640}>
        <summary className="small">Filters{n ? ` (${n} on)` : ''}</summary>
        <div className="stack" style={{ gap: 8 }}>
          <div className="hc-fgroup" role="group" aria-label="Work mode">
            <span className="small muted">Work mode</span>
            {REMOTE_FILTERS.map((m) => <Chip key={m} pressed={f.remote === m} onClick={() => set({ remote: f.remote === m ? '' : m })}>{m === 'onsite' ? 'on-site' : m}</Chip>)}
          </div>
          <div className="hc-fgroup" role="group" aria-label="Seniority">
            <span className="small muted">Level</span>
            {SENIORITIES.map((s) => <Chip key={s} pressed={f.seniority.includes(s)} onClick={() => set({ seniority: toggleIn(f.seniority, s) })}>{s}</Chip>)}
          </div>
          <div className="hc-fgroup" role="group" aria-label="Source">
            <span className="small muted">Source</span>
            {SOURCE_GROUPS.map((g) => <Chip key={g.id} pressed={f.source.includes(g.id)} onClick={() => set({ source: toggleIn(f.source, g.id) })}>{g.label}</Chip>)}
          </div>
          <div className="hc-fgroup">
            <label className="small">Location&nbsp;<input className="px-input-inline hc-input hc-input--sm" placeholder="Leeds, London" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} /></label>
            <label className="small">Min pay&nbsp;<input className="px-input-inline hc-input hc-input--sm" inputMode="numeric" placeholder="60000" value={draft.minSalary} onChange={(e) => setDraft({ ...draft, minSalary: e.target.value.replace(/\D/g, '') })} /></label>
            {n > 0 && <PixelButton size="sm" variant="ghost" onClick={clear}>Clear filters</PixelButton>}
          </div>
        </div>
      </details>
    </div>
  );
}

function HiddenWhy({ res, filters, onReload }: { res: JobSearchResult; filters: Filters; onReload(): void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<FeedItemX[] | null>(null);
  const [error, setError] = useState('');
  const summary = hiddenSummary(res.hiddenReasons);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    candidateApi.searchJobs(filtersToQuery(filters, { includeHidden: true, limit: 1 })).then((r) => alive && setList(r.hidden ?? [])).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [open, filters, res.hiddenCount]);
  if (!summary) return null;
  const unpass = async (id: string) => { await api.humpty.vote(id, 0); setList(null); onReload(); };
  return (
    <div className="hc-hidden">
      <button type="button" className="hc-linkbtn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{summary} · {open ? 'hide why' : 'why not?'}</button>
      {open && (
        <div className="stack" style={{ gap: 6 }}>
          {error && <p className="err" role="alert">{error}</p>}
          {!list && !error && <p className="muted small">Loading…</p>}
          {list && list.length === 0 && <p className="small muted">Nothing else to list: the hidden ones are closed listings.</p>}
          <ul className="list" style={{ gap: 6 }}>
            {list?.map((h) => (
              <li key={h.job.id} className="hc-hidden__item">
                <b className="small">{h.job.title}</b> <span className="small muted">{h.job.company}</span>
                <div className="small">{h.hiddenReason === 'passed' || !h.gaps[0] ? (h.hiddenReason ? HIDDEN_WHY[h.hiddenReason] : '') : `${h.gaps[0]}.`}</div>
                {h.hiddenReason === 'passed' && <PixelButton size="sm" variant="ghost" onClick={() => void unpass(h.job.id)}>Bring it back</PixelButton>}
              </li>
            ))}
          </ul>
          <p className="small muted" style={{ margin: 0 }}>Only counts and public job details are shown here. Closed listings are counted but not listed.</p>
        </div>
      )}
    </div>
  );
}

export function Explore({ onTracked }: { onTracked(): void }) {
  const [sp, setSp] = useSearchParams();
  const review = sp.get('review');
  const view = sp.get('view') === 'companies' ? 'companies' : 'roles';
  const filters = useMemo(() => filtersFromParams(sp), [sp]);
  const filterKey = JSON.stringify(filters);
  const [res, setRes] = useState<JobSearchResult | null>(null);
  const [error, setError] = useState('');
  const [company, setCompany] = useState('');
  const [trackedMap, setTrackedMap] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ item: FeedItemX; index: number; error?: string } | null>(null);
  const toastTimer = useRef(0);
  const [draft, setDraft] = useState({ q: filters.q, location: filters.location, minSalary: filters.minSalary });
  const [reloadN, setReloadN] = useState(0);
  const [loading, setLoading] = useState(false);

  const setParams = useCallback((next: Record<string, string | null>) => {
    setSp((cur) => {
      const n = new URLSearchParams(cur);
      for (const [k, v] of Object.entries(next)) { if (v) n.set(k, v); else n.delete(k); }
      return n;
    }, { replace: true });
  }, [setSp]);

  const setFilters = useCallback((p: Partial<Filters>) => setParams(filtersToParams({ ...filters, ...p })), [filters, setParams]);

  // debounce the typed boxes into the URL
  useEffect(() => {
    if (draft.q === filters.q && draft.location === filters.location && draft.minSalary === filters.minSalary) return;
    const t = setTimeout(() => setParams(filtersToParams({ ...filters, ...draft })), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [draft, filters, setParams]);
  // keep the boxes in step when the URL changes from outside (back button, Clear)
  useEffect(() => { setDraft({ q: filters.q, location: filters.location, minSalary: filters.minSalary }); }, [filters.q, filters.location, filters.minSalary]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    candidateApi.searchJobs(filtersToQuery(filters)).then((r) => { if (alive) { setRes(r); setError(''); } }).catch((e: Error) => alive && setError(e.message)).finally(() => alive && setLoading(false));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, reloadN]);

  const items = useMemo(() => (res?.items ?? []).filter((i) => !company || i.job.company === company), [res, company]);
  const ids = useMemo(() => items.map((i) => i.job.id), [items]);
  const isTracked = (i: FeedItemX): boolean => trackedMap[i.job.id] ?? i.tracked;

  const open = useCallback((id: string | null) => {
    setParams({ review: id });
    if (!id) return;
    void api.humpty.markSeen(id).then(() => setRes((s) => s && { ...s, items: s.items.map((i) => (i.job.id === id ? { ...i, unseen: false } : i)) })).catch(() => undefined);
  }, [setParams]);

  const showToast = (t: { item: FeedItemX; index: number }) => {
    window.clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = window.setTimeout(() => setToast(null), UNDO_MS);
  };
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const pass = useCallback(async (item: FeedItemX) => {
    const id = item.job.id;
    const index = Math.max(0, ids.indexOf(id));
    const next = idAfterRemoval(ids, id);
    try { await api.humpty.vote(id, -1); } catch (e) { setToast({ item, index, error: (e as Error).message }); return; }
    setRes((s) => s && { ...s, items: s.items.filter((i) => i.job.id !== id), total: Math.max(0, s.total - 1), hiddenCount: s.hiddenCount + 1, hiddenReasons: { ...s.hiddenReasons, passed: s.hiddenReasons.passed + 1 } });
    showToast({ item, index });
    if (review === id) open(next);
  }, [ids, open, review]);

  const undoPass = async () => {
    if (!toast) return;
    const { item, index } = toast;
    window.clearTimeout(toastTimer.current);
    try {
      await api.humpty.vote(item.job.id, 0);
      setRes((s) => {
        if (!s) return s;
        const list = [...s.items];
        list.splice(Math.min(index, list.length), 0, item);
        return { ...s, items: list, total: s.total + 1, hiddenCount: Math.max(0, s.hiddenCount - 1), hiddenReasons: { ...s.hiddenReasons, passed: Math.max(0, s.hiddenReasons.passed - 1) } };
      });
      setToast(null);
      open(item.job.id);
    } catch (e) { setToast({ item, index, error: `Could not undo: ${(e as Error).message}` }); }
  };

  const toggleTrack = useCallback(async (id: string, want: boolean) => {
    setTrackedMap((m) => ({ ...m, [id]: want }));
    try {
      if (want) await api.humpty.track(id, 'saved'); else await api.humpty.untrack(id);
      onTracked();
    } catch (e) {
      setTrackedMap((m) => ({ ...m, [id]: !want }));
      setError((e as Error).message);
    }
  }, [onTracked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || view !== 'roles') return;
      const cur = items.find((i) => i.job.id === review);
      if (e.key === 'j') open(stepId(ids, review, 1));
      else if (e.key === 'k') open(stepId(ids, review, -1));
      else if (e.key === 'Escape' && review) open(null);
      else if (e.key === 'p' && cur) void pass(cur);
      else if (e.key === 't' && cur) void toggleTrack(cur.job.id, !isTracked(cur));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, items, review, view, open, pass, toggleTrack, trackedMap]);

  const toggleVisa = async () => {
    if (!res) return;
    await api.humpty.saveProfile({ needsSponsorship: !res.needsSponsorship });
    setReloadN((n) => n + 1);
  };

  if (error && !res) return <p className="err" role="alert">{error}</p>;
  if (!res) return <p className="muted">Finding jobs…</p>;
  const anyFilter = activeFilterCount(filters) > 0;
  const clear = () => setParams({ ...filtersToParams({ ...filters, q: '', location: '', remote: '', minSalary: '', seniority: [], source: [], sort: filters.sort }) });
  const unseen = res.items.filter((i) => i.unseen).length;

  return (
    <div className="xp">
      <div className="xp__bar">
        <div className="xp__seg" role="tablist" aria-label="Explore view">
          <PixelButton size="sm" variant="secondary" role="tab" aria-selected={view === 'roles'} onClick={() => setParams({ view: null, review: null })}>Roles{unseen ? ` (${unseen} new)` : ''}</PixelButton>
          <PixelButton size="sm" variant="secondary" role="tab" aria-selected={view === 'companies'} onClick={() => setParams({ view: 'companies', review: null })}>Companies</PixelButton>
        </div>
        <label className="row small hc-check">
          <input type="checkbox" checked={res.needsSponsorship === true} onChange={() => void toggleVisa()} />
          I need visa sponsorship{res.needsSponsorship && res.hiddenReasons.visa ? ` (${res.hiddenReasons.visa} hidden)` : ''}
        </label>
      </div>
      {error && <p className="err" role="alert">{error}</p>}

      {view === 'companies' && <Companies onPick={(c) => { setCompany(c); setParams({ view: null, review: null }); }} />}

      {view === 'roles' && !res.ready && <p className="empty">Tell Humpty your role and skills in Chat first, then matches appear here. <PixelButton size="sm" variant="secondary" onClick={() => setParams({ tab: 'chat' })}>Go to Chat</PixelButton></p>}
      {view === 'roles' && res.ready && (
        <>
          <FilterBar f={filters} draft={draft} setDraft={setDraft} set={setFilters} clear={clear} />
          <div className="xp__split" data-open={!!review}>
            <div className="xp__list">
              {company && <div className="row"><PixelTag tone="info">{company}</PixelTag><PixelButton size="sm" variant="ghost" onClick={() => setCompany('')}>clear</PixelButton></div>}
              <p className="small muted" style={{ margin: 0 }} role="status" data-testid="result-count" aria-busy={loading}>
                {loading ? 'Updating… ' : ''}{items.length} {items.length === 1 ? 'role' : 'roles'}{anyFilter ? ' match your filters' : ' for you'}
                {res.unpricedExcluded ? `. ${res.unpricedExcluded} with no stated pay left out because you set a minimum` : ''}
              </p>
              <HiddenWhy res={res} filters={filters} onReload={() => setReloadN((n) => n + 1)} />
              {items.length === 0 && (
                <div className="empty">
                  {anyFilter ? 'No roles match these filters.' : 'No open roles fit you right now.'}{' '}
                  {anyFilter ? <PixelButton size="sm" variant="secondary" onClick={clear}>Clear filters</PixelButton> : 'Add skills in your profile, or check the hidden roles above to see why some were left out.'}
                </div>
              )}
              <div className="xp__rows" style={{ opacity: loading ? 0.55 : 1 }}>
                {items.map((i) => <Row key={i.job.id} i={i} current={review === i.job.id} tracked={isTracked(i)} onOpen={open} />)}
              </div>
              <p className="xp__keys"><kbd>j</kbd>/<kbd>k</kbd> next/prev · <kbd>t</kbd> track · <kbd>p</kbd> pass · <kbd>Esc</kbd> close</p>
            </div>
            <div className="xp__detail">
              {review
                ? <PixelPanel tone="ivory"><RolePane id={review} tracked={trackedMap[review]} onClose={() => open(null)} onPass={(it) => void pass(it)} onToggleTrack={(id, v) => void toggleTrack(id, v)} onOpen={open} /></PixelPanel>
                : <p className="empty">Pick a role to see Humpty&apos;s take.</p>}
            </div>
          </div>
        </>
      )}

      {toast && (
        <div className="hc-toast" role="status">
          <span>{toast.error ?? `Passed: ${toast.item.job.title}. Humpty will not show it again.`}</span>
          {!toast.error && <PixelButton size="sm" variant="secondary" onClick={() => void undoPass()}>Undo</PixelButton>}
          <button type="button" className="hc-toast__x" aria-label="Dismiss" onClick={() => setToast(null)}>×</button>
        </div>
      )}
    </div>
  );
}
