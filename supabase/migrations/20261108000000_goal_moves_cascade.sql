-- A goal contribution that came from a transaction is part of that transaction. When the
-- transaction is purged (Recently deleted → Delete, or the nightly 30-day tombstone purge),
-- its contribution must go too: with `on delete set null` it stayed behind and the app counted
-- it as a manual contribution, so the goal jumped back up. The app's store already cascades
-- soft deletes from transactions to goal_moves.
alter table public.goal_moves drop constraint if exists goal_moves_transaction_id_fkey;
alter table public.goal_moves
  add constraint goal_moves_transaction_id_fkey
  foreign key (transaction_id) references public.transactions (id) on delete cascade;
