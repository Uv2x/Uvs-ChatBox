// Press feedback for the Maison and Prism themes: Maison opens a thin gold
// ring outward from a button once each time it is clicked (maison.css draws
// it); Prism opens a soft light ripple inside it (prism.css). Adapted from the
// design hand-off's press-halo.js: instead of wrapping each button in a
// <span class="halo">, the ring is the button's own outline, so no markup
// changes are needed. Alternating two classes restarts the CSS animation on
// every click. Other themes have no rule for these classes, so it's inert.

const PRESSABLE = '.btn, .panic-btn';

export function installPressHalo(root: Document = document): void {
  root.addEventListener('pointerup', (e) => {
    const target = e.target as Element | null;
    const btn = target?.closest?.(PRESSABLE) as HTMLButtonElement | null;
    if (!btn || btn.disabled) return;
    const next = btn.classList.contains('halo-a') ? 'halo-b' : 'halo-a';
    btn.classList.remove('halo-a', 'halo-b');
    btn.classList.add(next);
  });
  // Drop the class once the ring has played, so it never holds back a
  // button's own animation (e.g. the mic's listening pulse).
  root.addEventListener('animationend', (e) => {
    if (!/^(mz-halo|pz-ripple)/.test(e.animationName)) return;
    (e.target as Element).classList.remove('halo-a', 'halo-b');
  });
}
