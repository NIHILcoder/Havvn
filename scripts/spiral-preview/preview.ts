import { randomAvatarBase } from '../../shared/avatar-seed';
import { renderSpiralArtwork, spiralTraits } from '../../shared/spiral-avatar';
import { SPIRAL_RARITIES } from '../../shared/spiral-geometry';

const form = document.querySelector<HTMLFormElement>('#controls')!;
const batch = document.querySelector<HTMLInputElement>('#batch')!;
const size = document.querySelector<HTMLSelectElement>('#size')!;
const rarity = document.querySelector<HTMLSelectElement>('#rarity')!;
const gallery = document.querySelector<HTMLElement>('#gallery')!;
const summary = document.querySelector<HTMLElement>('#summary')!;
const reroll = document.querySelector<HTMLButtonElement>('#reroll')!;
const count = 120;
let revision = 0;

for (const tier of SPIRAL_RARITIES) rarity.add(new Option(tier, tier));

function showBatch() {
  const start = performance.now();
  const fragment = document.createDocumentFragment();
  const totals = new Map(SPIRAL_RARITIES.map(tier => [tier, 0]));
  revision++;

  for (let index = 0; fragment.childElementCount < count; index++) {
    const base = `${batch.value}:${index.toString(36)}`;
    const traits = spiralTraits(base);
    if (rarity.value && traits.rarity !== rarity.value) continue;

    const tile = document.createElement('figure');
    tile.className = 'tile';
    tile.dataset.rarity = traits.rarity;
    tile.dataset.seed = 'spiral:' + base;
    tile.title = `${traits.rarity} · ${traits.family} · ${traits.background}\n${tile.dataset.seed}`;
    tile.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">${renderSpiralArtwork(base, `preview-${revision}-${index}`)}</svg>`;
    const caption = document.createElement('figcaption');
    caption.textContent = traits.family;
    tile.append(caption);
    fragment.append(tile);
    totals.set(traits.rarity, (totals.get(traits.rarity) ?? 0) + 1);
  }

  gallery.replaceChildren(fragment);
  const counts = [...totals].filter(([, total]) => total > 0).map(([tier, total]) => `${total} ${tier}`);
  summary.textContent = `${counts.join(' · ')} · Generated in ${Math.round(performance.now() - start)} ms`;
}

form.addEventListener('submit', event => { event.preventDefault(); showBatch(); });
rarity.addEventListener('change', showBatch);
size.addEventListener('change', () => gallery.style.setProperty('--size', size.value + 'px'));
reroll.addEventListener('click', () => {
  batch.value = randomAvatarBase();
  showBatch();
});

batch.value = 'havvn';
showBatch();
