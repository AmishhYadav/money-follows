// The public page a friend opens from a WhatsApp link: /s/<token>. It lives outside the app shell
// and has no sign-in, no store and no clock hook. It fetches one read-only payload (see
// supabase/functions/api/shareserve.ts) and shows what is owed, what for, and how to pay by UPI.
// For a group it shows everyone's balance and the fewest payments that settle it.
//
// Private: the page asks search engines to skip it, and the token in the address is the only key.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { ArrowClockwise, Check, Copy, QrCode } from '@phosphor-icons/react';
import { zonedNow, localDateOf } from '@core/dates.ts';
import { fmtDateLong, fmtDayMonth, fmtRelativeDay } from '@core/format.ts';
import { qrEncode, qrPath } from '@core/qr.ts';
import type { SharePayload, ShareStep } from '@core/sharepage.ts';
import { upiAppLinks, upiLink } from '@core/upi.ts';
import { BrandMark } from '@/app/Brand';
import { API_URL } from '@/config';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { DrawCheck } from '@/ui/Motion';
import { PersonAvatar } from '../people/PersonAvatar';

/**
 * GPay, PhonePe and Paytm buttons open each app directly. Their URL schemes are not confirmed on a
 * real iPhone yet (HANDOFF.md, open question 5), so they stay off. The generic "Pay by UPI" button
 * works in whichever UPI app the phone offers.
 */
export const SHOW_UNVERIFIED_UPI_APP_BUTTONS = false;

type Load = { status: 'loading' } | { status: 'ready'; page: SharePayload } | { status: 'gone' } | { status: 'error' };

function useSharedPage(token: string, attempt: number): Load {
  const [state, setState] = useState<Load>({ status: 'loading' });
  useEffect(() => {
    const ctl = new AbortController();
    setState({ status: 'loading' });
    fetch(`${API_URL}/share/${encodeURIComponent(token)}`, { signal: ctl.signal, headers: { Accept: 'application/json' } })
      .then(async (res) => {
        if (res.status === 404) return setState({ status: 'gone' });
        if (!res.ok) return setState({ status: 'error' });
        setState({ status: 'ready', page: (await res.json()) as SharePayload });
      })
      .catch((e: unknown) => {
        if ((e as DOMException)?.name !== 'AbortError') setState({ status: 'error' });
      });
    return () => ctl.abort();
  }, [token, attempt]);
  return state;
}

/** Ask search engines to skip this page, and keep amounts out of the tab title. */
function usePrivatePage(title: string) {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    const before = document.title;
    document.title = title;
    return () => {
      meta.remove();
      document.title = before;
    };
  }, [title]);
}

export function SharedBalance() {
  const { token = '' } = useParams();
  const [attempt, setAttempt] = useState(0);
  const load = useSharedPage(token, attempt);
  const owner = load.status === 'ready' ? load.page.owner.name : null;
  usePrivatePage(owner ? `Balance with ${owner}` : 'Shared balance');

  return (
    <div className="ambient min-h-dvh overflow-x-clip">
      <div className="mx-auto max-w-[520px] px-4 pt-[max(var(--sat),20px)] pb-[max(var(--sab),40px)]">
        <header className="flex items-center gap-2.5 py-3">
          <BrandMark size={28} />
          <span className="text-subhead font-semibold text-ink-2">Money Follows</span>
        </header>
        <main aria-live="polite" aria-busy={load.status === 'loading'}>
          {load.status === 'loading' ? <Loading /> : null}
          {load.status === 'gone' ? (
            <Notice title="This link is not active">It may have expired or been stopped. Ask the person who sent it for a new one.</Notice>
          ) : null}
          {load.status === 'error' ? (
            <Notice
              title="Could not load this page"
              action={
                <Button variant="tinted" icon={<ArrowClockwise size={17} aria-hidden />} onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </Button>
              }
            >
              Check your connection and try again.
            </Notice>
          ) : null}
          {load.status === 'ready' ? (load.page.kind === 'person' ? <PersonPage page={load.page} /> : <GroupPage page={load.page} />) : null}
        </main>
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="skeleton h-44 rounded-[28px]" />
      <div className="skeleton h-14 rounded-full" />
      <div className="skeleton h-40 rounded-[22px]" />
    </div>
  );
}

function Notice({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card mt-6 flex flex-col items-center px-6 py-10 text-center">
      <h1 className="type-display text-title2">{title}</h1>
      <p className="mt-1 mb-5 max-w-[32ch] text-subhead text-ink-2">{children}</p>
      {action}
    </div>
  );
}

// ─── a person ───────────────────────────────────────────────────────────────

function PersonPage({ page }: { page: SharePayload }) {
  const owner = page.owner.name?.trim() || 'the sender';
  const balance = page.balance ?? 0;
  const today = zonedNow(page.time_zone).date;
  const payable = balance > 0 ? balance : 0;

  return (
    <div className="space-y-4">
      <section className="hero p-5" aria-label="Balance">
        <div className="flex items-center gap-3">
          <PersonAvatar person={{ name: page.title, color: page.color, emoji: page.emoji }} size={44} />
          <p className="min-w-0 truncate text-headline font-semibold">{page.title}</p>
        </div>
        {balance === 0 ? (
          <div className="mt-5 flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-full bg-good-soft text-good" aria-hidden>
              <DrawCheck className="size-6" />
            </span>
            <div>
              <p className="type-display text-title2">You are all square</p>
              <p className="text-subhead text-ink-2">Nothing to pay.</p>
            </div>
          </div>
        ) : (
          <div className="mt-5">
            <p className="text-subhead font-medium text-ink-2">{balance > 0 ? `You owe ${owner}` : `${owner} owes you`}</p>
            <div className="mt-1">
              <Amount value={Math.abs(balance)} currency={page.currency} size="hero" kind="neutral" context={balance > 0 ? 'you owe' : 'owed to you'} />
            </div>
          </div>
        )}
      </section>

      {payable > 0 ? <PayBlock page={page} amount={payable} note={`Settling up with ${owner}`} /> : null}

      {page.items.length ? (
        <section aria-label="What it is for">
          <h2 className="eyebrow mb-2 px-4">What it is for</h2>
          <ul className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
            {page.items.map((item, i) => (
              <li key={`${item.date}-${i}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{item.label}</span>
                  <span className="block text-footnote text-ink-2">
                    {fmtRelativeDay(item.date, today)}
                    {item.due_on ? ` · Due ${fmtDayMonth(item.due_on)}` : ''}
                  </span>
                </span>
                <Amount value={item.amount} currency={page.currency} kind="neutral" size="body" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Footer page={page} />
    </div>
  );
}

// ─── paying ─────────────────────────────────────────────────────────────────

function PayBlock({ page, amount, note, compact }: { page: SharePayload; amount: number; note: string; compact?: boolean }) {
  const vpa = page.owner.upi_id;
  const request = useMemo(() => (vpa ? { vpa, name: page.owner.upi_name ?? page.owner.name, amount, note } : null), [vpa, page.owner.upi_name, page.owner.name, amount, note]);
  const link = request ? upiLink(request) : null;
  const [qr, setQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const code = useMemo(() => {
    if (!link) return null;
    try {
      return qrEncode(link, 'M');
    } catch {
      return null;
    }
  }, [link]);

  if (!link || !vpa) {
    return <p className="px-2 text-center text-subhead text-ink-2">Ask {page.owner.name?.trim() || 'the sender'} how they would like to be paid.</p>;
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(vpa);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the ID is on screen to copy by hand */
    }
  };

  return (
    <section className="space-y-3" aria-label="Pay by UPI">
      <a
        href={link}
        className="pressable flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-tint-fill text-headline font-medium text-on-tint"
      >
        Pay <Amount value={amount} currency={page.currency} kind="neutral" size="inherit" tone={false} /> by UPI
      </a>
      {SHOW_UNVERIFIED_UPI_APP_BUTTONS && request ? (
        <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Open a specific app">
          {upiAppLinks(request)
            .filter((l) => l.app !== 'upi')
            .map((l) => (
              <a key={l.app} href={l.url} className="pressable glass-static flex h-11 items-center rounded-full px-4 text-callout font-medium">
                {l.label}
              </a>
            ))}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="tinted" icon={copied ? <Check size={17} weight="bold" aria-hidden /> : <Copy size={17} aria-hidden />} onClick={copy} aria-live="polite">
          {copied ? 'Copied' : 'Copy UPI ID'}
        </Button>
        {code ? (
          <Button variant="tinted" icon={<QrCode size={18} aria-hidden />} aria-expanded={qr} onClick={() => setQr((v) => !v)}>
            {qr ? 'Hide QR' : 'Show QR'}
          </Button>
        ) : (
          <span />
        )}
      </div>
      <p className="px-2 text-center text-footnote break-all text-ink-2">{vpa}</p>
      {qr && code ? (
        <div className="m-pop-in card flex flex-col items-center gap-3 p-5">
          <svg viewBox={`0 0 ${code.size + 8} ${code.size + 8}`} role="img" aria-label={`QR code to pay ${page.owner.name ?? 'the sender'} by UPI`} className="w-full max-w-[240px] rounded-[12px] bg-white">
            <path d={qrPath(code, 4)} fill="#000" shapeRendering="crispEdges" />
          </svg>
          <p className="text-center text-footnote text-ink-2">{compact ? 'Scan with any UPI app.' : 'On a computer? Scan this with your phone in any UPI app.'}</p>
        </div>
      ) : null}
    </section>
  );
}

// ─── a group ────────────────────────────────────────────────────────────────

function GroupPage({ page }: { page: SharePayload }) {
  const today = zonedNow(page.time_zone).date;
  const settled = page.plan.length === 0;
  return (
    <div className="space-y-4">
      <section className="hero p-5" aria-label="Group">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-full bg-surface-2 text-[22px]" aria-hidden>
            {page.emoji ?? '👥'}
          </span>
          <div className="min-w-0">
            <h1 className="type-display truncate text-title2">{page.title}</h1>
            <p className="text-subhead text-ink-2">{settled ? 'Everyone is settled' : `${page.plan.length} ${page.plan.length === 1 ? 'payment' : 'payments'} to settle up`}</p>
          </div>
        </div>
      </section>

      {!settled ? (
        <section aria-label="Who pays whom">
          <h2 className="eyebrow mb-2 px-4">Who pays whom</h2>
          <ul className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
            {page.plan.map((step, i) => (
              <StepRow key={i} page={page} step={step} />
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-label="Everyone">
        <h2 className="eyebrow mb-2 px-4">Everyone</h2>
        <ul className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
          {page.members.map((m) => (
            <li key={m.name} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
              <PersonAvatar person={m.is_owner ? null : { name: m.name, color: 'gray', emoji: null }} size={32} />
              <span className="min-w-0 flex-1 truncate text-body">{m.name}</span>
              <span className="text-right">
                <Amount value={Math.abs(m.net)} currency={page.currency} kind="neutral" size="body" />
                <span className="block text-footnote text-ink-2">{m.net > 0 ? 'gets back' : m.net < 0 ? 'owes' : 'settled'}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {page.expenses.length ? (
        <section aria-label="Expenses">
          <h2 className="eyebrow mb-2 px-4">Expenses</h2>
          <ul className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
            {page.expenses.map((e, i) => (
              <li key={`${e.date}-${i}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{e.label}</span>
                  <span className="block truncate text-footnote text-ink-2">
                    {fmtRelativeDay(e.date, today)} · paid by {e.paid_by}
                  </span>
                </span>
                <Amount value={e.amount} currency={page.currency} kind="neutral" size="body" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Footer page={page} />
    </div>
  );
}

function StepRow({ page, step }: { page: SharePayload; step: ShareStep }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="px-4 py-3">
      <div className="flex min-h-11 items-center gap-3">
        <span className="min-w-0 flex-1 text-body">
          <span className="font-medium">{step.from}</span> pays <span className="font-medium">{step.to}</span>
        </span>
        <Amount value={step.amount} currency={page.currency} kind="neutral" size="body" />
      </div>
      {step.to_owner && page.owner.upi_id ? (
        <div className="mt-2">
          {open ? <PayBlock page={page} amount={step.amount} note={`${page.title}: ${step.from} to ${step.to}`} compact /> : <Button variant="tinted" size="sm" onClick={() => setOpen(true)}>Pay {step.to}</Button>}
        </div>
      ) : null}
    </li>
  );
}

function Footer({ page }: { page: SharePayload }) {
  const day = localDateOf(page.as_of, page.time_zone);
  return (
    <p className="px-2 pt-2 text-center text-footnote text-ink-3">
      Updated {fmtDateLong(day)}.{page.expires_at ? ` This private link works until ${fmtDateLong(localDateOf(page.expires_at, page.time_zone))}.` : ' This private link stays open until it is stopped.'}
    </p>
  );
}
