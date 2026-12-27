import { useApp, useHostStyles, type App } from '@modelcontextprotocol/ext-apps/react';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { decidingNeeds, rank } from '../core/rank.js';
import { shortField } from '../core/criteria.js';
import { homeFacts } from '../core/text.js';
import type { Check, CheckStatus, EvaluatedHome, Home } from '../core/types.js';
import { Icon } from './icons.js';
import './styles.css';
import { allHomes, readView, type ViewData } from './types.js';

const MAX_COMPARE = 4;
const STATUS_WORDS: Record<CheckStatus, string> = { met: 'Met', missed: 'Missed', claimed: 'Claimed, not confirmed', unknown: 'Unknown' };

function StatusIcon({ status }: { status: CheckStatus }) {
  const paths: Record<CheckStatus, string> = {
    met: 'M4.5 8.3l2.4 2.4 4.6-5',
    missed: 'M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4',
    claimed: 'M5 9.8h1.6V7.4H5zM5 7.4c0-1 .5-1.6 1.4-1.8M9.2 9.8h1.6V7.4H9.2zM9.2 7.4c0-1 .5-1.6 1.4-1.8',
    unknown: 'M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.6.3-.8.6-.8 1.2M8 11.4v.1',
  };
  return (
    <svg className={`icon ${status}`} viewBox="0 0 16 16" role="img" aria-label={STATUS_WORDS[status]}>
      <circle cx="8" cy="8" r="7.25" />
      <path d={paths[status]} />
    </svg>
  );
}

function Fit({ checks }: { checks: Check[] }) {
  if (checks.length === 0) return null;
  const met = checks.filter((c) => c.status === 'met').length;
  const claimed = checks.filter((c) => c.status === 'claimed').length;
  return (
    <div className="fit">
      <div className="fit-bar" aria-hidden="true">
        {checks.map((c, i) => (
          <i key={i} className={c.status} />
        ))}
      </div>
      <span>
        {met === 0 && !checks.some((c) => c.status === 'missed') ? 'Nothing confirmed yet' : `Meets ${met} of ${checks.length}`}
        {claimed > 0 && <span className="quiet"> · {claimed} claimed</span>}
      </span>
    </div>
  );
}

const street = (h: Home) => h.address.split(',')[0]!;
const streetView = (h: Home) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${h.lat},${h.lng}`;
const mapLink = (h: Home) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(h.address)}`;

const priceOf = (h: Home) => homeFacts(h).split(' · ')[0]!;
/** Short on screen, spelled out for screen readers. */
function Facts({ home }: { home: Home }) {
  const short = (['bedrooms', 'bathrooms', 'square_feet'] as const).flatMap((f) => (home[f] === null ? [] : [shortField(f, home[f])]));
  return (
    <>
      <span aria-hidden="true">{short.join(' · ')}</span>
      <span className="sr">{homeFacts(home).split(' · ').slice(1).join(', ')}</span>
    </>
  );
}

/** Every action has an icon and a word, and names the home for screen readers. */
function Actions({ home, sample, app, onAsk }: { home: Home; sample: boolean; app: App; onAsk?: (() => void) | null }) {
  const action = (icon: string, text: string, name: string, run: () => void) => (
    <button className="action" aria-label={`${name} ${street(home)}`} onClick={run}>
      <Icon name={icon} />
      {text}
    </button>
  );
  const open = (url: string) => () => void app.openLink({ url });
  // Sample homes don't exist, so there is nothing to link to.
  const canOpen = !sample && !!app.getHostCapabilities()?.openLinks;
  if (!canOpen && !onAsk) return null;
  return (
    <div className="actions">
      {canOpen && home.url && action('listing', 'Listing', 'Listing:', open(home.url))}
      {canOpen && action('street', 'Street', 'Street View:', open(streetView(home)))}
      {canOpen && action('map', 'Map', 'Map:', open(mapLink(home)))}
      {onAsk && action('question', 'Questions', 'Questions to ask about', onAsk)}
    </div>
  );
}

const shortOf = (c: Check) => c.short ?? 'No data';

function Needs({ title, checks, open }: { title: string | null; checks: Check[]; open: boolean }) {
  if (checks.length === 0) return null;
  return (
    <section>
      {title && <h3>{title}</h3>}
      <ul className="checks">
        {checks.map((c, i) => (
          <li key={i}>
            <Icon name={c.topic ?? 'unverifiable'} />
            <span className="label">{c.label}</span>
            <span className="short">{shortOf(c)}</span>
            <StatusIcon status={c.status} />
            {open && <p className="quiet">{c.evidence}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function DetailsButton({ open, onToggle, about }: { open: boolean; onToggle: () => void; about: string }) {
  return (
    <button className={`details${open ? ' open' : ''}`} aria-expanded={open} aria-label={`Details: ${about}`} onClick={onToggle}>
      Details
      <Icon name="chevron" />
    </button>
  );
}

function Card({ entry, best, sample, picked, canPick, onPick, onAsk, app }: { entry: EvaluatedHome; best: boolean; sample: boolean; picked: boolean; canPick: boolean; onPick: () => void; onAsk: (() => void) | null; app: App }) {
  const { home, checks, why } = entry;
  const [open, setOpen] = useState(false);
  const musts = checks.filter((c) => c.importance === 'must');
  const nices = checks.filter((c) => c.importance === 'nice');
  const grouped = musts.length > 0 && nices.length > 0;
  return (
    <li className={`card${picked ? ' picked' : ''}`}>
      <div className="rank">
        <b>#{entry.rank}</b>
        {best && <span>Best fit</span>}
        <label className="pick">
          <input type="checkbox" checked={picked} disabled={!canPick} onChange={onPick} />
          <span>
            Compare<span className="sr"> {street(home)}</span>
          </span>
        </label>
      </div>
      <header>
        <p className="price">{priceOf(home)}</p>
        <h2>{street(home)}</h2>
        <p className="quiet">
          <Facts home={home} />
        </p>
      </header>
      <Fit checks={checks} />
      <Needs title={grouped ? 'Must-haves' : null} checks={musts} open={open} />
      <Needs title={grouped ? 'Nice to have' : null} checks={nices} open={open} />
      <DetailsButton open={open} onToggle={() => setOpen(!open)} about={street(home)} />
      {open && (
        <p className="quiet">
          {home.address}
          {home.property_type && ` · ${home.property_type}`}
          {why && ` · Ranked here: ${why}`}
        </p>
      )}
      <Actions home={home} sample={sample} app={app} onAsk={onAsk} />
    </li>
  );
}

/** Worth calling the best fit: something is confirmed, and no must-have is missed. */
const isAFit = (e: EvaluatedHome) => e.checks.some((c) => c.status === 'met') && !e.checks.some((c) => c.importance === 'must' && c.status === 'missed');

function Results({ data, app, onCompare }: { data: ViewData; app: App; onCompare: (ids: string[], order: EvaluatedHome[]) => void }) {
  const [need, setNeed] = useState<number | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Without a choice, keep the server's ranking, which covers homes beyond the ones shown.
  const homes = need === null ? data.homes : rank(data.homes, need);
  const needs = decidingNeeds(data.homes);
  const labels = data.homes[0]?.checks.map((c) => c.label) ?? [];

  /** Lets the assistant follow what the user did here: "tell me about the first one", "compare these". */
  const tellAssistant = (order: EvaluatedHome[], by: number | null, ids: string[]) => {
    if (!app.getHostCapabilities()?.updateModelContext) return;
    const name = (e: EvaluatedHome) => `#${e.rank} ${e.home.address} (id: ${e.home.id})`;
    const chosen = order.filter((e) => ids.includes(e.home.id));
    const text = [
      by === null ? null : `The user re-ranked search ${data.search_id} by "${labels[by]}". Use this order from now on: ${order.map(name).join('; ')}. These numbers replace the # numbers in tool results.`,
      chosen.length ? `The user selected these homes from search ${data.search_id}: ${chosen.map(name).join('; ')}` : 'The user has no homes selected.',
    ];
    app.updateModelContext({ content: [{ type: 'text', text: text.filter(Boolean).join('\n') }] }).catch(() => undefined);
  };
  const prioritise = (next: number | null) => {
    setNeed(next);
    tellAssistant(next === null ? data.homes : rank(data.homes, next), next, picked);
  };
  const ask = async ({ home, checks }: EvaluatedHome) => {
    const unsure = checks.filter((c) => c.status === 'unknown' || c.status === 'claimed');
    // Must-haves first, since only three are named.
    const open = [...unsure.filter((c) => c.importance === 'must'), ...unsure.filter((c) => c.importance === 'nice')].map((c) => `"${c.label}"`);
    const about = open.length ? ` I still need answers on ${open.slice(0, 3).join(', ')}.` : '';
    const text = `What should I ask the agent about ${street(home)}?${about}`;
    const sent = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] }).catch(() => ({ isError: true }));
    setError(sent.isError ? "Couldn't send that. Type the question in the chat." : null);
  };
  const toggle = (id: string) => {
    setError(null);
    const next = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
    setPicked(next);
    tellAssistant(homes, need, next);
  };
  if (data.homes.length === 0) return <p className="empty">No homes to show. Ask for a wider area, or relax a must-have.</p>;
  return (
    <>
      <p className="sr" role="status">
        {need !== null && `Ranked by ${labels[need]}. First is ${street(homes[0]!.home)}.`}
      </p>
      {needs.length > 0 && data.homes.length > 1 && (
        <div className="needs" role="group" aria-label="Rank by">
          <span className="quiet">Rank by</span>
          {[null, ...needs].map((n) => (
            <button key={n ?? 'all'} className="chip" aria-pressed={need === n} onClick={() => prioritise(n)}>
              {n === null ? 'Overall fit' : labels[n]}
            </button>
          ))}
        </div>
      )}
      {/* A new order starts from its first card, so remount instead of keeping the scroll position. */}
      <ul key={need ?? 'all'} className="cards" aria-label={need === null ? 'Homes, by overall fit' : `Homes, ranked by ${labels[need]}`}>
        {homes.map((e) => (
          <Card key={e.home.id} entry={e} best={need === null && homes.length > 1 && e.rank === 1 && isAFit(e)} sample={data.sample} app={app} picked={picked.includes(e.home.id)} canPick={picked.includes(e.home.id) || picked.length < MAX_COMPARE} onPick={() => toggle(e.home.id)} onAsk={app.getHostCapabilities()?.message ? () => void ask(e) : null} />
        ))}
      </ul>
      {error && (
        <p className="quiet" role="alert">
          {error}
        </p>
      )}
      {data.homes.length > 1 && (
        <div className="bar">
          <span className="quiet" aria-live="polite">
            {picked.length < 2 ? 'Pick two or more homes to compare' : `${picked.length} homes picked`}
          </span>
          <button id="compare" className="primary" disabled={picked.length < 2} onClick={() => onCompare(picked, homes)}>
            Compare
          </button>
        </div>
      )}
    </>
  );
}

function Comparison({ data, app, onBack }: { data: ViewData; app: App; onBack: (() => void) | null }) {
  const rows = data.homes[0]?.checks ?? [];
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="bar">
        {onBack && (
          <button className="link" onClick={onBack}>
            See all homes
          </button>
        )}
        <DetailsButton open={open} onToggle={() => setOpen(!open)} about="comparison" />
      </div>
      <div id="comparison" className="table" tabIndex={0} role="region" aria-label={`Comparison of ${data.homes.length} homes`}>
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">Need</span>
              </th>
              {data.homes.map(({ home, checks, rank }) => (
                <th scope="col" key={home.id}>
                  <span className="rank">
                    <b>#{rank}</b>
                  </span>
                  <span className="price">{priceOf(home)}</span>
                  <span className="street">{street(home)}</span>
                  <span className="quiet">
                    <Facts home={home} />
                  </span>
                  <Fit checks={checks} />
                  <Actions home={home} sample={data.sample} app={app} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <th scope="row">
                  <Icon name={row.topic ?? 'unverifiable'} /> {row.label}
                  {row.importance === 'must' && <span className="must">must-have</span>}
                </th>
                {data.homes.map(({ home, checks }) => {
                  const c = checks[r]!;
                  return (
                    <td key={home.id}>
                      <StatusIcon status={c.status} /> {shortOf(c)}
                      {open && <p className="quiet">{c.evidence}</p>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/**
 * The part the user just left is gone, and focus with it. Without this, keyboard and screen reader users start again
 * from the top. Only called after something the user did, so it never takes focus from the chat.
 */
const moveFocus = (...selectors: string[]) =>
  requestAnimationFrame(() => {
    const target = selectors.map((s) => document.querySelector<HTMLElement>(s)).find(Boolean);
    target?.focus();
  });

const OSM = 'https://www.openstreetmap.org';
/** OpenStreetMap's licence asks for this wherever its data is shown, and the drive-time servers ask for the second link. */
function Credit({ homes, app }: { homes: EvaluatedHome[]; app: App }) {
  if (!homes.some((e) => e.checks.some((c) => c.source.includes('OpenStreetMap')))) return null;
  const link = (text: string, path: string) =>
    app.getHostCapabilities()?.openLinks ? (
      <button className="link" onClick={() => void app.openLink({ url: `${OSM}/${path}` })}>
        {text}
      </button>
    ) : (
      text
    );
  return (
    <p className="quiet credit">
      Map data © {link('OpenStreetMap contributors', 'copyright')} · {link('Report a map error', 'fixthemap')}
    </p>
  );
}

function Root() {
  const [data, setData] = useState<ViewData | null>(null);
  const [comparison, setComparison] = useState<ViewData | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { app, error } = useApp({
    appInfo: { name: 'homiegpt', version: '0.1.0' },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolresult = (result) => {
        const view = result.isError ? null : readView(result.structuredContent);
        const all = view?.view === 'comparison' ? allHomes(result._meta) : null;
        setComparison(view && all ? view : null);
        setData(view && all ? { ...view, view: 'results', homes: all } : view);
        setProblem(view ? null : "These homes couldn't be shown. The answer is in the chat.");
      };
    },
  });
  useHostStyles(app, app?.getHostContext());

  if (error || problem) return <p className="empty">{problem ?? "The cards couldn't connect to the chat."}</p>;
  if (!app || !data) return <p className="empty" role="status">Finding homes…</p>;

  // The cards already hold every check, so comparing needs no server. It still works after a free host has slept
  // and lost the search. The order given is the one on screen, which the user may have re-ranked.
  const compare = (ids: string[], order: EvaluatedHome[]) => {
    setComparison({ ...data, view: 'comparison', notes: [], homes: order.filter((e) => ids.includes(e.home.id)) });
    moveFocus('#comparison');
  };
  const back = () => {
    setComparison(null);
    // With nothing picked, the button is disabled and can't take focus.
    moveFocus('#compare:enabled', 'h1');
  };
  const shown = comparison ?? data;
  return (
    <main>
      <div className="top">
        <h1 tabIndex={-1}>{shown.title}</h1>
        <p className="quiet">
          {shown.view === 'comparison' ? `Comparing ${shown.homes.length} homes` : shown.homes.length === shown.total_matches ? `${shown.homes.length} home${shown.homes.length === 1 ? '' : 's'}` : `${shown.homes.length} of ${shown.total_matches} matches`}
        </p>
      </div>
      {shown.sample && <p className="sample">Sample data. These homes are invented and not for sale.</p>}
      {shown.notes.map((n) => (
        <p className="quiet note" key={n}>
          {n}
        </p>
      ))}
      <div hidden={shown.view === 'comparison'}>{data.view === 'results' && <Results key={data.search_id} data={data} app={app} onCompare={compare} />}</div>
      {shown.view === 'comparison' && <Comparison data={shown} app={app} onBack={comparison ? back : null} />}
      {!shown.sample && <Credit homes={shown.homes} app={app} />}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
