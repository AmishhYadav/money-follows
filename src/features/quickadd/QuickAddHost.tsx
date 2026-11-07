// The Quick Add sheet in the app shell (App.tsx mounts this). The form is QuickAddSheet.tsx; it
// remounts on every open so each one starts clean.

import { Sheet } from '@/ui/Sheet';
import { closeQuickAdd, useQuickAdd } from './store';
import { QuickAddForm } from './QuickAddSheet';

export function QuickAddHost() {
  const { open, session, prefill } = useQuickAdd();
  return (
    <Sheet open={open} onClose={closeQuickAdd} bare size="large" ariaLabel="Quick Add">
      <QuickAddForm key={session} prefill={prefill} />
    </Sheet>
  );
}
