// Stand-in screens for sections whose feature wave hasn't landed yet, and the not-found screen.

import { Compass } from '@phosphor-icons/react';
import { Link } from 'react-router';
import { Screen } from '@/ui/Screen';

export function Placeholder({ title, note, back = false }: { title: string; note: string; back?: boolean }) {
  return (
    <Screen title={title} large={!back} back={back}>
      <div className="card mt-2 px-6 py-10 text-center">
        <p className="text-headline font-semibold">Coming together</p>
        <p className="mx-auto mt-1.5 max-w-[30ch] text-subhead text-ink-2">{note}</p>
      </div>
    </Screen>
  );
}

export function NotFound() {
  return (
    <Screen title="Not found" large={false} back>
      <div className="card mt-2 px-6 py-10 text-center">
        <Compass size={36} className="mx-auto text-ink-3" aria-hidden />
        <p className="mt-3 text-headline font-semibold">This page isn't here</p>
        <p className="mx-auto mt-1.5 max-w-[30ch] text-subhead text-ink-2">It may have been deleted on another device.</p>
        <Link to="/" className="mt-5 inline-block text-callout font-semibold text-tint">
          Go to Home
        </Link>
      </div>
    </Screen>
  );
}
