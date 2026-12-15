const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** A "+8" that drifts up from the score. */
export function floatPoints(score: HTMLElement, text: string): void {
  if (reducedMotion.matches) return;
  document.querySelector('.points')?.remove(); // in fast play, only show the latest
  const label = document.createElement('span');
  label.className = 'points';
  label.textContent = text;
  label.setAttribute('aria-hidden', 'true');
  score.parentElement!.append(label);
  label.animate(
    [
      { opacity: 0, translate: '0 10px' },
      { opacity: 1, translate: '0 0', offset: 0.25 },
      { opacity: 0, translate: '0 -14px' },
    ],
    { duration: 700, easing: 'ease-out', fill: 'both' },
  ).onfinish = () => label.remove();
}

/** One burst of little tiles for reaching 2048. */
export function celebrate(container: HTMLElement): void {
  if (reducedMotion.matches) return;
  const colors = ['#fdebcf', '#f7bd56', '#f19c3b', '#ea7c31', '#c23a3c', '#7b862f'];
  const count = 36;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('i');
    piece.className = 'piece';
    piece.style.background = colors[i % colors.length]!;
    container.append(piece);
    const angle = (i / count) * Math.PI * 2;
    const reach = 130 + Math.random() * 190;
    const x = Math.cos(angle) * reach;
    const y = Math.sin(angle) * reach;
    const spin = Math.random() * 500 - 250;
    piece.animate(
      [
        { transform: 'translate(0, 0) scale(0)', opacity: 1 },
        { transform: `translate(${x}px, ${y}px) rotate(${spin}deg) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${x * 1.1}px, ${y + 150}px) rotate(${spin * 1.6}deg) scale(.7)`, opacity: 0 },
      ],
      { duration: 1300 + Math.random() * 500, easing: 'cubic-bezier(.15, .7, .4, 1)', fill: 'both' },
    ).onfinish = () => piece.remove();
  }
}
