// Signed-out screen: install guide on iPhone, then create the account or sign in.

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Export, PlusSquare } from '@phosphor-icons/react';
import { createOwner, ownerExists, signIn } from '@/data/auth';
import { isIOS, isStandalone } from '@/lib/platform';
import { BrandMark } from '@/app/Brand';
import { TextField } from '@/ui/Controls';
import { Button } from '@/ui/Button';
import { Spinner } from '@/ui/Spinner';
import { Atmosphere } from '@/ui/Atmosphere';

const EMAIL = /^\S+@\S+\.\S+$/;

export function Welcome() {
  const [step, setStep] = useState<'install' | 'account'>(() => (isIOS && !isStandalone() ? 'install' : 'account'));

  return (
    <div className="relative isolate flex min-h-dvh flex-col px-5 pt-[var(--sat)] pb-[calc(var(--sab)+24px)]">
      <Atmosphere />
      {/* Anchored near the top on phones, so the logo stays put when the form grows (errors) or the guide gives way to the form. Centred on desktop, where the shifts are small. */}
      <div className="mx-auto mt-[clamp(24px,8dvh,96px)] w-full max-w-[400px] lg:my-auto">
        <div className="mb-9 flex flex-col items-center text-center">
          <motion.span
            initial={{ opacity: 0, scale: 0.8, rotate: -6 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
            className="rounded-[18px] shadow-[0_18px_40px_-16px_rgb(88_86_214/0.55)] dark:shadow-[0_0_0_0.5px_oklch(1_0_0/0.16),0_18px_40px_-16px_oklch(0_0_0/0.8)]"
          >
            <BrandMark size={76} />
          </motion.span>
          <motion.h1
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
            className="type-display mt-5 text-[2.75rem] leading-none"
          >
            Money Follows
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="mt-2.5 text-body text-ink-2"
          >
            See where every rupee goes.
          </motion.p>
        </div>
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.26, ease: [0.16, 1, 0.3, 1] }}
        >
          {step === 'install' ? <InstallGuide onContinue={() => setStep('account')} /> : <AccountStep />}
        </motion.div>
      </div>
    </div>
  );
}

function InstallGuide({ onContinue }: { onContinue: () => void }) {
  return (
    <div>
      <h2 className="type-display mb-3 px-1 text-title2">Add Money Follows to your Home Screen</h2>
      <ol className="overflow-hidden card-flat">
        <GuideStep n={1} icon={<Export size={18} weight="bold" />} title="Tap Share" body="In Safari's toolbar, or under ••• on newer iPhones" />
        <GuideStep n={2} icon={<PlusSquare size={18} weight="bold" />} title="Tap Add to Home Screen" body="Scroll the share menu if it's hidden" />
        <GuideStep
          n={3}
          icon={<BrandMark size={30} />}
          title="Open Money Follows from your Home Screen"
          body="Sign in there. Safari and the app keep separate data."
          last
        />
      </ol>
      <p className="mt-3 px-1 text-footnote text-ink-2">Notifications and offline use only work from the Home Screen app.</p>
      <Button variant="plain" block className="mt-4" onClick={onContinue}>
        Continue in Safari
      </Button>
    </div>
  );
}

function GuideStep({ n, icon, title, body, last }: { n: number; icon: ReactNode; title: string; body: string; last?: boolean }) {
  return (
    <li className="flex items-start gap-3 pl-4">
      <span className="mt-3 grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-ink">{icon}</span>
      <div className={`min-w-0 flex-1 py-3 pr-4 ${last ? '' : 'shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]'}`}>
        <p className="text-body">
          <span className="num mr-1.5 text-ink-3">{n}</span>
          {title}
        </p>
        <p className="mt-0.5 text-footnote text-ink-2">{body}</p>
      </div>
    </li>
  );
}

function AccountStep() {
  // undefined = checking, null = can't reach the server
  const [owner, setOwner] = useState<boolean | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    ownerExists().then((v) => alive && setOwner(v));
    return () => {
      alive = false;
    };
  }, [attempt]);

  if (owner === undefined)
    return (
      <div className="grid place-items-center py-10 text-ink-3" role="status" aria-label="Checking">
        <Spinner />
      </div>
    );

  if (owner === null)
    return (
      <div className="text-center">
        <h2 className="type-display text-title2">Can't reach Money Follows</h2>
        <p className="mx-auto mt-1.5 max-w-[30ch] text-subhead text-ink-2">Check your connection and try again.</p>
        <Button
          className="mt-5"
          onClick={() => {
            setOwner(undefined);
            setAttempt((a) => a + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );

  return <AccountForm create={!owner} onOwnerFound={() => setOwner(true)} />;
}

function AccountForm({ create, onOwnerFound }: { create: boolean; onOwnerFound: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = {
    name: create && !name.trim() ? 'Enter your name.' : null,
    email: !EMAIL.test(email.trim()) ? 'Enter a valid email address.' : null,
    password: !password ? 'Enter your password.' : create && password.length < 8 ? 'Use at least 8 characters.' : null,
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setError(null);
    if (problems.name || problems.email || problems.password) return;
    setBusy(true);
    const message = create ? await createOwner(email.trim(), password, name.trim()) : await signIn(email, password);
    // On success the auth store swaps this screen out, so keep the spinner going.
    if (message) {
      setError(message);
      setBusy(false);
      // The account may exist even though signing in failed; switch to sign-in so a retry doesn't hit "already exists".
      if (create && (await ownerExists())) onOwnerFound();
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <h2 className="type-display mb-4 px-1 text-title2">{create ? 'Create your account' : 'Sign in'}</h2>
      <div className="space-y-3">
        {create ? (
          <TextField
            label="Name"
            name="name"
            autoComplete="name"
            autoCapitalize="words"
            enterKeyHint="next"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={tried ? problems.name : null}
          />
        ) : null}
        <TextField
          label="Email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={tried ? problems.email : null}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete={create ? 'new-password' : 'current-password'}
          enterKeyHint="go"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={tried ? problems.password : null}
          hint={create ? 'At least 8 characters.' : undefined}
        />
      </div>
      {error ? (
        <p role="alert" className="mt-3 px-1 text-footnote text-bad">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" block loading={busy} className="mt-5">
        {create ? 'Create account' : 'Sign in'}
      </Button>
      {create ? <p className="mt-3 text-center text-footnote text-ink-2">Money Follows has one account: yours.</p> : null}
    </form>
  );
}
