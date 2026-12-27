import { useApp, useHostStyles, type App } from '@modelcontextprotocol/ext-apps/react';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { decidingNeeds, rank } from '../core/rank.js';
import { homeFacts } from '../core/text.js';
import type { Check, CheckStatus, EvaluatedHome, Home } from '../core/types.js';
import './styles.css';
import { allHomes, readView, type ViewData } from './types.js';

const MAX_COMPARE = 4;
const STATUS_WORDS: Record<CheckStatus, string> = { met: 'Met', missed: 'Missed', claimed: 'Listing says', unknown: 'Unknown' };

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
        Meets {met} of {checks.length}
        {claimed > 0 && <span className="quiet"> · {claimed} claimed by the listing</span>}
      </span>
    </div>
  );
}

const [street, cityLine] = [(h: Home) => h.address.split(',')[0]!, (h: Home) => h.address.split(',').slice(1).join(',').trim()];
const streetView = (h: Home) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${h.lat},${h.lng}`;
const mapLink = (h: Home) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(h.address)}`;

const priceOf = (h: Home) => homeFacts(h).split(' · ')[0]!;
const factsOf = (h: Home) => homeFacts(h).split(' · ').slice(1).join(' · ');

function Links({ home, sample, app }: { home: Home; sample: boolean; app: App }) {
  // Sample homes don't exist, so there is nothing to link to.
  if (sample || !app.getHostCapabilities()?.openLinks) return null;
  const link = (text: string, url: string) => (
    <button className="link" aria-label={`${text}: ${street(home)}`} onClick={() => void app.openLink({ url })}>
      {text}
    </button>
  );
  return (
    <span className="links">
      {home.url && link('Listing', home.url)}
      {link('Street View', streetView(home))}
      {link('Map', mapLink(home))}
    </span>
  );
}

function Card({ entry, sample, picked, canPick, onPick, onAsk, app }: { entry: EvaluatedHome; sample: boolean; picked: boolean; canPick: boolean; onPick: () => void; onAsk: (() => void) | null; app: App }) {
  const { home, checks, why } = entry;
  return (
    <li className={`card${picked ? ' picked' : ''}`}>
      <header>
        <p className="rank">
          <b>#{entry.rank}</b>
          {why && <span className="quiet">{why}</span>}
        </p>
        <p className="price">{priceOf(home)}</p>
        <h2>{street(home)}</h2>
        <p className="quiet">{cityLine(home)}</p>
        <p className="facts">{factsOf(home)}</p>
      </header>
      <Fit checks={checks} />
      <ul className="checks">
        {checks.map((c, i) => (
          <li key={i}>
            <StatusIcon status={c.status} />
            <div>
              <strong>{c.label}</strong>
              {c.importance === 'must' && <span className="must">must-have</span>}
              <p className="quiet">{c.evidence}</p>
            </div>
          </li>
        ))}
      </ul>
      {onAsk && (
        <button className="secondary" aria-label={`Questions to ask about ${street(home)}`} onClick={onAsk}>
          Questions to ask
        </button>
      )}
      <footer>
        <label className="pick">
          <input type="checkbox" checked={picked} disabled={!canPick} onChange={onPick} />
          Compare
        </label>
        <Links home={home} sample={sample} app={app} />
      </footer>
    </li>
  );
}

function Results({ data, app, onCompare }: { data: ViewData; app: App; onCompare: (ids: string[], order: EvaluatedHome[]) => Promise<string | null> }) {
  const [need, setNeed] = useState<number | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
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
      by === null ? null : `The user re-ranked search ${data.search_id} by "${labels[by]}". Use this order from now on: ${order.map(name).join('; ')}.`,
      chosen.length ? `The user selected these homes from search ${data.search_id}: ${chosen.map(name).join('; ')}` : 'The user has no homes selected.',
    ];
    app.updateModelContext({ content: [{ type: 'text', text: text.filter(Boolean).join('\n') }] }).catch(() => undefined);
  };
  const prioritise = (next: number | null) => {
    setNeed(next);
    tellAssistant(next === null ? data.homes : rank(data.homes, next), next, picked);
  };
  const ask = async (home: Home) => {
    const text = `What should I ask the agent about ${street(home)}?`;
    const sent = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] }).catch(() => ({ isError: true }));
    setError(sent.isError ? "Couldn't send that. Type the question in the chat." : null);
  };
  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id];
    setPicked(next);
    tellAssistant(homes, need, next);
  };
  const compare = async () => {
    setBusy(true);
    setError(await onCompare(picked, homes));
    setBusy(false);
  };

  if (data.homes.length === 0) return <p className="empty">No homes to show. Ask for a wider area, or relax a must-have.</p>;
  return (
    <>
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
      <ul key={need ?? 'all'} className="cards" tabIndex={0} aria-label="Homes">
        {homes.map((e) => (
          <Card key={e.home.id} entry={e} sample={data.sample} app={app} picked={picked.includes(e.home.id)} canPick={picked.includes(e.home.id) || picked.length < MAX_COMPARE} onPick={() => toggle(e.home.id)} onAsk={app.getHostCapabilities()?.message ? () => void ask(e.home) : null} />
        ))}
      </ul>
      {data.homes.length > 1 && (
        <div className="bar">
          <span className="quiet" aria-live="polite">
            {error ?? (picked.length < 2 ? 'Pick two or more homes to compare' : `${picked.length} homes picked`)}
          </span>
          <button className="primary" disabled={picked.length < 2 || busy} onClick={() => void compare()}>
            {busy ? 'Comparing…' : 'Compare'}
          </button>
        </div>
      )}
    </>
  );
}

function Comparison({ data, app, onBack }: { data: ViewData; app: App; onBack: (() => void) | null }) {
  const rows = data.homes[0]?.checks ?? [];
  return (
    <>
      {onBack && (
        <button className="link back" onClick={onBack}>
          See all homes
        </button>
      )}
      <div className="table" tabIndex={0} role="region" aria-label="Comparison">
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
                  <span className="quiet">{factsOf(home)}</span>
                  <Fit checks={checks} />
                  <Links home={home} sample={data.sample} app={app} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <th scope="row">
                  {row.label}
                  {row.importance === 'must' && <span className="must">must-have</span>}
                </th>
                {data.homes.map(({ home, checks }) => {
                  const c = checks[r]!;
                  return (
                    <td key={home.id}>
                      <StatusIcon status={c.status} /> <span className="quiet">{c.evidence}</span>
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
  if (!app || !data) return <p className="empty" aria-busy="true">Finding homes…</p>;

  const compare = async (ids: string[], order: EvaluatedHome[]): Promise<string | null> => {
    try {
      const result = await app.callServerTool({ name: 'compare_homes', arguments: { search_id: data.search_id, home_ids: ids } });
      const view = result.isError ? null : readView(result.structuredContent);
      if (!view) return "Couldn't compare. Ask for it in the chat.";
      // The user may have re-ranked the cards, so keep the order and numbers they see.
      const chosen = order.filter((e) => ids.includes(e.home.id));
      setComparison({ ...view, homes: chosen });
      return null;
    } catch {
      return "Couldn't compare. Ask for it in the chat.";
    }
  };
  const shown = comparison ?? data;
  return (
    <main>
      <div className="top">
        <h1>{shown.title}</h1>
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
      {shown.view === 'comparison' && <Comparison data={shown} app={app} onBack={comparison ? () => setComparison(null) : null} />}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
