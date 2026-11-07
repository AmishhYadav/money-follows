// Edge handlers are checked by `deno check`; this narrow bridge lets the shared
// handlers typecheck in the app's tsc project when tests import them.
declare const Deno: {
  env: { get(name: string): string | undefined };
};

declare module 'npm:@supabase/supabase-js@2' {
  export { createClient } from '@supabase/supabase-js';
  export type { SupabaseClient } from '@supabase/supabase-js';
}
