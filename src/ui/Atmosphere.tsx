// Soft colour behind first-run screens (Welcome, Setup): three blurred-looking orbs drawn as radial
// gradients (no filter) that drift very slowly. Never behind content cards or text-heavy screens.

export function Atmosphere() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <span className="absolute -top-[18%] -right-[30%] aspect-square w-[95vmax] max-w-[900px] rounded-full bg-[radial-gradient(closest-side,var(--color-orb-lavender),transparent)] opacity-80 [animation:orb-drift-a_22s_var(--ease-in-out)_infinite_alternate]" />
      <span className="absolute top-[30%] -left-[35%] aspect-square w-[80vmax] max-w-[760px] rounded-full bg-[radial-gradient(closest-side,var(--color-orb-mint),transparent)] opacity-70 [animation:orb-drift-b_26s_var(--ease-in-out)_infinite_alternate]" />
      <span className="absolute -bottom-[28%] right-[-10%] aspect-square w-[70vmax] max-w-[700px] rounded-full bg-[radial-gradient(closest-side,var(--color-orb-sky),transparent)] opacity-60 [animation:orb-drift-a_30s_var(--ease-in-out)_infinite_alternate-reverse]" />
    </div>
  );
}
